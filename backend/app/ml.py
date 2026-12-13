"""ML-пайплайн: синтетический датасет, обучение SVM и Random Forest, метрики, тюнинг гиперпараметров,
реестр версий моделей и предсказания."""
from __future__ import annotations

import json
import threading
import time
import warnings
from datetime import datetime
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.exceptions import ConvergenceWarning
from sklearn.metrics import (
    accuracy_score,
    confusion_matrix,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)
from sklearn.model_selection import StratifiedKFold, cross_val_score, train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler
from sklearn.svm import SVC

DATA_DIR = Path(__file__).resolve().parent.parent / "data"
DATASET_PATH = DATA_DIR / "dataset.csv"
USER_SAMPLES_PATH = DATA_DIR / "user_samples.csv"
MODELS_PATH = DATA_DIR / "models.joblib"
METRICS_PATH = DATA_DIR / "metrics.json"
TUNING_PATH = DATA_DIR / "tuning.joblib"

FEATURES = ["rssi_curr", "rssi_mean", "rssi_std", "rssi_min", "rssi_max", "rssi_diff"]
FEATURE_LABELS_RU = {
    "rssi_curr": "Текущий RSSI",
    "rssi_mean": "Среднее RSSI в окне",
    "rssi_std": "Ст. отклонение RSSI",
    "rssi_min": "Минимум RSSI",
    "rssi_max": "Максимум RSSI",
    "rssi_diff": "Изменение RSSI (Δ)",
}
# Вспомогательные параметры физического канала: есть в датасете для разведочного анализа (EDA),
# но в обучении не участвуют — потребительский Wi-Fi адаптер в реальном времени их не измеряет.
AUX_FEATURES = ["snr_db", "link_speed_mbps", "delay_spread_ns"]
FEATURE_META = {
    "rssi_curr": {"label": "Текущий RSSI", "unit": "dBm", "group": "model"},
    "rssi_mean": {"label": "Среднее RSSI в окне", "unit": "dBm", "group": "model"},
    "rssi_std": {"label": "Ст. отклонение RSSI σ", "unit": "dB", "group": "model"},
    "rssi_min": {"label": "Минимум RSSI в окне", "unit": "dBm", "group": "model"},
    "rssi_max": {"label": "Максимум RSSI в окне", "unit": "dBm", "group": "model"},
    "rssi_diff": {"label": "Изменение RSSI Δ", "unit": "dB", "group": "model"},
    "snr_db": {"label": "Отношение сигнал/шум (SNR)", "unit": "dB", "group": "aux"},
    "link_speed_mbps": {"label": "Канальная скорость (MCS)", "unit": "Мбит/с", "group": "aux"},
    "delay_spread_ns": {"label": "Разброс задержек (RMS)", "unit": "нс", "group": "aux"},
}
WINDOW = 10  # размер окна замеров (секунд при частоте 1 Гц)
LABELS = {0: "LOS", 1: "NLOS"}
LABEL_TO_INT = {"LOS": 0, "NLOS": 1}
MODEL_NAMES = {"rf": "Random Forest", "svm": "SVM (RBF)"}
MODEL_KEYS = ("rf", "svm")

RF_DEFAULTS = {"n_estimators": 200, "max_depth": None, "min_samples_split": 2, "min_samples_leaf": 2}
SVM_DEFAULTS = {"C": 3.0, "kernel": "rbf", "gamma": "scale", "degree": 3}
MAX_TUNED_VERSIONS = 10      # хранить не больше N настроенных версий на тип модели
SVM_MAX_ITER = 2_000_000     # защита от «зависания» poly/linear при огромном C

NOISE_FLOOR_DBM = -95.0
# 802.11n, 2 пространственных потока, 20 МГц, короткий GI: порог SNR (dB) → канальная скорость (Мбит/с)
MCS_SNR = np.array([2.0, 5.0, 9.0, 11.0, 15.0, 18.0, 20.0, 25.0])
MCS_RATE = np.array([14.4, 28.9, 43.3, 57.8, 86.7, 115.6, 130.0, 144.4])


