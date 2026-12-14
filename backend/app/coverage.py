"""Карта покрытия: 2D-план реальной аудитории (viewBox 0 0 100 100, 10 м × 10 м),
геометрия лучей TX→RX, радиотень за колоннами К-01/К-02 и ML-классификация точек."""
from __future__ import annotations

import math
from typing import Any

import numpy as np

from .ml import FEATURES, MCS_RATE, MCS_SNR, NOISE_FLOOR_DBM, WINDOW, store, window_features

ROOM_PATH = "M 2 2 L 98 2 L 98 98 L 17 98 Q 5 55 2 2 Z"
SCALE = 10.0  # 10 единиц SVG = 1.0 м (условно 10 м × 10 м)

ROOM = {
    "width": 10.0,
    "height": 10.0,
    "scale": SCALE,
    "viewBox": "0 0 100 100",
    "path": ROOM_PATH,
    "name": "Учебная аудитория",
}

TX = {
    "id": "TX-01",
    "name": "TX-01 // РОУТЕР (Wi-Fi)",
    "x": 55.0,
    "y": 18.0,
    "tx_dbm": 20,
}

WHITEBOARD = {
    "id": "WB-01",
    "label": "ИНТЕРАКТИВНАЯ ДОСКА",
    "x": 39.0,
    "y": 3.5,
    "width": 32.0,
    "height": 2.5,
}

TEACHER_DESK = {
    "id": "TD-01",
    "label": "СТОЛ ПРЕПОДАВАТЕЛЯ",
    "x": 43.0,
    "y": 12.5,
    "width": 24.0,
    "height": 9.5,
    "rx": 1.0,
}

DOOR = {
    "id": "Д-01",
    "label": "Д-01 // ВХОД",
    "x": 90.0,
    "y": 49.5,
    "width": 8.0,
    "height": 4.0,
}

COLUMNS = [
    {
        "id": "К-01",
        "code": "K-01",
        "name": "Колонна К-01 (бетон)",
        "x": 28.5,
        "y": 53.5,
        "width": 8.0,
        "height": 8.0,
        "w": 8.0,
        "h": 8.0,
        "rx": 1.5,
        "atten": 16,
    },
    {
        "id": "К-02",
        "code": "K-02",
        "name": "Колонна К-02 (бетон)",
        "x": 67.0,
        "y": 53.5,
        "width": 8.0,
        "height": 8.0,
        "w": 8.0,
        "h": 8.0,
        "rx": 1.5,
        "atten": 16,
    },
]

# 15 стартовых реалистичных точек замеров: 9 в зоне прямой видимости (LOS)
# и 6 строго в конусах радиотени за колоннами К-01 и К-02 (NLOS).
INITIAL_POINTS = [
    {"id": "PT-01", "x": 30.0, "y": 32.0, "zone": "Левый сектор (перед К-01)"},
    {"id": "PT-02", "x": 55.0, "y": 36.0, "zone": "Центр (перед доской)"},
    {"id": "PT-03", "x": 78.0, "y": 34.0, "zone": "Правый сектор (перед К-02)"},
    {"id": "PT-04", "x": 16.0, "y": 46.0, "zone": "У левой стены (LOS)"},
    {"id": "PT-05", "x": 44.0, "y": 48.0, "zone": "Центральный проход (передний)"},
    {"id": "PT-06", "x": 52.0, "y": 60.0, "zone": "Центральный проход"},
    {"id": "PT-07", "x": 85.0, "y": 52.0, "zone": "У входа (Д-01)"},
    {"id": "PT-08", "x": 50.0, "y": 82.0, "zone": "Тыловой центр (проход)"},
    {"id": "PT-09", "x": 60.0, "y": 74.0, "zone": "Задний проход (между колоннами)"},
    {"id": "PT-10", "x": 24.0, "y": 74.0, "zone": "За колонной К-01"},
    {"id": "PT-11", "x": 17.0, "y": 79.0, "zone": "Левый тыл (радиотень К-01)"},
    {"id": "PT-12", "x": 22.0, "y": 90.0, "zone": "За колонной К-01 (дальняя тень)"},
    {"id": "PT-13", "x": 74.0, "y": 72.0, "zone": "За колонной К-02"},
    {"id": "PT-14", "x": 84.0, "y": 81.0, "zone": "Правый тыл (радиотень К-02)"},
    {"id": "PT-15", "x": 80.0, "y": 91.0, "zone": "За колонной К-02 (дальняя тень)"},
]


