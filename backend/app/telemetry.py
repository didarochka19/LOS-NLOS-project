"""Фоновый сбор телеметрии раз в секунду: реальный Wi-Fi, аппаратный линк/RTT, симуляция и статистика сессии."""
from __future__ import annotations

import asyncio
import csv
import io
import threading
import time
from collections import deque
from datetime import datetime

import numpy as np

from .ml import FEATURES, MODEL_KEYS, WINDOW, store, window_features
from .wifi import LinkMetrics, LinkProbe, SignalSimulator, WifiReading, read_wifi

HISTORY = 120          # секунд истории на графиках
MAX_SESSION_ROWS = 3600  # до 1 часа в памяти для статистики и экспорта
MAX_EVENTS = 150       # максимум записей журнала переходов на модель
RT_LOG = 120           # точек истории оценки в реальном времени (график уверенности и журнал)


class Telemetry:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.sim = SignalSimulator()
        self.link_probe = LinkProbe()
        self.mode = "sim"
        self.paused = False
        self.adapter: dict = WifiReading(error="Ещё не опрашивался").to_dict()
        self.link: dict = LinkMetrics().to_dict()
        self.fallback = False
        self._task: asyncio.Task | None = None
        self.seq = 0
        # Источник «истинного» класса для живой сверки: auto — сценарий симулятора,
        # manual — кнопка «Сейчас реально LOS / NLOS», off — сверка отключена
        self.truth_mode = "auto"
        self.manual_truth: str | None = None
        self.truth_since: str | None = None
        self._init_session_state()

    def _init_rt_state(self) -> None:
        self.rt_started_at = time.time()
        self.rt = {
            mk: {"n": 0, "los": 0, "nlos": 0, "conf_sum": 0.0, "infer_sum": 0.0, "infer_last": None,
                 "infer_max": 0.0, "n_eval": 0, "correct": 0, "tp": 0, "tn": 0, "fp": 0, "fn": 0}
            for mk in MODEL_KEYS
        }
        self.rt_log: deque = deque(maxlen=RT_LOG)
        self.rt_last_truth: str | None = None

    def _init_session_state(self) -> None:
        self.started_at = time.time()
        self.samples: deque = deque(maxlen=HISTORY)
        self.session_rows: deque = deque(maxlen=MAX_SESSION_ROWS)
        self.rssi_all: deque = deque(maxlen=MAX_SESSION_ROWS)
        self.std_all: deque = deque(maxlen=MAX_SESSION_ROWS)
        self.rtt_all: deque = deque(maxlen=MAX_SESSION_ROWS)
        self.rtt_diffs: deque = deque(maxlen=MAX_SESSION_ROWS)
        self._last_rtt: float | None = None
        self.ping_sent = 0
        self.ping_lost = 0
        self.rx_peak_kbps = 0.0
        self.tx_peak_kbps = 0.0
        self._start_in_octets: int | None = None
        self._start_out_octets: int | None = None
        self._cur_in_octets: int | None = None
        self._cur_out_octets: int | None = None
        self.model_counts = {
            "rf": {"los": 0, "nlos": 0, "conf_sum": 0.0, "transitions": 0, "last": None},
            "svm": {"los": 0, "nlos": 0, "conf_sum": 0.0, "transitions": 0, "last": None},
        }
        self.agree_total = 0
        self.agree_match = 0
        self.events: dict[str, deque] = {
            "rf": deque(maxlen=MAX_EVENTS),
            "svm": deque(maxlen=MAX_EVENTS),
        }
        self._init_rt_state()

    # --- оценка в реальном времени ------------------------------------------
    def set_truth(self, mode: str, label: str | None = None) -> dict:
        with self.lock:
            self.truth_mode = mode
            self.manual_truth = label if mode == "manual" else None
            self.truth_since = datetime.now().strftime("%H:%M:%S")
            return self._truth_state()

    def reset_realtime(self) -> None:
        with self.lock:
            self._init_rt_state()

    def _truth_for(self, source: str) -> str | None:
        if self.truth_mode == "manual":
            return self.manual_truth
        if self.truth_mode == "auto" and source in ("sim", "fallback"):
            return self.sim.scenario.upper()
        return None

    def _truth_state(self) -> dict:
        auto_available = self.mode == "sim" or self.fallback
        if self.truth_mode == "manual":
            current, origin = self.manual_truth, "manual"
        elif self.truth_mode == "auto" and auto_available:
            current, origin = self.sim.scenario.upper(), "sim"
        else:
            current, origin = None, None
        return {
            "mode": self.truth_mode,
            "manual_label": self.manual_truth,
            "since": self.truth_since,
            "current": current,
            "origin": origin,
            "auto_available": auto_available,
        }

    def _rt_update(self, sample: dict, verdict: dict, truth: str | None) -> None:
        entry = {"seq": sample["seq"], "ts": sample["ts"], "rssi": sample["rssi"], "truth": truth}
        for mk in MODEL_KEYS:
            v = verdict[mk]
            r = self.rt[mk]
            r["n"] += 1
            r["los" if v["label"] == "LOS" else "nlos"] += 1
            r["conf_sum"] += v["confidence"]
            ms = float(v.get("infer_ms") or 0.0)
            r["infer_sum"] += ms
            r["infer_last"] = round(ms, 3)
            r["infer_max"] = max(r["infer_max"], ms)
            correct = None
            if truth in ("LOS", "NLOS"):
                correct = v["label"] == truth
                r["n_eval"] += 1
                r["correct"] += int(correct)
                pred_n, true_n = v["label"] == "NLOS", truth == "NLOS"
                r["tp" if pred_n and true_n else "fp" if pred_n else "fn" if true_n else "tn"] += 1
            v["correct"] = correct
            entry[mk] = {"label": v["label"], "p_nlos": v["p_nlos"], "confidence": v["confidence"],
                         "infer_ms": round(ms, 3), "correct": correct}
        sample["truth"] = truth
        self.rt_last_truth = truth
        self.rt_log.append(entry)

    def _rt_stats(self) -> dict:
        models = {}
        for mk in MODEL_KEYS:
            r = self.rt[mk]
            n, ne = r["n"], r["n_eval"]
            tp, fp, fn = r["tp"], r["fp"], r["fn"]
            models[mk] = {
                "n": n,
                "n_los": r["los"],
                "n_nlos": r["nlos"],
                "los_pct": round(100.0 * r["los"] / n, 1) if n else 0.0,
                "nlos_pct": round(100.0 * r["nlos"] / n, 1) if n else 0.0,
                "mean_confidence": round(r["conf_sum"] / n, 4) if n else None,
                "infer_ms_last": r["infer_last"],
                "infer_ms_mean": round(r["infer_sum"] / n, 3) if n else None,
                "infer_ms_max": round(r["infer_max"], 3) if n else None,
                "n_eval": ne,
                "n_correct": r["correct"],
                "accuracy": round(r["correct"] / ne, 4) if ne else None,
                "precision": round(tp / (tp + fp), 4) if (tp + fp) else None,
                "recall": round(tp / (tp + fn), 4) if (tp + fn) else None,
                "confusion": [[r["tn"], r["fp"]], [r["fn"], r["tp"]]],
            }
        return {
            "started_at": datetime.fromtimestamp(self.rt_started_at).strftime("%H:%M:%S"),
            "duration_sec": int(max(0, time.time() - self.rt_started_at)),
            "truth": self._truth_state(),
            "models": models,
            "log": list(self.rt_log),
        }

    # --- управление -------------------------------------------------------
    def detect_default_mode(self) -> None:
        reading = read_wifi()
        lm = self.link_probe.read()
        with self.lock:
            self.adapter = reading.to_dict()
            self.link = lm.to_dict()
            self.mode = "real" if reading.ok else "sim"
            if lm.in_octets is not None:
                self._start_in_octets = lm.in_octets
                self._cur_in_octets = lm.in_octets
            if lm.out_octets is not None:
                self._start_out_octets = lm.out_octets
                self._cur_out_octets = lm.out_octets

    def probe_wifi(self, switch_to_real: bool = False) -> dict:
        """Немедленно повторно опросить Wi-Fi адаптер и сетевой линк."""
        reading = read_wifi()
        lm = self.link_probe.read()
        with self.lock:
            self.adapter = reading.to_dict()
            self.link = lm.to_dict()
            if reading.ok and switch_to_real and self.mode != "real":
                self.mode = "real"
                self.fallback = False
                self._init_session_state()
            elif reading.ok and self.mode == "real":
                self.fallback = False
        return {"adapter": self.adapter, "link": self.link, "mode": self.mode}

    def set_mode(self, mode: str) -> None:
        with self.lock:
            if mode != self.mode:
                self.mode = mode
                self.fallback = False
                self._init_session_state()

    def set_paused(self, paused: bool) -> None:
        with self.lock:
            self.paused = bool(paused)

    def reset(self) -> None:
        with self.lock:
            self._init_session_state()

    def set_scenario(self, scenario: str) -> None:
        self.sim.set_scenario(scenario)

    def start(self) -> None:
        self._task = asyncio.create_task(self._loop())

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()

    # --- цикл -------------------------------------------------------------
    async def _loop(self) -> None:
        next_tick = time.monotonic()
        while True:
            try:
                if not self.paused:
                    await asyncio.to_thread(self._acquire)
            except Exception as exc:  # noqa: BLE001
                print("[telemetry] ошибка:", exc)
            next_tick += 1.0
            await asyncio.sleep(max(0.05, next_tick - time.monotonic()))
            if time.monotonic() - next_tick > 3:
                next_tick = time.monotonic()

    def _acquire(self) -> None:
        mode = self.mode
        # Реальную сетевую телеметрию (скорость линка, RTT до шлюза, RX/TX трафик) снимаем всегда
        lm = self.link_probe.read()
        source = "sim"
        rate = None
        adapter_dict = None

        if mode == "real":
            reading = read_wifi()
            adapter_dict = reading.to_dict()
            if reading.ok:
                rssi = float(reading.rssi)
                rate = reading.rate or lm.rx_link_mbps
                source = "wifi"
                fallback = False
            else:
                rssi, sim_rate = self.sim.next()
                rate = lm.rx_link_mbps if lm.rx_link_mbps is not None else sim_rate
                source = "fallback"
                fallback = True
        else:
            rssi, sim_rate = self.sim.next()
            rate = sim_rate
            fallback = False

        with self.lock:
            if mode != self.mode or self.paused:
                return
            if adapter_dict is not None:
                self.adapter = adapter_dict
            self.link = lm.to_dict()
            self.fallback = fallback

            if lm.in_octets is not None:
                if self._start_in_octets is None:
                    self._start_in_octets = lm.in_octets
                self._cur_in_octets = lm.in_octets
            if lm.out_octets is not None:
                if self._start_out_octets is None:
                    self._start_out_octets = lm.out_octets
                self._cur_out_octets = lm.out_octets

            if lm.rx_kbps is not None:
                self.rx_peak_kbps = max(self.rx_peak_kbps, lm.rx_kbps)
            if lm.tx_kbps is not None:
                self.tx_peak_kbps = max(self.tx_peak_kbps, lm.tx_kbps)

            jitter_curr = None
            if lm.ping_ok is not None:
                self.ping_sent += 1
                if lm.ping_ok and lm.rtt_ms is not None:
                    self.rtt_all.append(lm.rtt_ms)
                    if self._last_rtt is not None:
                        diff = abs(lm.rtt_ms - self._last_rtt)
                        self.rtt_diffs.append(diff)
                        jitter_curr = round(diff, 2)
                    self._last_rtt = lm.rtt_ms
                else:
                    self.ping_lost += 1

            window = [s["rssi"] for s in list(self.samples)[-(WINDOW - 1):]] + [rssi]
            std_val = round(float(np.std(window)), 3)
            now = datetime.now()
            self.seq += 1

            sample = {
                "seq": self.seq,
                "t": time.time(),
                "ts": now.strftime("%H:%M:%S"),
                "rssi": rssi,
                "rate": rate,
                "real_link_mbps": lm.rx_link_mbps,
                "rtt_ms": lm.rtt_ms,
                "jitter_ms": jitter_curr,
                "rx_kbps": lm.rx_kbps,
                "tx_kbps": lm.tx_kbps,
                "source": source,
                "std": std_val,
                "n_window": len(window),
            }

            self.rssi_all.append(rssi)
            if len(window) >= 2:
                self.std_all.append(std_val)
                feats = window_features(window)
                verdict = store.verdict(feats)
                sample["features"] = {k: round(v, 3) for k, v in feats.items()}
                sample["verdict"] = verdict

                for mk in ("rf", "svm"):
                    mc = self.model_counts[mk]
                    lbl = verdict[mk]["label"]
                    conf = verdict[mk]["confidence"]
                    if lbl == "LOS":
                        mc["los"] += 1
                    else:
                        mc["nlos"] += 1
                    mc["conf_sum"] += conf
                    if mc["last"] is None:
                        self.events[mk].appendleft({
                            "seq": self.seq,
                            "ts": sample["ts"],
                            "label": lbl,
                            "from_label": None,
                            "rssi": rssi,
                            "std": std_val,
                            "rtt_ms": lm.rtt_ms,
                            "conf": conf,
                            "first": True,
                        })
                    elif mc["last"] != lbl:
                        mc["transitions"] += 1
                        self.events[mk].appendleft({
                            "seq": self.seq,
                            "ts": sample["ts"],
                            "label": lbl,
                            "from_label": mc["last"],
                            "rssi": rssi,
                            "std": std_val,
                            "rtt_ms": lm.rtt_ms,
                            "conf": conf,
                            "first": False,
                        })
                    mc["last"] = lbl

                self.agree_total += 1
                if verdict["rf"]["label"] == verdict["svm"]["label"]:
                    self.agree_match += 1

                self._rt_update(sample, verdict, self._truth_for(source))

            self.samples.append(sample)
            self.session_rows.append(sample)

    # --- статистика и чтение ---------------------------------------------
    def _build_stats(self) -> dict:
        rssi_arr = np.asarray(self.rssi_all, dtype=float) if self.rssi_all else np.array([])
        std_arr = np.asarray(self.std_all, dtype=float) if self.std_all else np.array([])
        rtt_arr = np.asarray(self.rtt_all, dtype=float) if self.rtt_all else np.array([])
        diff_arr = np.asarray(self.rtt_diffs, dtype=float) if self.rtt_diffs else np.array([])

        rssi_stats = (
            {
                "mean": round(float(rssi_arr.mean()), 2),
                "median": round(float(np.median(rssi_arr)), 2),
                "std": round(float(rssi_arr.std(ddof=0)), 2),
                "min": round(float(rssi_arr.min()), 1),
                "max": round(float(rssi_arr.max()), 1),
            }
            if len(rssi_arr)
            else None
        )

        std_stats = (
            {
                "mean": round(float(std_arr.mean()), 2),
                "max": round(float(std_arr.max()), 2),
                "p95": round(float(np.percentile(std_arr, 95)), 2),
            }
            if len(std_arr)
            else None
        )

        rtt_stats = {
            "current": self.link.get("rtt_ms"),
            "mean": round(float(rtt_arr.mean()), 2) if len(rtt_arr) else None,
            "median": round(float(np.median(rtt_arr)), 2) if len(rtt_arr) else None,
            "max": round(float(rtt_arr.max()), 2) if len(rtt_arr) else None,
            "jitter": round(float(diff_arr.mean()), 2) if len(diff_arr) else None,
            "sent": self.ping_sent,
            "lost": self.ping_lost,
            "loss_pct": round(100.0 * self.ping_lost / self.ping_sent, 1) if self.ping_sent else 0.0,
        }

        rx_total_mb = None
        tx_total_mb = None
        if self._start_in_octets is not None and self._cur_in_octets is not None:
            rx_total_mb = round(max(0, self._cur_in_octets - self._start_in_octets) / (1024 * 1024), 3)
        if self._start_out_octets is not None and self._cur_out_octets is not None:
            tx_total_mb = round(max(0, self._cur_out_octets - self._start_out_octets) / (1024 * 1024), 3)

        traffic_stats = {
            "rx_kbps": self.link.get("rx_kbps"),
            "tx_kbps": self.link.get("tx_kbps"),
            "rx_peak_kbps": round(self.rx_peak_kbps, 1),
            "tx_peak_kbps": round(self.tx_peak_kbps, 1),
            "rx_total_mb": rx_total_mb,
            "tx_total_mb": tx_total_mb,
        }

        models_stats = {}
        for mk in ("rf", "svm"):
            mc = self.model_counts[mk]
            n = mc["los"] + mc["nlos"]
            models_stats[mk] = {
                "n_classified": n,
                "n_los": mc["los"],
                "n_nlos": mc["nlos"],
                "los_pct": round(100.0 * mc["los"] / n, 1) if n else 0.0,
                "nlos_pct": round(100.0 * mc["nlos"] / n, 1) if n else 0.0,
                "mean_confidence": round(mc["conf_sum"] / n, 4) if n else None,
                "transitions": mc["transitions"],
            }

        return {
            "duration_sec": int(max(0, time.time() - self.started_at)),
            "total_samples": len(self.session_rows),
            "rssi": rssi_stats,
            "std_rolling": std_stats,
            "rtt": rtt_stats,
            "traffic": traffic_stats,
            "models": models_stats,
            "model_agreement_pct": (
                round(100.0 * self.agree_match / self.agree_total, 1) if self.agree_total else None
            ),
        }

    def snapshot(self) -> dict:
        models_info = store.active_info()
        with self.lock:
            samples = list(self.samples)
            events = {mk: list(self.events[mk])[:25] for mk in ("rf", "svm")}
            stats = self._build_stats()
            return {
                "mode": self.mode,
                "paused": self.paused,
                "scenario": self.sim.scenario,
                "fallback": self.fallback,
                "adapter": self.adapter,
                "link": self.link,
                "window": WINDOW,
                "samples": samples,
                "current": samples[-1] if samples else None,
                "stats": stats,
                "events": events,
                "realtime": self._rt_stats(),
                "models_info": models_info,
            }

    def current_window_features(self) -> tuple[dict, str] | None:
        with self.lock:
            samples = list(self.samples)[-WINDOW:]
        if len(samples) < 2:
            return None
        return window_features([s["rssi"] for s in samples]), samples[-1]["source"]

    def export_csv(self) -> bytes:
        with self.lock:
            rows = list(self.session_rows)
        buf = io.StringIO()
        cols = [
            "timestamp", "source", "rssi",
            *FEATURES,
            "rate_mbps", "real_link_mbps", "rtt_ms", "rx_kbps", "tx_kbps",
            "pred_rf", "conf_rf", "pred_svm", "conf_svm", "truth",
        ]
        writer = csv.DictWriter(buf, fieldnames=cols)
        writer.writeheader()
        for s in rows:
            feats = s.get("features") or {}
            v = s.get("verdict") or {}
            writer.writerow({
                "timestamp": s["ts"],
                "source": s["source"],
                "rssi": s["rssi"],
                **{f: feats.get(f, "") for f in FEATURES},
                "rate_mbps": s.get("rate", ""),
                "real_link_mbps": s.get("real_link_mbps", ""),
                "rtt_ms": s.get("rtt_ms", ""),
                "rx_kbps": s.get("rx_kbps", ""),
                "tx_kbps": s.get("tx_kbps", ""),
                "pred_rf": v.get("rf", {}).get("label", ""),
                "conf_rf": v.get("rf", {}).get("confidence", ""),
                "pred_svm": v.get("svm", {}).get("label", ""),
                "conf_svm": v.get("svm", {}).get("confidence", ""),
                "truth": s.get("truth") or "",
            })
        return buf.getvalue().encode("utf-8-sig")


telemetry = Telemetry()