# ---------------------------------------------------------------------------
# Признаки
# ---------------------------------------------------------------------------
def window_features(window) -> dict:
    """Вычислить 6 признаков по окну значений RSSI (dBm)."""
    w = np.asarray(window, dtype=float)
    return {
        "rssi_curr": float(w[-1]),
        "rssi_mean": float(w.mean()),
        "rssi_std": float(w.std(ddof=0)),
        "rssi_min": float(w.min()),
        "rssi_max": float(w.max()),
        "rssi_diff": float(w[-1] - w[-2]) if len(w) > 1 else 0.0,
    }


def rolling_features(rssi: pd.Series, window: int = WINDOW) -> pd.DataFrame:
    """Признаки по временному ряду RSSI (скользящее окно)."""
    r = rssi.astype(float)
    roll = r.rolling(window, min_periods=1)
    return pd.DataFrame(
        {
            "rssi_curr": r,
            "rssi_mean": roll.mean(),
            "rssi_std": roll.std(ddof=0).fillna(0.0),
            "rssi_min": roll.min(),
            "rssi_max": roll.max(),
            "rssi_diff": r.diff().fillna(0.0),
        }
    )


# ---------------------------------------------------------------------------
# Синтетические данные
# ---------------------------------------------------------------------------
def synth_window(rng: np.random.Generator, label: int, base: float | None = None,
                 n: int = WINDOW) -> np.ndarray:
    """Сгенерировать окно RSSI, похожее на реальное для LOS (0) или NLOS (1).

    LOS: высокий уровень, малые флуктуации (райсовский канал).
    NLOS: ослабление на препятствии, сильные флуктуации и провалы
    из-за многолучевого распространения (рэлеевский канал).
    """
    t = np.arange(n)
    if label == 0:
        if base is None:
            base = float(np.clip(rng.normal(-52, 9), -82, -28))
        sigma = rng.uniform(0.5, 2.6)
        w = base + rng.normal(0, sigma, n) + rng.normal(0, 0.15) * t
        if rng.random() < 0.12:  # человек прошёл рядом — кратковременный провал
            k = rng.integers(0, n)
            w[k:k + 2] -= rng.uniform(3, 8)
    else:
        if base is None:
            base = float(np.clip(rng.normal(-70, 9), -96, -44))
        sigma = rng.uniform(1.8, 6.5)
        w = base + rng.normal(0, sigma, n) + rng.normal(0, 0.35) * t
        if rng.random() < 0.55:  # глубокие замирания
            for _ in range(rng.integers(1, 4)):
                k = rng.integers(0, n)
                w[k] -= rng.uniform(5, 15)
    return np.round(np.clip(w, -100, -20))


def channel_params(rssi_mean, rssi_std, label, rng: np.random.Generator) -> pd.DataFrame:
    """Вспомогательные параметры канала по упрощённой физической модели (для EDA).

    SNR = RSSI − уровень шума; канальная скорость — по таблице MCS 802.11n от эффективного SNR
    (в NLOS многолучёвость дополнительно «съедает» несколько dB); RMS-разброс задержек —
    логнормальный: ≈ 22 нс для LOS и ≈ 65 нс для NLOS в помещении.
    """
    m = np.asarray(rssi_mean, dtype=float)
    s = np.asarray(rssi_std, dtype=float)
    y = np.asarray(label, dtype=int)
    n = len(m)
    snr = m - rng.normal(NOISE_FLOOR_DBM, 1.5, n)
    penalty = np.where(y == 1, rng.uniform(2.0, 6.0, n), rng.uniform(0.0, 1.5, n))
    eff = snr - penalty - 0.4 * s
    idx = np.searchsorted(MCS_SNR, eff, side="right") - 1
    rate = np.where(idx >= 0, MCS_RATE[np.clip(idx, 0, len(MCS_RATE) - 1)], 6.5)
    spread = np.where(y == 1, rng.lognormal(np.log(65), 0.35, n), rng.lognormal(np.log(22), 0.35, n))
    spread = spread + 2.0 * s
    return pd.DataFrame({
        "snr_db": np.round(snr, 2),
        "link_speed_mbps": rate,
        "delay_spread_ns": np.round(spread, 1),
    })