def left_wall_x(y: float) -> float:
    """Точная координата X левой изогнутой стены Q 5 55 2 2 (от (17, 98) к (2, 2)) для заданного y."""
    yc = max(2.0, min(98.0, float(y)))
    disc = 86.0 * 86.0 + 40.0 * (98.0 - yc)
    t = (-86.0 + math.sqrt(disc)) / 20.0
    return 9.0 * t * t - 24.0 * t + 17.0


def is_inside_room(x: float, y: float, margin: float = 1.2) -> bool:
    if y < 2.0 + margin or y > 98.0 - margin or x > 98.0 - margin:
        return False
    return x >= left_wall_x(y) + margin


def is_inside_column(x: float, y: float, pad: float = 0.6) -> bool:
    return any(
        c["x"] - pad <= x <= c["x"] + c["width"] + pad
        and c["y"] - pad <= y <= c["y"] + c["height"] + pad
        for c in COLUMNS
    )


def seg_rect_intersection(x1: float, y1: float, x2: float, y2: float, r: dict) -> dict | None:
    """Пересечение отрезка с прямоугольником (Лианг–Барски). Возвращает точку входа или None."""
    dx, dy = x2 - x1, y2 - y1
    p = [-dx, dx, -dy, dy]
    q = [x1 - r["x"], r["x"] + r["width"] - x1, y1 - r["y"], r["y"] + r["height"] - y1]
    u1, u2 = 0.0, 1.0
    for pi, qi in zip(p, q):
        if pi == 0.0:
            if qi < 0.0:
                return None
        else:
            t = qi / pi
            if pi < 0.0:
                u1 = max(u1, t)
            else:
                u2 = min(u2, t)
    if u1 <= u2:
        return {
            "t_enter": u1,
            "t_exit": u2,
            "x": round(x1 + u1 * dx, 2),
            "y": round(y1 + u1 * dy, 2),
        }
    return None


def get_blockers(x1: float, y1: float, x2: float, y2: float) -> list[dict]:
    hits = []
    for col in COLUMNS:
        inter = seg_rect_intersection(x1, y1, x2, y2, col)
        if inter is not None:
            hits.append({"column": col, "hit": inter})
    hits.sort(key=lambda item: item["hit"]["t_enter"])
    return hits


