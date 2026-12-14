"""FastAPI-приложение LOS/NLOS Lab."""
from __future__ import annotations

import io
import time
import uuid
from contextlib import asynccontextmanager
from datetime import datetime
from typing import Annotated, Literal, Optional, Union

import numpy as np
import pandas as pd
from fastapi import FastAPI, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sklearn.metrics import (
    accuracy_score,
    confusion_matrix,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)

from .coverage import build_coverage, classify_points, measure_point
from .eda import build_eda
from .ml import FEATURES, LABEL_TO_INT, WINDOW, generate_dataset, rolling_features, store, window_features
from .telemetry import telemetry

MAX_CSV_BYTES = 100 * 1024 * 1024
MAX_CSV_ROWS = 1_000_000
MAX_CSV_CACHE_BYTES = 150 * 1024 * 1024
PREVIEW_ROWS = 200
LABEL_COLUMNS = ("label", "condition")
CSV_RESULTS: dict[str, tuple[str, bytes]] = {}


@asynccontextmanager
async def lifespan(app: FastAPI):
    print("[LOS/NLOS Lab] Подготовка датасета и моделей…")
    store.ensure_ready()
    m = store.metrics_with_active()["models"]
    print(f"[LOS/NLOS Lab] Готово: RF acc={m['rf']['accuracy']:.3f}, SVM acc={m['svm']['accuracy']:.3f}, "
          f"активная модель: {store.active_key} ({store.active_version[store.active_key]})")
    telemetry.detect_default_mode()
    print(f"[LOS/NLOS Lab] Режим телеметрии по умолчанию: {telemetry.mode}")
    telemetry.start()
    yield
    await telemetry.stop()