def generate_dataset(n: int = 3000, seed: int = 42) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    rows = []
    for i in range(n):
        label = int(i % 2)
        feats = window_features(synth_window(rng, label))
        feats["label"] = label
        rows.append(feats)
    df = pd.DataFrame(rows)
    aux = channel_params(df["rssi_mean"], df["rssi_std"], df["label"], rng)
    df = pd.concat([df, aux], axis=1)
    # Небольшой шум разметки — как в реальных полевых данных
    flip = rng.random(len(df)) < 0.02
    df.loc[flip, "label"] = 1 - df.loc[flip, "label"]
    df["source"] = "synthetic"
    return df.sample(frac=1.0, random_state=seed).reset_index(drop=True)


# ---------------------------------------------------------------------------
# Модели и метрики
# ---------------------------------------------------------------------------
def full_params(key: str, params: dict | None = None) -> dict:
    base = RF_DEFAULTS if key == "rf" else SVM_DEFAULTS
    out = dict(base)
    out.update({k: v for k, v in (params or {}).items() if k in base})
    return out


def make_model(key: str, params: dict | None = None, probability: bool = True):
    p = full_params(key, params)
    if key == "rf":
        return RandomForestClassifier(
            n_estimators=int(p["n_estimators"]),
            max_depth=None if p["max_depth"] in (None, 0) else int(p["max_depth"]),
            min_samples_split=int(p["min_samples_split"]),
            min_samples_leaf=int(p["min_samples_leaf"]),
            random_state=42,
            n_jobs=-1,
        )
    return Pipeline([
        ("scaler", StandardScaler()),
        ("svc", SVC(kernel=p["kernel"], C=float(p["C"]), gamma=p["gamma"], degree=int(p["degree"]),
                    probability=probability, random_state=42, cache_size=500,
                    max_iter=SVM_MAX_ITER)),
    ])


def model_display_name(key: str, params: dict | None = None) -> str:
    if key == "rf":
        return "Random Forest"
    kernel = full_params("svm", params)["kernel"]
    return f"SVM ({str(kernel).upper()})"


def evaluate(model, X_te: np.ndarray, y_te: np.ndarray) -> dict:
    """Метрики на отложенной выборке. Класс — по порогу p(NLOS) ≥ 0.5, как и во всём приложении."""
    t0 = time.perf_counter()
    proba = model.predict_proba(X_te)[:, 1]
    infer_us = (time.perf_counter() - t0) * 1e6 / max(1, len(X_te))
    y_pred = (proba >= 0.5).astype(int)
    try:
        auc = float(roc_auc_score(y_te, proba))
    except ValueError:  # в выборке один класс
        auc = None
    return {
        "accuracy": float(accuracy_score(y_te, y_pred)),
        "precision": float(precision_score(y_te, y_pred, pos_label=1, zero_division=0)),
        "recall": float(recall_score(y_te, y_pred, pos_label=1, zero_division=0)),
        "f1": float(f1_score(y_te, y_pred, pos_label=1, zero_division=0)),
        "roc_auc": auc,
        "confusion": confusion_matrix(y_te, y_pred, labels=[0, 1]).tolist(),
        "infer_us": round(infer_us, 2),
    }


def feature_importance(model) -> list[dict]:
    return sorted(
        [{"feature": f, "label": FEATURE_LABELS_RU[f], "importance": float(v)}
         for f, v in zip(FEATURES, model.feature_importances_)],
        key=lambda d: d["importance"], reverse=True)