def find_reflection(px: float, py: float, blockers: list[dict]) -> dict | None:
    """Найти физически корректный излом/отражение луча TX→R→RX (стены + дифракция на углу колонны)."""
    tx_x, tx_y = TX["x"], TX["y"]
    best_wall: dict | None = None

    # 1. Зеркальное отражение от плоских стен (верх y=2, право x=98, низ y=98)
    flat_mirrors = [
        ("x", 98.0, "Правая стена"),
        ("y", 98.0, "Нижняя стена"),
        ("y", 2.0, "Верхняя стена"),
    ]
    for axis, c, surface in flat_mirrors:
        if axis == "x":
            mx, my = 2.0 * c - tx_x, tx_y
            if abs(px - mx) < 1e-6:
                continue
            t = (c - mx) / (px - mx)
            rx, ry = c, my + t * (py - my)
            if not (2.0 <= ry <= 98.0):
                continue
        else:
            mx, my = tx_x, 2.0 * c - tx_y
            if abs(py - my) < 1e-6:
                continue
            t = (c - my) / (py - my)
            rx, ry = mx + t * (px - mx), c
            if not (left_wall_x(ry) <= rx <= 98.0):
                continue
        if get_blockers(tx_x, tx_y, rx, ry) or get_blockers(rx, ry, px, py):
            continue
        length = math.dist((tx_x, tx_y), (rx, ry)) + math.dist((rx, ry), (px, py))
        if best_wall is None or length < best_wall["length"]:
            best_wall = {
                "x": round(rx, 2),
                "y": round(ry, 2),
                "x_m": round(rx / SCALE, 2),
                "y_m": round(ry / SCALE, 2),
                "length_m": round(length / SCALE, 2),
                "length": round(length, 2),
                "kind": "reflection",
                "surface": surface,
            }

    # 2. Отражение от изогнутой левой стены по принципу Ферма (минимум оптического пути)
    for i in range(1, 48):
        u = i / 48.0
        bx = 9.0 * u * u - 24.0 * u + 17.0
        by = -10.0 * u * u - 86.0 * u + 98.0
        if get_blockers(tx_x, tx_y, bx, by) or get_blockers(bx, by, px, py):
            continue
        length = math.dist((tx_x, tx_y), (bx, by)) + math.dist((bx, by), (px, py))
        if best_wall is None or length < best_wall["length"]:
            best_wall = {
                "x": round(bx, 2),
                "y": round(by, 2),
                "x_m": round(bx / SCALE, 2),
                "y_m": round(by / SCALE, 2),
                "length_m": round(length / SCALE, 2),
                "length": round(length, 2),
                "kind": "reflection",
                "surface": "Левая стена",
            }

    if best_wall is not None:
        return best_wall

    # 3. Запасной вариант: дифракция вокруг ближайшего незатенённого угла блокирующей колонны
    best_diff: dict | None = None
    pad = 1.4
    for b in blockers:
        c = b["column"]
        corners = [
            (c["x"] - pad, c["y"] - pad),
            (c["x"] + c["width"] + pad, c["y"] - pad),
            (c["x"] - pad, c["y"] + c["height"] + pad),
            (c["x"] + c["width"] + pad, c["y"] + c["height"] + pad),
        ]
        for cx, cy in corners:
            if not is_inside_room(cx, cy, margin=0.5):
                continue
            if get_blockers(tx_x, tx_y, cx, cy) or get_blockers(cx, cy, px, py):
                continue
            length = math.dist((tx_x, tx_y), (cx, cy)) + math.dist((cx, cy), (px, py))
            if best_diff is None or length < best_diff["length"]:
                best_diff = {
                    "x": round(cx, 2),
                    "y": round(cy, 2),
                    "x_m": round(cx / SCALE, 2),
                    "y_m": round(cy / SCALE, 2),
                    "length_m": round(length / SCALE, 2),
                    "length": round(length, 2),
                    "kind": "diffraction",
                    "surface": f"Дифракция ({c['id']})",
                }
    return best_diff


def infer_zone_name(x: float, y: float, blocker_ids: list[str]) -> str:
    if len(blocker_ids) >= 2:
        return "За колоннами К-01 и К-02"
    if blocker_ids:
        cid = blocker_ids[0]
        return f"За колонной {cid} (дальняя тень)" if y >= 82.0 else f"За колонной {cid}"
    if x >= 80.0 and 43.0 <= y <= 60.0:
        return "У входа (Д-01)"
    if y <= 26.0 and 38.0 <= x <= 72.0:
        return "У стола преподавателя"
    if y < 52.0:
        if x < 38.0:
            return "Левый сектор (перед К-01)"
        if x > 66.0:
            return "Правый сектор (перед К-02)"
        return "Центр (перед доской)"
    if 37.0 <= x <= 66.0:
        return "Центральный проход" if y <= 72.0 else "Тыловой центр (проход)"
    return "У левой стены (LOS)" if x < 37.0 else "У правой стены (LOS)"


def _channel_metrics(rssi_mean: float, rssi_std: float, dist_m: float, is_los: bool,
                     rng: np.random.Generator) -> tuple[float, float, float]:
    """Рассчитать SNR (dB), RMS разброс задержек (нс) и канальную скорость (Мбит/с)."""
    noise = NOISE_FLOOR_DBM + float(rng.normal(0.0, 0.6))
    snr = round(max(4.0, rssi_mean - noise), 1)
    penalty = float(rng.uniform(0.2, 1.2) if is_los else rng.uniform(2.5, 5.5))
    eff_snr = snr - penalty - 0.35 * rssi_std
    idx = int(np.searchsorted(MCS_SNR, eff_snr, side="right")) - 1
    rate = float(MCS_RATE[max(0, min(idx, len(MCS_RATE) - 1))]) if idx >= 0 else 6.5
    if is_los:
        delay = float(np.clip(14.5 + 1.5 * dist_m + 1.8 * rssi_std + rng.normal(0.0, 1.2), 14.0, 32.0))
    else:
        delay = float(np.clip(50.0 + 3.1 * dist_m + 3.0 * rssi_std + rng.normal(0.0, 2.8), 55.0, 98.0))
    return snr, round(delay, 1), rate