app = FastAPI(title="LOS/NLOS Lab API", version="1.1.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


# ---------------------------------------------------------------------------
# Понятные сообщения об ошибках валидации (на русском)
# ---------------------------------------------------------------------------
def _ru_error(err: dict) -> tuple[str, str]:
    loc = [str(x) for x in err.get("loc", ()) if x not in ("body", "query", "form", "path")]
    # у Union-полей pydantic добавляет в путь имя ветки (literal[...], float, …) — убираем
    field = ".".join(p for p in loc if "[" not in p and p not in ("float", "int", "str", "bool")) or "запрос"
    t = err.get("type", "")
    ctx = err.get("ctx") or {}
    msg = {
        "greater_than_equal": f"должно быть ≥ {ctx.get('ge')}",
        "greater_than": f"должно быть > {ctx.get('gt')}",
        "less_than_equal": f"должно быть ≤ {ctx.get('le')}",
        "less_than": f"должно быть < {ctx.get('lt')}",
        "int_parsing": "должно быть целым числом",
        "int_from_float": "должно быть целым числом",
        "int_type": "должно быть целым числом",
        "float_parsing": "должно быть числом",
        "float_type": "должно быть числом",
        "finite_number": "должно быть конечным числом",
        "bool_parsing": "должно быть true или false",
        "literal_error": f"допустимые значения: {ctx.get('expected')}",
        "missing": "обязательное поле",
        "extra_forbidden": "неизвестный параметр",
        "string_pattern_mismatch": "некорректный формат",
        "string_type": "должно быть строкой",
        "json_invalid": "некорректный JSON",
        "model_attributes_type": "ожидается объект",
        "dict_type": "ожидается объект",
    }.get(t)
    if msg is None:
        msg = str(err.get("msg", "некорректное значение")).replace("Value error, ", "")
    return field, msg


@app.exception_handler(RequestValidationError)
async def validation_handler(request: Request, exc: RequestValidationError):
    by_field: dict[str, list[str]] = {}
    for e in exc.errors():
        field, msg = _ru_error(e)
        by_field.setdefault(field, [])
        if msg not in by_field[field]:
            by_field[field].append(msg)
    parts = []
    for field, msgs in by_field.items():
        if field.endswith("gamma") and len(msgs) > 1:
            parts.append(f"{field} — допустимо «scale», «auto» или число > 0 и ≤ 100")
        else:
            parts.append(f"{field} — {' или '.join(msgs)}")
    return JSONResponse(status_code=422, content={
        "detail": "Некорректные входные данные: " + "; ".join(parts),
        "errors": [{"field": f, "messages": m} for f, m in by_field.items()],
    })


# ---------------------------------------------------------------------------
# Схемы запросов
# ---------------------------------------------------------------------------
class ModeIn(BaseModel):
    mode: Literal["real", "sim"]


class PauseIn(BaseModel):
    paused: bool


class ProbeIn(BaseModel):
    switch_to_real: bool = True


class ScenarioIn(BaseModel):
    scenario: Literal["los", "nlos"]


class SaveIn(BaseModel):
    label: Literal["LOS", "NLOS"]


class RFParams(BaseModel):
    model_config = ConfigDict(extra="forbid")
    n_estimators: int = Field(200, ge=10, le=1000, description="Число деревьев")
    max_depth: Optional[int] = Field(None, ge=1, le=100, description="Максимальная глубина (null — без ограничения)")
    min_samples_split: int = Field(2, ge=2, le=100, description="Мин. образцов для разбиения узла")


class SVMParams(BaseModel):
    model_config = ConfigDict(extra="forbid")
    C: float = Field(3.0, gt=0, le=1000, description="Параметр регуляризации")
    kernel: Literal["rbf", "linear", "poly"] = "rbf"
    gamma: Union[Literal["scale", "auto"], Annotated[float, Field(gt=0, le=100)]] = "scale"
    degree: int = Field(3, ge=2, le=5, description="Степень полинома (только для kernel=poly)")


class TuneIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    rf: Optional[RFParams] = None
    svm: Optional[SVMParams] = None

    @model_validator(mode="after")
    def at_least_one(self):
        if self.rf is None and self.svm is None:
            raise ValueError("укажите параметры хотя бы одной модели (rf и/или svm)")
        return self


class ActivateIn(BaseModel):
    version_id: str = Field(..., pattern=r"^(rf|svm)-v\d{1,4}$")


class ActiveKeyIn(BaseModel):
    key: Literal["rf", "svm"]


class TruthIn(BaseModel):
    mode: Literal["auto", "manual", "off"]
    label: Optional[Literal["LOS", "NLOS"]] = None

    @model_validator(mode="after")
    def label_for_manual(self):
        if self.mode == "manual" and self.label is None:
            raise ValueError("для ручной сверки укажите фактическое состояние label: LOS или NLOS")
        return self


class ManualContributionIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    label: Literal["LOS", "NLOS"]
    rssi_series: Optional[list[float]] = None
    rssi_curr: Optional[float] = Field(None, ge=-120, le=0)
    rssi_mean: Optional[float] = Field(None, ge=-120, le=0)
    rssi_std: Optional[float] = Field(None, ge=0, le=60)
    rssi_min: Optional[float] = Field(None, ge=-120, le=0)
    rssi_max: Optional[float] = Field(None, ge=-120, le=0)
    rssi_diff: Optional[float] = Field(None, ge=-100, le=100)
    source: Literal["manual", "live_window"] = "manual"
    author: str = Field("", max_length=80)
    location: str = Field("", max_length=80)
    note: str = Field("", max_length=200)

    @model_validator(mode="after")
    def check_payload(self):
        if self.rssi_series is not None:
            if len(self.rssi_series) < 2 or len(self.rssi_series) > 60:
                raise ValueError("серия RSSI должна содержать от 2 до 60 значений")
            for v in self.rssi_series:
                if not np.isfinite(v) or v < -120 or v > 0:
                    raise ValueError("значения RSSI должны находиться в диапазоне от -120 до 0 dBm")
            return self
        missing = [f for f in FEATURES if getattr(self, f) is None]
        if missing:
            raise ValueError(f"укажите все 6 признаков ({', '.join(missing)}) или серию rssi_series")
        if self.rssi_min > self.rssi_max:
            raise ValueError("rssi_min не может быть больше rssi_max")
        return self


class CoverageMeasureIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    x: float = Field(..., ge=0.0, le=100.0)
    y: float = Field(..., ge=0.0, le=100.0)
    point_id: Optional[str] = Field(None, max_length=24)
    zone: Optional[str] = Field(None, max_length=80)
    use_live: bool = True
    seed: Optional[int] = Field(None, ge=0, le=2_147_483_647)


class CoverageClassifyIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    points: list[dict] = Field(..., min_length=1, max_length=500)


# ---------------------------------------------------------------------------
# Телеметрия
# ---------------------------------------------------------------------------
@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.get("/api/telemetry")
def get_telemetry():
    return telemetry.snapshot()


@app.post("/api/telemetry/pause")
def set_paused(body: PauseIn):
    telemetry.set_paused(body.paused)
    return {"paused": telemetry.paused}


@app.post("/api/telemetry/reset")
def reset_telemetry():
    telemetry.reset()
    return {"reset": True}


@app.get("/api/telemetry/export")
def export_telemetry():
    data = telemetry.export_csv()
    fname = f"telemetry_{datetime.now().strftime('%Y%m%d_%H%M%S')}.csv"
    return Response(
        data,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


@app.post("/api/wifi/probe")
def probe_wifi(body: ProbeIn = ProbeIn()):
    return telemetry.probe_wifi(switch_to_real=body.switch_to_real)


@app.post("/api/mode")
def set_mode(body: ModeIn):
    telemetry.set_mode(body.mode)
    return {"mode": telemetry.mode}


@app.post("/api/sim/scenario")
def set_scenario(body: ScenarioIn):
    telemetry.set_scenario(body.scenario)
    return {"scenario": body.scenario}


@app.post("/api/dataset/save")
def save_window(body: SaveIn):
    res = telemetry.current_window_features()
    if res is None:
        raise HTTPException(400, "Недостаточно замеров в окне — подождите пару секунд")
    feats, source = res
    n_user = store.save_user_sample(feats, LABEL_TO_INT[body.label], source)
    return {"saved": True, "label": body.label, "features": feats, "n_user": n_user,
            "message": f"Окно замеров сохранено как {body.label}. Пользовательских примеров: {n_user}"}


# ---------------------------------------------------------------------------
# Оценка в реальном времени
# ---------------------------------------------------------------------------
@app.post("/api/realtime/truth")
def set_truth(body: TruthIn):
    return telemetry.set_truth(body.mode, body.label)


@app.post("/api/realtime/reset")
def reset_realtime():
    telemetry.reset_realtime()
    return {"reset": True}


# ---------------------------------------------------------------------------
# Модели, тюнинг и активная версия
# ---------------------------------------------------------------------------
@app.get("/api/models/metrics")
def get_metrics():
    data = store.metrics_with_active()
    data["dataset"] = dict(data["dataset"], n_user_pending=len(store.load_user_samples()))
    return data


def _ensure_not_training():
    if store.train_lock.locked():
        raise HTTPException(409, "Обучение уже выполняется — дождитесь завершения текущего запуска")


@app.post("/api/models/retrain")
def retrain():
    _ensure_not_training()
    result = store.train()
    telemetry.reset_realtime()
    return result


@app.get("/api/models/active")
def get_active():
    return store.active_info()


@app.post("/api/models/active")
def set_active_key(body: ActiveKeyIn):
    store.set_active_key(body.key)
    return store.active_info()


@app.post("/api/models/activate")
def activate_version(body: ActivateIn):
    try:
        v = store.activate(body.version_id)
    except KeyError:
        raise HTTPException(404, f"Версия модели «{body.version_id}» не найдена в истории запусков") from None
    telemetry.reset_realtime()  # живая точность теперь относится к новой версии
    return {"activated": v["id"], "label": v["label"], "name": v["name"], **store.active_info()}


@app.get("/api/tuning")
def tuning_state():
    return store.tuning_state()


@app.post("/api/tuning/train")
def tuning_train(body: TuneIn):
    _ensure_not_training()
    requests = {}
    if body.rf is not None:
        requests["rf"] = body.rf.model_dump()
    if body.svm is not None:
        requests["svm"] = body.svm.model_dump()
    t0 = time.perf_counter()
    try:
        created = store.tune(requests)
    except ValueError as e:
        raise HTTPException(400, f"Не удалось обучить модель с такими параметрами: {e}") from e
    state = store.tuning_state()
    state["created"] = created
    state["elapsed_ms"] = round((time.perf_counter() - t0) * 1000, 1)
    return state


@app.post("/api/tuning/reset")
def tuning_reset():
    _ensure_not_training()
    store.reset_tuning()
    telemetry.reset_realtime()
    return store.tuning_state()


@app.get("/api/coverage")
def coverage(seed: int = Query(7, ge=0, le=1_000_000)):
    return build_coverage(seed)


@app.post("/api/coverage/measure")
def coverage_measure(body: CoverageMeasureIn):
    live_win = None
    live_src = "sim"
    if body.use_live:
        with telemetry.lock:
            recent = list(telemetry.samples)[-WINDOW:]
            if len(recent) >= 2 and recent[-1].get("source") == "wifi":
                live_win = [float(s["rssi"]) for s in recent]
                live_src = "wifi"
    try:
        return measure_point(
            x=body.x,
            y=body.y,
            point_id=body.point_id or f"PT-{uuid.uuid4().hex[:4].upper()}",
            zone=body.zone,
            live_window=live_win,
            live_source=live_src,
            seed=body.seed,
        )
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@app.post("/api/coverage/classify")
def coverage_classify(body: CoverageClassifyIn):
    points = classify_points(body.points)
    if not points:
        raise HTTPException(400, "В JSON не найдено ни одной корректной точки внутри контура аудитории")
    return {"points": points, "count": len(points)}


# ---------------------------------------------------------------------------
# EDA
# ---------------------------------------------------------------------------
@app.get("/api/eda")
def eda(include_user: bool = True,
        bins: int = Query(30, ge=5, le=100),
        scatter_n: int = Query(1500, ge=100, le=5000)):
    return build_eda(include_user=include_user, bins=bins, scatter_n=scatter_n)


# ---------------------------------------------------------------------------
# CSV
# ---------------------------------------------------------------------------
def _read_csv(content: bytes) -> pd.DataFrame:
    last_err = None
    for enc in ("utf-8-sig", "cp1251"):
        try:
            return pd.read_csv(io.BytesIO(content), sep=None, engine="python", encoding=enc)
        except UnicodeDecodeError as e:
            last_err = e
        except pd.errors.EmptyDataError as e:
            raise HTTPException(400, "Файл не содержит данных") from e
        except Exception as e:  # noqa: BLE001
            raise HTTPException(400, f"Не удалось разобрать CSV: {e}") from e
    raise HTTPException(400, f"Неизвестная кодировка файла: {last_err}")


def _normalize_label(v):
    if pd.isna(v):
        return np.nan
    s = str(v).strip().upper()
    if s in ("0", "LOS", "0.0"):
        return "LOS"
    if s in ("1", "NLOS", "1.0"):
        return "NLOS"
    return np.nan


def _json_records(frame: pd.DataFrame) -> list[dict]:
    return frame.astype(object).where(frame.notna(), None).to_dict(orient="records")


@app.post("/api/predict/csv")
async def predict_csv(file: UploadFile = File(...),
                      model: Literal["rf", "svm", "active"] = Form("active")):
    name = file.filename or "data.csv"
    if not name.lower().endswith(".csv"):
        raise HTTPException(400, "Ожидается файл с расширением .csv")
    content = await file.read()
    if not content or not content.strip():
        raise HTTPException(400, "Файл пустой")
    if len(content) > MAX_CSV_BYTES:
        raise HTTPException(400, "Файл больше 100 МБ")
    df = _read_csv(content)
    if df.empty:
        raise HTTPException(400, "В файле есть заголовок, но нет ни одной строки данных")
    if len(df) > MAX_CSV_ROWS:
        raise HTTPException(400, f"Слишком много строк ({len(df)}). Максимум — {MAX_CSV_ROWS}")
    df.columns = [str(c).strip() for c in df.columns]
    if len(set(c.lower() for c in df.columns)) != len(df.columns):
        raise HTTPException(400, "В файле есть повторяющиеся названия колонок")
    lower = {c.lower(): c for c in df.columns}
    key = store.active_key if model == "active" else model
    meta = store.active_meta(key)

    # --- Проверка признаков сигнала -----------------------------------------
    if all(f in lower for f in FEATURES):
        X = df[[lower[f] for f in FEATURES]].apply(pd.to_numeric, errors="coerce")
        X.columns = FEATURES
        input_format = "признаки (6 колонок)"
        feature_check = [{"feature": f, "status": "found", "column": lower[f]} for f in FEATURES]
    elif "rssi" in lower:
        rssi = pd.to_numeric(df[lower["rssi"]], errors="coerce")
        if rssi.notna().sum() == 0:
            raise HTTPException(400, "Колонка rssi не содержит ни одного числового значения")
        X = rolling_features(rssi.interpolate(limit_direction="both"))
        for f in FEATURES:
            df[f] = X[f].round(3)
        input_format = f"временной ряд RSSI (окно {WINDOW})"
        feature_check = [{"feature": f, "status": "computed", "column": lower["rssi"]} for f in FEATURES]
    else:
        missing = [f for f in FEATURES if f not in lower]
        found = [f for f in FEATURES if f in lower]
        hint = f" Найдены: {', '.join(found)}." if found else ""
        raise HTTPException(
            400,
            f"Не хватает признаков сигнала: {', '.join(missing)}.{hint} Нужны все 6 колонок "
            f"({', '.join(FEATURES)}) либо одна колонка rssi (временной ряд, dBm).")

    valid = X.notna().all(axis=1).values
    if valid.sum() == 0:
        raise HTTPException(400, "Нет ни одной строки с корректными числовыми значениями признаков")

    proba = np.full(len(df), np.nan)
    proba[valid] = store.predict_proba(X[valid].values, key)
    pred = np.where(valid, np.where(proba >= 0.5, "NLOS", "LOS"), "")
    conf = np.maximum(proba, 1 - proba)
    df["prediction"] = pred
    df["p_nlos"] = np.round(proba, 4)
    df["confidence"] = np.round(conf, 4)

    # --- Режим 2: контрольная разметка ---------------------------------------
    truth_col = next((lower[c] for c in LABEL_COLUMNS if c in lower), None)
    mode = "unlabeled"
    metrics = None
    warning = None
    errors_mask = np.zeros(len(df), dtype=bool)
    if truth_col is not None:
        truth = df[truth_col].map(_normalize_label)
        mask = truth.notna().values & valid
        if mask.sum() > 0:
            mode = "labeled"
            yt = (truth.values[mask] == "NLOS").astype(int)
            pv = proba[mask]
            yp = (pv >= 0.5).astype(int)
            single = len(np.unique(yt)) < 2
            correct = pd.Series([None] * len(df), dtype=object)
            correct[mask] = yt == yp
            df["correct"] = correct.values
            errors_mask = mask.copy()
            errors_mask[mask] = yt != yp
            metrics = {
                "accuracy": float(accuracy_score(yt, yp)),
                "precision": float(precision_score(yt, yp, pos_label=1, zero_division=0)),
                "recall": float(recall_score(yt, yp, pos_label=1, zero_division=0)),
                "f1": float(f1_score(yt, yp, pos_label=1, zero_division=0)),
                "roc_auc": None if single else float(roc_auc_score(yt, pv)),
                "confusion": confusion_matrix(yt, yp, labels=[0, 1]).tolist(),
                "n_labeled": int(mask.sum()),
                "n_correct": int((yt == yp).sum()),
                "n_errors": int((yt != yp).sum()),
                "n_unlabeled": int(valid.sum() - mask.sum()),
                "true_los": int((yt == 0).sum()),
                "true_nlos": int((yt == 1).sum()),
                "single_class": bool(single),
            }
            if single:
                warning = ("В контрольной разметке только один класс — ROC-AUC не определён, "
                           "Precision/Recall для NLOS интерпретируйте осторожно.")
        else:
            warning = (f"Колонка «{truth_col}» найдена, но её значения не распознаны (ожидаются LOS/NLOS "
                       "или 0/1) — файл обработан как неразмеченный (режим 1).")

    n_valid = int(valid.sum())
    n_nlos = int((pred == "NLOS").sum())
    n_los = n_valid - n_nlos
    cvals = conf[valid]
    hist_edges = np.linspace(0.5, 1.0, 11)
    conf_hist, _ = np.histogram(cvals, bins=hist_edges)

    rid = uuid.uuid4().hex[:12]
    out_name = name.rsplit(".", 1)[0] + f"_{key}_v{meta['version']}_result.csv"
    out_bytes = df.to_csv(index=False).encode("utf-8-sig")
    CSV_RESULTS[rid] = (out_name, out_bytes)
    while len(CSV_RESULTS) > 1 and (
        len(CSV_RESULTS) > 10 or sum(len(v[1]) for v in CSV_RESULTS.values()) > MAX_CSV_CACHE_BYTES
    ):
        CSV_RESULTS.pop(next(iter(CSV_RESULTS)))

    view = df.copy()
    view.insert(0, "_row", np.arange(1, len(df) + 1))
    view["_error"] = errors_mask
    view["_valid"] = valid
    columns = list(df.columns)
    preview = _json_records(view.head(PREVIEW_ROWS))
    error_rows = _json_records(view[errors_mask].head(PREVIEW_ROWS))

    return {
        "id": rid,
        "filename": name,
        "model": key,
        "model_name": meta["name"],
        "model_version": meta["version"],
        "model_version_label": meta["label"],
        "model_params": meta["params"],
        "input_format": input_format,
        "feature_check": feature_check,
        "mode": mode,
        "truth_column": truth_col,
        "warning": warning,
        "total": int(len(df)),
        "valid": n_valid,
        "skipped": int(len(df) - n_valid),
        "n_los": n_los,
        "n_nlos": n_nlos,
        "pct_los": round(100 * n_los / n_valid, 2) if n_valid else 0.0,
        "pct_nlos": round(100 * n_nlos / n_valid, 2) if n_valid else 0.0,
        "mean_confidence": float(np.mean(cvals)) if len(cvals) else None,
        "min_confidence": float(np.min(cvals)) if len(cvals) else None,
        "low_confidence": int((cvals < 0.7).sum()),
        "confidence_hist": [{"x0": round(float(hist_edges[i]), 2), "x1": round(float(hist_edges[i + 1]), 2),
                             "count": int(conf_hist[i])} for i in range(len(conf_hist))],
        "metrics": metrics,
        "agreement": metrics["accuracy"] if metrics else None,
        "columns": columns,
        "preview": preview,
        "error_rows": error_rows,
        "preview_limit": PREVIEW_ROWS,
    }


@app.get("/api/predict/csv/{rid}/download")
def download_result(rid: str):
    if rid not in CSV_RESULTS:
        raise HTTPException(404, "Результат не найден — загрузите файл заново")
    name, data = CSV_RESULTS[rid]
    return Response(data, media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{name}"'})


def _template_df(n: int, seed: int, labeled: bool) -> pd.DataFrame:
    df = generate_dataset(n=n, seed=seed)
    out = df[FEATURES].round(3)
    out.insert(0, "sample_id", [f"U-{i + 1:04d}" for i in range(len(out))])
    if labeled:
        out["label"] = df["label"].map({0: "LOS", 1: "NLOS"})
    return out


@app.get("/api/csv/template")
def csv_template(n: int = Query(60, ge=10, le=5000),
                 seed: Optional[int] = Query(None, ge=0, le=2_147_483_647),
                 labeled: bool = False):
    """Шаблон «невиданных» данных: сгенерирован с другим зерном, чем обучающая выборка (seed=42)."""
    s = seed if seed is not None else 1000 + int(time.time()) % 900_000
    if s == 42:
        s = 43
    df = _template_df(n, s, labeled)
    kind = "labeled" if labeled else "unlabeled"
    return Response(df.to_csv(index=False).encode("utf-8-sig"), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="unseen_{kind}_{n}_seed{s}.csv"'})


@app.get("/api/sample-csv")
def sample_csv():
    df = generate_dataset(n=60, seed=2026)[FEATURES + ["label"]]
    df[FEATURES] = df[FEATURES].round(3)
    df["label"] = df["label"].map({0: "LOS", 1: "NLOS"})
    return Response(df.to_csv(index=False).encode("utf-8-sig"), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": 'attachment; filename="sample_signals_labeled.csv"'})


# ---------------------------------------------------------------------------
# Внесение пользовательского вклада в обучающий датасет
# ---------------------------------------------------------------------------
MAX_CONTRIB_CSV_ROWS = 100_000


@app.get("/api/contributions")
def list_contributions(limit: int = Query(100, ge=1, le=500)):
    return store.list_contributions(limit=limit)


@app.post("/api/contributions/manual")
def add_manual_contribution(body: ManualContributionIn):
    if body.rssi_series is not None:
        feats = window_features(body.rssi_series)
    else:
        feats = {f: float(getattr(body, f)) for f in FEATURES}
    total = store.save_user_sample(
        feats,
        LABEL_TO_INT[body.label],
        body.source,
        author=body.author,
        location=body.location,
        note=body.note,
    )
    verdict = store.verdict(feats)
    return {
        "added": 1,
        "total": total,
        "label": body.label,
        "features": {k: round(float(v), 3) for k, v in feats.items()},
        "verdict": verdict,
    }


@app.post("/api/contributions/csv")
async def add_csv_contributions(
    file: UploadFile = File(...),
    author: str = Form(""),
    location: str = Form(""),
    note: str = Form(""),
):
    name = file.filename or "contribution.csv"
    if not name.lower().endswith(".csv"):
        raise HTTPException(400, "Ожидается файл с расширением .csv")
    content = await file.read()
    if not content or not content.strip():
        raise HTTPException(400, "Файл пустой")
    if len(content) > MAX_CSV_BYTES:
        raise HTTPException(400, "Файл больше 100 МБ")
    df = _read_csv(content)
    if df.empty:
        raise HTTPException(400, "В файле нет строк данных")
    if len(df) > MAX_CONTRIB_CSV_ROWS:
        raise HTTPException(400, f"Максимум {MAX_CONTRIB_CSV_ROWS} строк за одну загрузку в датасет")
    df.columns = [str(c).strip() for c in df.columns]
    lower = {c.lower(): c for c in df.columns}

    truth_col = next((lower[c] for c in LABEL_COLUMNS if c in lower), None)
    if truth_col is None:
        raise HTTPException(400, "Для внесения в обучающий датасет нужен столбец label или condition (LOS/NLOS или 0/1)")

    if all(f in lower for f in FEATURES):
        X = df[[lower[f] for f in FEATURES]].apply(pd.to_numeric, errors="coerce")
        X.columns = FEATURES
    elif "rssi" in lower:
        rssi = pd.to_numeric(df[lower["rssi"]], errors="coerce")
        if rssi.notna().sum() == 0:
            raise HTTPException(400, "Колонка rssi не содержит числовых значений")
        X = rolling_features(rssi.interpolate(limit_direction="both"))
    else:
        raise HTTPException(
            400,
            f"Нужны все 6 колонок признаков ({', '.join(FEATURES)}) либо одна колонка rssi (dBm).",
        )

    truth = df[truth_col].map(_normalize_label)
    valid = X.notna().all(axis=1).values & truth.notna().values
    if valid.sum() == 0:
        raise HTTPException(400, "Нет ни одной валидной строки с корректными признаками и меткой LOS/NLOS")

    clean = X.loc[valid].copy()
    clean["label"] = (truth.values[valid] == "NLOS").astype(int)
    res = store.save_user_samples_bulk(
        clean,
        source="csv",
        author=author[:80],
        location=location[:80],
        note=note[:200],
    )
    res["skipped"] = int(len(df) - valid.sum())
    res["filename"] = name
    return res


@app.delete("/api/contributions/{row_id}")
def delete_contribution(row_id: int):
    try:
        return store.delete_contribution(row_id)
    except KeyError:
        raise HTTPException(404, "Запись не найдена") from None


@app.delete("/api/contributions")
def clear_contributions():
    return store.clear_contributions()