def fit_and_score(key: str, params: dict, split: dict, with_cv: bool = True) -> tuple[object, dict]:
    """Обучить модель на train-части разбиения и посчитать метрики на test-части."""
    model = make_model(key, params)
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always", ConvergenceWarning)
        t0 = time.perf_counter()
        model.fit(split["X_tr"], split["y_tr"])
        train_ms = (time.perf_counter() - t0) * 1000
    converged = not any(issubclass(w.category, ConvergenceWarning) for w in caught)

    m = evaluate(model, split["X_te"], split["y_te"])
    m["train_ms"] = round(train_ms, 1)
    m["converged"] = converged
    if with_cv:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", ConvergenceWarning)
            cv = cross_val_score(make_model(key, params, probability=False), split["X"], split["y"],
                                 cv=StratifiedKFold(5, shuffle=True, random_state=42), scoring="accuracy")
        m["cv_mean"] = float(cv.mean())
        m["cv_std"] = float(cv.std())
    if key == "rf":
        m["feature_importance"] = feature_importance(model)
    return model, m


# ---------------------------------------------------------------------------
# Хранилище моделей и реестр версий
# ---------------------------------------------------------------------------
class ModelStore:
    def __init__(self) -> None:
        self.lock = threading.RLock()        # короткие операции чтения/подмены моделей
        self.train_lock = threading.Lock()   # обучение выполняется строго по одному
        self.models: dict = {}               # активные модели, которыми пользуется весь сайт
        self.metrics: dict = {}              # метрики базового обучения (metrics.json)
        self.split: dict | None = None       # фиксированное разбиение train/test
        self.versions: dict[str, list[dict]] = {"rf": [], "svm": []}
        self.version_models: dict[str, object] = {}
        self.active_version: dict[str, str] = {"rf": "rf-v0", "svm": "svm-v0"}
        self.active_key = "rf"

    # --- данные -----------------------------------------------------------
    def load_dataset(self) -> pd.DataFrame:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        if not DATASET_PATH.exists():
            generate_dataset().to_csv(DATASET_PATH, index=False)
        df = pd.read_csv(DATASET_PATH)
        if any(c not in df.columns for c in AUX_FEATURES):
            # Датасет старого формата — дополним параметрами канала (детерминированно) и сохраним
            aux = channel_params(df["rssi_mean"], df["rssi_std"], df["label"].fillna(0),
                                 np.random.default_rng(42))
            for c in AUX_FEATURES:
                df[c] = aux[c].values
            cols = FEATURES + ["label"] + AUX_FEATURES + [c for c in df.columns
                                                          if c not in FEATURES + ["label"] + AUX_FEATURES]
            df = df[cols]
            df.to_csv(DATASET_PATH, index=False)
        return df

    def _user_cols(self) -> list[str]:
        return FEATURES + ["label", "source", "timestamp", "author", "location", "note"]

    def load_user_samples(self) -> pd.DataFrame:
        cols = self._user_cols()
        if USER_SAMPLES_PATH.exists():
            try:
                df = pd.read_csv(USER_SAMPLES_PATH)
            except pd.errors.EmptyDataError:
                return pd.DataFrame(columns=cols)
            for c in cols:
                if c not in df.columns:
                    df[c] = "" if c in ("source", "timestamp", "author", "location", "note") else np.nan
            for c in ("source", "timestamp", "author", "location", "note"):
                df[c] = df[c].fillna("").astype(str)
            return df[cols]
        return pd.DataFrame(columns=cols)

    def _write_user_samples(self, df: pd.DataFrame) -> None:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        cols = self._user_cols()
        for c in cols:
            if c not in df.columns:
                df[c] = "" if c in ("source", "timestamp", "author", "location", "note") else np.nan
        df[cols].to_csv(USER_SAMPLES_PATH, index=False)

    def save_user_sample(
        self,
        feats: dict,
        label: int,
        source: str,
        author: str = "",
        location: str = "",
        note: str = "",
    ) -> int:
        with self.lock:
            df = self.load_user_samples()
            row = {k: round(float(feats[k]), 3) for k in FEATURES}
            row.update(
                label=int(label),
                source=str(source or "manual").strip()[:40],
                timestamp=datetime.now().isoformat(timespec="seconds"),
                author=str(author or "").strip()[:80],
                location=str(location or "").strip()[:80],
                note=str(note or "").strip()[:200],
            )
            df = pd.concat([df, pd.DataFrame([row])], ignore_index=True)
            self._write_user_samples(df)
            return int(len(df))

    def save_user_samples_bulk(
        self,
        rows_df: pd.DataFrame,
        source: str = "csv",
        author: str = "",
        location: str = "",
        note: str = "",
    ) -> dict:
        with self.lock:
            df = self.load_user_samples()
            ts = datetime.now().isoformat(timespec="seconds")
            add = rows_df[FEATURES + ["label"]].copy()
            for k in FEATURES:
                add[k] = pd.to_numeric(add[k], errors="coerce").round(3)
            add["label"] = pd.to_numeric(add["label"], errors="coerce").astype(int)
            add["source"] = str(source or "csv").strip()[:40]
            add["timestamp"] = ts
            add["author"] = str(author or "").strip()[:80]
            add["location"] = str(location or "").strip()[:80]
            add["note"] = str(note or "").strip()[:200]
            df = pd.concat([df, add[self._user_cols()]], ignore_index=True)
            self._write_user_samples(df)
            n_nlos = int((add["label"] == 1).sum())
            return {
                "added": int(len(add)),
                "n_los": int(len(add) - n_nlos),
                "n_nlos": n_nlos,
                "total": int(len(df)),
            }

    def list_contributions(self, limit: int = 100) -> dict:
        with self.lock:
            df = self.load_user_samples()
            total = int(len(df))
            n_los = int((df["label"] == 0).sum()) if total else 0
            n_nlos = int((df["label"] == 1).sum()) if total else 0
            n_trained = int(self.metrics.get("dataset", {}).get("n_user", 0))
            by_source = {str(k): int(v) for k, v in df["source"].value_counts().items()} if total else {}

            items = []
            if total:
                tail = df.tail(limit).iloc[::-1]
                for idx, r in tail.iterrows():
                    item = {
                        "id": int(idx),
                        "label": "NLOS" if int(r["label"]) == 1 else "LOS",
                        "source": str(r["source"]),
                        "timestamp": str(r["timestamp"]),
                        "author": str(r["author"]),
                        "location": str(r["location"]),
                        "note": str(r["note"]),
                    }
                    for f in FEATURES:
                        v = r[f]
                        item[f] = round(float(v), 3) if pd.notna(v) else None
                    items.append(item)

            return {
                "total": total,
                "n_los": n_los,
                "n_nlos": n_nlos,
                "n_trained": n_trained,
                "n_pending": max(0, total - n_trained),
                "by_source": by_source,
                "items": items,
            }

    def delete_contribution(self, row_id: int) -> dict:
        with self.lock:
            df = self.load_user_samples()
            if row_id < 0 or row_id >= len(df):
                raise KeyError(row_id)
            df = df.drop(index=row_id).reset_index(drop=True)
            if len(df) == 0:
                USER_SAMPLES_PATH.unlink(missing_ok=True)
            else:
                self._write_user_samples(df)
            return {"deleted": True, "total": int(len(df))}

    def clear_contributions(self) -> dict:
        with self.lock:
            USER_SAMPLES_PATH.unlink(missing_ok=True)
            return {"cleared": True, "total": 0}

    def _build_split(self, n_user: int | None = None) -> dict:
        base = self.load_dataset()
        user = self.load_user_samples()
        if n_user is not None:
            user = user.head(int(n_user))
        df = pd.concat([base, user], ignore_index=True) if len(user) else base
        df = df.dropna(subset=FEATURES + ["label"])
        X = df[FEATURES].astype(float).values
        y = df["label"].astype(int).values
        X_tr, X_te, y_tr, y_te = train_test_split(X, y, test_size=0.25, stratify=y, random_state=42)
        return {"X": X, "y": y, "X_tr": X_tr, "X_te": X_te, "y_tr": y_tr, "y_te": y_te,
                "n_base": int(len(base)), "n_user": int(len(user))}

    # --- версии -------------------------------------------------------------
    def _base_version(self, key: str, model) -> dict:
        base_m = self.metrics.get("models", {}).get(key, {})
        m = evaluate(model, self.split["X_te"], self.split["y_te"])
        for k in ("cv_mean", "cv_std", "train_ms"):
            if k in base_m:
                m[k] = base_m[k]
        m["converged"] = True
        if key == "rf":
            m["feature_importance"] = feature_importance(model)
        params = full_params(key, None)
        return {"id": f"{key}-v0", "key": key, "version": 0, "label": "Базовая модель", "base": True,
                "name": model_display_name(key, params), "params": params, "metrics": m,
                "created_at": self.metrics.get("trained_at")}

    def _reset_versions(self, base_models: dict) -> None:
        self.versions = {k: [self._base_version(k, base_models[k])] for k in MODEL_KEYS}
        self.version_models = {f"{k}-v0": base_models[k] for k in MODEL_KEYS}
        self.active_version = {k: f"{k}-v0" for k in MODEL_KEYS}

    def _find_version(self, version_id: str) -> dict | None:
        for k in MODEL_KEYS:
            for v in self.versions[k]:
                if v["id"] == version_id:
                    return v
        return None

    def _save_tuning(self) -> None:
        tuned = {k: [v for v in self.versions[k] if v["version"] > 0] for k in MODEL_KEYS}
        payload = {
            "trained_at": self.metrics.get("trained_at"),
            "versions": tuned,
            "models": {v["id"]: self.version_models[v["id"]] for k in MODEL_KEYS for v in tuned[k]},
            "active_version": self.active_version,
            "active_key": self.active_key,
        }
        try:
            joblib.dump(payload, TUNING_PATH)
        except Exception as exc:  # noqa: BLE001
            print("[ml] не удалось сохранить историю тюнинга:", exc)

    def _load_tuning(self) -> None:
        if not TUNING_PATH.exists():
            return
        try:
            data = joblib.load(TUNING_PATH)
        except Exception:  # noqa: BLE001
            return
        if data.get("trained_at") != self.metrics.get("trained_at"):
            return  # история относится к другому разбиению — не используем
        for k in MODEL_KEYS:
            for v in data.get("versions", {}).get(k, []):
                model = data.get("models", {}).get(v["id"])
                if model is not None:
                    self.versions[k].append(v)
                    self.version_models[v["id"]] = model
        for k, vid in (data.get("active_version") or {}).items():
            if k in MODEL_KEYS and vid in self.version_models:
                self.active_version[k] = vid
        if data.get("active_key") in MODEL_KEYS:
            self.active_key = data["active_key"]

    def _apply_active(self) -> None:
        self.models = {k: self.version_models[self.active_version[k]] for k in MODEL_KEYS}

    # --- обучение ---------------------------------------------------------
    def ensure_ready(self) -> None:
        with self.lock:
            loaded = False
            if MODELS_PATH.exists() and METRICS_PATH.exists() and DATASET_PATH.exists():
                try:
                    models = joblib.load(MODELS_PATH)
                    metrics = json.loads(METRICS_PATH.read_text(encoding="utf-8"))
                    if set(models) == set(MODEL_KEYS):
                        self.metrics = metrics
                        self.split = self._build_split(metrics.get("dataset", {}).get("n_user", 0))
                        self._reset_versions(models)
                        self._load_tuning()
                        self._apply_active()
                        loaded = True
                except Exception as exc:  # повреждённые/несовместимые файлы — переобучим
                    print("[ml] не удалось загрузить модели, переобучение:", exc)
            if not loaded:
                self.train()

    def train(self) -> dict:
        """Базовое переобучение (параметры по умолчанию) на актуальном датасете.

        Создаёт новое разбиение train/test, поэтому история тюнинга сбрасывается.
        """
        with self.train_lock:
            split = self._build_split(None)
            result: dict = {"models": {}}
            models = {}
            for key in ("svm", "rf"):
                params = full_params(key, None)
                model, m = fit_and_score(key, params, split, with_cv=True)
                m.pop("converged", None)
                m["name"] = MODEL_NAMES[key]
                m["params"] = params
                result["models"][key] = m
                models[key] = model

            rng = np.random.default_rng(0)
            X_te, y_te = split["X_te"], split["y_te"]
            idx = rng.choice(len(X_te), size=min(500, len(X_te)), replace=False)
            result["scatter"] = [
                {"rssi_mean": round(float(X_te[i][1]), 2),
                 "rssi_std": round(float(X_te[i][2]), 2),
                 "label": int(y_te[i])} for i in idx
            ]
            y = split["y"]
            result["dataset"] = {
                "n_total": int(len(y)),
                "n_los": int((y == 0).sum()),
                "n_nlos": int((y == 1).sum()),
                "n_synthetic": split["n_base"],
                "n_user": split["n_user"],
                "n_train": int(len(split["X_tr"])),
                "n_test": int(len(X_te)),
                "window": WINDOW,
                "features": FEATURES,
            }
            result["trained_at"] = datetime.now().isoformat(timespec="seconds")

            with self.lock:
                self.metrics = result
                self.split = split
                self._reset_versions(models)
                self._apply_active()
                joblib.dump(models, MODELS_PATH)
                METRICS_PATH.write_text(json.dumps(result, ensure_ascii=False, indent=1), encoding="utf-8")
                if TUNING_PATH.exists():
                    TUNING_PATH.unlink(missing_ok=True)
            return result

    # --- тюнинг -----------------------------------------------------------
    def tune(self, requests: dict[str, dict]) -> list[str]:
        """Обучить новые версии моделей с заданными гиперпараметрами на том же разбиении train/test."""
        if not requests:
            raise ValueError("Не выбрана ни одна модель для переобучения")
        with self.train_lock:
            split = self.split
            created: list[tuple[str, object, dict]] = []
            for key in MODEL_KEYS:
                if key not in requests:
                    continue
                params = full_params(key, requests[key])
                model, m = fit_and_score(key, params, split, with_cv=True)
                created.append((key, model, {"params": params, "metrics": m}))

            new_ids = []
            with self.lock:
                for key, model, info in created:
                    num = max(v["version"] for v in self.versions[key]) + 1
                    vid = f"{key}-v{num}"
                    self.versions[key].append({
                        "id": vid, "key": key, "version": num, "label": f"Версия {num}", "base": False,
                        "name": model_display_name(key, info["params"]), "params": info["params"],
                        "metrics": info["metrics"],
                        "created_at": datetime.now().isoformat(timespec="seconds"),
                    })
                    self.version_models[vid] = model
                    new_ids.append(vid)
                    self._prune(key)
                self._save_tuning()
            return new_ids

    def _prune(self, key: str) -> None:
        tuned = [v for v in self.versions[key] if v["version"] > 0]
        while len(tuned) > MAX_TUNED_VERSIONS:
            victim = next((v for v in tuned if v["id"] != self.active_version[key]), None)
            if victim is None:
                break
            self.versions[key].remove(victim)
            self.version_models.pop(victim["id"], None)
            tuned.remove(victim)

    def activate(self, version_id: str) -> dict:
        with self.lock:
            v = self._find_version(version_id)
            if v is None or version_id not in self.version_models:
                raise KeyError(version_id)
            self.active_version[v["key"]] = version_id
            self.active_key = v["key"]
            self._apply_active()
            self._save_tuning()
            return v

    def set_active_key(self, key: str) -> None:
        with self.lock:
            self.active_key = key
            self._save_tuning()

    def reset_tuning(self) -> None:
        with self.train_lock, self.lock:
            for k in MODEL_KEYS:
                for v in [v for v in self.versions[k] if v["version"] > 0]:
                    self.version_models.pop(v["id"], None)
                self.versions[k] = [v for v in self.versions[k] if v["version"] == 0]
            self.active_version = {k: f"{k}-v0" for k in MODEL_KEYS}
            self._apply_active()
            TUNING_PATH.unlink(missing_ok=True)

    # --- сводки -------------------------------------------------------------
    def active_meta(self, key: str) -> dict:
        v = self._find_version(self.active_version[key]) or {}
        return {"version_id": v.get("id"), "version": v.get("version", 0), "label": v.get("label"),
                "name": v.get("name", MODEL_NAMES[key]), "params": v.get("params", {})}

    def active_info(self) -> dict:
        with self.lock:
            return {"active_key": self.active_key,
                    "models": {k: self.active_meta(k) for k in MODEL_KEYS}}

    def tuning_state(self) -> dict:
        with self.lock:
            versions = {k: [dict(v, is_active=(v["id"] == self.active_version[k])) for v in self.versions[k]]
                        for k in MODEL_KEYS}
            split = self.split or {}
            return {
                "split": {"n_train": int(len(split.get("X_tr", []))), "n_test": int(len(split.get("X_te", []))),
                          "n_total": int(len(split.get("y", []))), "test_size": 0.25, "random_state": 42},
                "trained_at": self.metrics.get("trained_at"),
                "defaults": {"rf": RF_DEFAULTS, "svm": SVM_DEFAULTS},
                "max_versions": MAX_TUNED_VERSIONS,
                "active_key": self.active_key,
                "active_version": dict(self.active_version),
                "versions": versions,
            }

    def metrics_with_active(self) -> dict:
        """metrics.json, в котором метрики моделей заменены метриками активных версий."""
        with self.lock:
            data = json.loads(json.dumps(self.metrics))
            for k in MODEL_KEYS:
                v = self._find_version(self.active_version[k])
                if not v:
                    continue
                merged = dict(data["models"].get(k, {}))
                for mk in ("cv_mean", "cv_std"):
                    merged.pop(mk, None)
                merged.update(v["metrics"])
                merged.update(name=v["name"], params=v["params"], version=v["version"],
                              version_label=v["label"], version_id=v["id"])
                data["models"][k] = merged
            data["active_key"] = self.active_key
            return data

    # --- предсказание -----------------------------------------------------
    def predict_proba(self, X: np.ndarray, key: str) -> np.ndarray:
        """Вероятность класса NLOS для каждой строки (активная версия модели)."""
        with self.lock:
            model = self.models[key]
            return model.predict_proba(np.asarray(X, dtype=float))[:, 1]

    def verdict(self, feats: dict) -> dict:
        x = np.array([[feats[f] for f in FEATURES]], dtype=float)
        out = {}
        for key in MODEL_KEYS:
            t0 = time.perf_counter()
            p = float(self.predict_proba(x, key)[0])
            infer_ms = (time.perf_counter() - t0) * 1000
            out[key] = {
                "label": "NLOS" if p >= 0.5 else "LOS",
                "p_nlos": round(p, 4),
                "confidence": round(max(p, 1 - p), 4),
                "infer_ms": round(infer_ms, 3),
            }
        return out


store = ModelStore()