def _synth_classroom_window(rng: np.random.Generator, is_los: bool, dist_m: float,
                            atten: float) -> list[float]:
    """Синтезировать реалистичное 10-точечное окно RSSI для заданной точки аудитории."""
    if is_los:
        target_mean = float(np.clip(-38.0 - 23.0 * math.log10(max(dist_m, 1.0)) + rng.normal(0.0, 0.9), -58.0, -42.0))
        target_sigma = float(np.clip(0.85 + 0.16 * dist_m + rng.uniform(-0.1, 0.2), 0.8, 2.05))
        raw = rng.normal(0.0, 1.0, WINDOW)
    else:
        target_mean = float(np.clip(-38.0 - 23.0 * math.log10(max(dist_m, 1.0)) - atten - 1.5 + rng.normal(0.0, 1.1), -84.0, -70.0))
        target_sigma = float(np.clip(3.6 + 0.24 * max(0.0, dist_m - 4.0) + rng.uniform(0.1, 0.85), 3.6, 6.1))
        raw = rng.normal(0.0, 1.0, WINDOW)
        # Имитация резкого многолучёвого провала в NLOS
        dip_idx = int(rng.integers(1, WINDOW - 1))
        raw[dip_idx] -= 1.35

    raw = raw - raw.mean()
    std_raw = float(raw.std(ddof=0)) or 1.0
    w = target_mean + (raw / std_raw) * target_sigma
    w = np.clip(np.round(w, 1), -98.0, -25.0)
    return [float(v) for v in w]


def build_point(
    point_id: str,
    x: float,
    y: float,
    rng: np.random.Generator,
    zone: str | None = None,
    window: list[float] | None = None,
    features_override: dict[str, float] | None = None,
    snr_override: float | None = None,
    delay_override: float | None = None,
    link_speed_override: float | None = None,
    source: str = "preset",
    custom: bool = False,
) -> dict[str, Any]:
    px = round(float(x), 2)
    py = round(float(y), 2)
    dist_units = math.dist((px, py), (TX["x"], TX["y"]))
    dist_m = round(dist_units / SCALE, 2)

    blocker_hits = get_blockers(TX["x"], TX["y"], px, py)
    los = len(blocker_hits) == 0
    blocker_cols = [b["column"] for b in blocker_hits]
    blocker_ids = [c["id"] for c in blocker_cols]
    atten = sum(c["atten"] for c in blocker_cols)
    hit_point = blocker_hits[0]["hit"] if blocker_hits else None

    if window is not None and len(window) >= 2:
        win = [round(float(v), 1) for v in window[-WINDOW:]]
        feats = window_features(win)
    elif features_override is not None and all(k in features_override for k in FEATURES):
        feats = {k: float(features_override[k]) for k in FEATURES}
        # Восстанавливаем правдоподобное окно для визуализации
        m, s = feats["rssi_mean"], max(0.2, feats["rssi_std"])
        raw = rng.normal(0.0, 1.0, WINDOW)
        raw = (raw - raw.mean()) / (float(raw.std(ddof=0)) or 1.0)
        win = [round(float(np.clip(m + v * s, -100.0, -20.0)), 1) for v in raw]
        win[-1] = round(feats["rssi_curr"], 1)
    else:
        win = _synth_classroom_window(rng, los, dist_m, atten)
        feats = window_features(win)

    snr_db, delay_ns, link_mbps = _channel_metrics(feats["rssi_mean"], feats["rssi_std"], dist_m, los, rng)
    if snr_override is not None:
        snr_db = round(float(snr_override), 1)
    if delay_override is not None:
        delay_ns = round(float(delay_override), 1)
    if link_speed_override is not None:
        link_mbps = round(float(link_speed_override), 1)

    feats_out = {k: round(float(v), 2) for k, v in feats.items()}
    feats_out["snr_db"] = snr_db
    feats_out["delay_spread_ns"] = delay_ns
    feats_out["link_speed_mbps"] = link_mbps

    verdict = store.verdict(feats)
    reflection = None if los else find_reflection(px, py, blocker_hits)

    return {
        "id": point_id,
        "zone": (zone or "").strip() or infer_zone_name(px, py, blocker_ids),
        "x": px,
        "y": py,
        "x_m": round(px / SCALE, 2),
        "y_m": round(py / SCALE, 2),
        "distance": dist_m,
        "distance_m": dist_m,
        "truth": "LOS" if los else "NLOS",
        "blockers": [c["name"] for c in blocker_cols],
        "blocker_ids": blocker_ids,
        "attenuation": atten,
        "hit_point": hit_point,
        "reflection": reflection,
        "features": feats_out,
        "snr_db": snr_db,
        "delay_spread_ns": delay_ns,
        "link_speed_mbps": link_mbps,
        "window": win,
        "verdict": verdict,
        "source": source,
        "custom": custom,
    }


def build_coverage(seed: int = 7) -> dict[str, Any]:
    rng = np.random.default_rng(seed)
    points = [
        build_point(
            point_id=p["id"],
            x=p["x"],
            y=p["y"],
            rng=rng,
            zone=p["zone"],
            source="preset",
            custom=False,
        )
        for p in INITIAL_POINTS
    ]
    return {
        "room": ROOM,
        "tx": TX,
        "ap": TX,
        "whiteboard": WHITEBOARD,
        "teacher_desk": TEACHER_DESK,
        "door": DOOR,
        "columns": COLUMNS,
        "obstacles": COLUMNS,
        "points": points,
        "window": WINDOW,
        "seed": seed,
    }


def measure_point(
    x: float,
    y: float,
    point_id: str,
    zone: str | None = None,
    live_window: list[float] | None = None,
    live_source: str = "sim",
    seed: int | None = None,
) -> dict[str, Any]:
    if not is_inside_room(x, y, margin=0.8):
        raise ValueError("Точка находится вне контура аудитории")
    if is_inside_column(x, y, pad=0.4):
        raise ValueError("Нельзя поставить точку замера внутри бетонной колонны")
    rng = np.random.default_rng(seed)
    use_window = live_window if (live_source == "wifi" and live_window and len(live_window) >= 2) else None
    src = "wifi" if use_window is not None else "sim"
    return build_point(
        point_id=point_id,
        x=x,
        y=y,
        rng=rng,
        zone=zone,
        window=use_window,
        source=src,
        custom=True,
    )


def classify_points(raw_points: list[dict[str, Any]]) -> list[dict[str, Any]]:
    rng = np.random.default_rng(101)
    out = []
    for idx, item in enumerate(raw_points, start=1):
        px = float(item.get("x", 50.0))
        py = float(item.get("y", 50.0))
        if not is_inside_room(px, py, margin=0.2) or is_inside_column(px, py, pad=0.1):
            continue
        pid = str(item.get("id") or f"PT-{idx:02d}")[:24]
        zone = item.get("zone")
        win = item.get("window")
        feats = item.get("features") if isinstance(item.get("features"), dict) else None
        if feats is None and "rssi_mean" in item and "rssi_std" in item:
            rm = float(item["rssi_mean"])
            rs = max(0.1, float(item["rssi_std"]))
            feats = {
                "rssi_curr": float(item.get("rssi_curr", rm)),
                "rssi_mean": rm,
                "rssi_std": rs,
                "rssi_min": float(item.get("rssi_min", rm - 1.5 * rs)),
                "rssi_max": float(item.get("rssi_max", rm + 1.5 * rs)),
                "rssi_diff": float(item.get("rssi_diff", 0.0)),
            }
        snr = item.get("snr_db") if item.get("snr_db") is not None else (feats.get("snr_db") if feats else None)
        delay = (
            item.get("delay_spread_ns")
            if item.get("delay_spread_ns") is not None
            else (feats.get("delay_spread_ns") if feats else None)
        )
        speed = (
            item.get("link_speed_mbps")
            if item.get("link_speed_mbps") is not None
            else (feats.get("link_speed_mbps") if feats else None)
        )
        out.append(
            build_point(
                point_id=pid,
                x=px,
                y=py,
                rng=rng,
                zone=zone,
                window=win if isinstance(win, list) and len(win) >= 2 else None,
                features_override=feats,
                snr_override=snr,
                delay_override=delay,
                link_speed_override=speed,
                source=str(item.get("source") or "json")[:20],
                custom=bool(item.get("custom", True)),
            )
        )
    return out
