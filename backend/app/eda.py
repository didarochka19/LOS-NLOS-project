"""Разведочный анализ данных (EDA) текущего датасета средствами pandas."""
from __future__ import annotations

import numpy as np
import pandas as pd
from sklearn.metrics import roc_auc_score

from .ml import AUX_FEATURES, FEATURE_META, FEATURES, NOISE_FLOOR_DBM, store


def _num(v, digits: int = 4):
    if v is None:
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    if not np.isfinite(f):
        return None
    return round(f, digits)


def load_eda_frame(include_user: bool = True) -> pd.DataFrame:
    base = store.load_dataset().copy()
    base["source"] = base.get("source", "synthetic")
    frames = [base]
    if include_user:
        user = store.load_user_samples()
        if len(user):
            user = user.copy()
            # Для реальных замеров из «Живого эфира» SNR оцениваем по типовому уровню шума,
            # а канальная скорость MCS и разброс задержек не измерялись — остаются пропусками (NaN).
            user["snr_db"] = (pd.to_numeric(user["rssi_mean"], errors="coerce") - NOISE_FLOOR_DBM).round(2)
            for c in ("link_speed_mbps", "delay_spread_ns"):
                if c not in user.columns:
                    user[c] = np.nan
            frames.append(user)
    df = pd.concat(frames, ignore_index=True)
    for c in FEATURES + AUX_FEATURES:
        if c in df.columns:
            df[c] = pd.to_numeric(df[c], errors="coerce")
    df["label"] = pd.to_numeric(df["label"], errors="coerce")
    return df


def build_eda(include_user: bool = True, bins: int = 30, scatter_n: int = 1500) -> dict:
    df = load_eda_frame(include_user)
    cols = [c for c in FEATURES + AUX_FEATURES if c in df.columns]
    lab = df["label"]
    is_los = lab == 0
    is_nlos = lab == 1

    # --- Сводка -------------------------------------------------------------
    missing_by_col = {c: int(df[c].isna().sum()) for c in cols + ["label"]}
    n_los, n_nlos = int(is_los.sum()), int(is_nlos.sum())
    n_lab = max(1, n_los + n_nlos)
    summary = {
        "n_rows": int(len(df)),
        "n_features": len(cols),
        "n_model_features": len([c for c in cols if c in FEATURES]),
        "n_aux_features": len([c for c in cols if c in AUX_FEATURES]),
        "n_missing": int(sum(missing_by_col.values())),
        "n_rows_with_missing": int(df[cols + ["label"]].isna().any(axis=1).sum()),
        "missing_by_col": missing_by_col,
        "n_duplicates": int(df.duplicated(subset=FEATURES).sum()),
        "n_synthetic": int((df["source"] == "synthetic").sum()) if "source" in df.columns else int(len(df)),
        "n_user": int((df["source"] != "synthetic").sum()) if "source" in df.columns else 0,
        "class_balance": {
            "LOS": n_los, "NLOS": n_nlos,
            "los_pct": round(100 * n_los / n_lab, 2), "nlos_pct": round(100 * n_nlos / n_lab, 2),
            "ratio": round(n_los / n_nlos, 3) if n_nlos else None,
        },
    }

    # --- Описательная статистика ---------------------------------------------
    desc = df[cols].describe(percentiles=[0.25, 0.5, 0.75]).T
    describe = []
    for c in cols:
        row = desc.loc[c]
        x = df[c]
        mask = x.notna() & lab.isin([0, 1])
        sep = None
        direction = None
        if mask.sum() > 10 and lab[mask].nunique() == 2:
            auc = float(roc_auc_score(lab[mask].astype(int), x[mask]))
            sep = max(auc, 1 - auc)
            direction = "NLOS↑" if auc >= 0.5 else "NLOS↓"
        describe.append({
            "feature": c,
            **FEATURE_META.get(c, {"label": c, "unit": "", "group": "other"}),
            "count": int(row["count"]),
            "missing": missing_by_col[c],
            "mean": _num(row["mean"]), "std": _num(row["std"]), "min": _num(row["min"]),
            "q25": _num(row["25%"]), "median": _num(row["50%"]), "q75": _num(row["75%"]),
            "max": _num(row["max"]),
            "mean_los": _num(x[is_los].mean()), "mean_nlos": _num(x[is_nlos].mean()),
            "separability_auc": _num(sep), "direction": direction,
        })

    # --- Гистограммы по классам ----------------------------------------------
    histograms = {}
    for c in cols:
        x = df[c]
        vals = x.dropna().values
        if len(vals) == 0:
            histograms[c] = []
            continue
        lo, hi = float(np.min(vals)), float(np.max(vals))
        if lo == hi:
            lo, hi = lo - 0.5, hi + 0.5
        edges = np.histogram_bin_edges(vals, bins=bins, range=(lo, hi))
        h_los, _ = np.histogram(x[is_los].dropna().values, bins=edges)
        h_nlos, _ = np.histogram(x[is_nlos].dropna().values, bins=edges)
        tot_los, tot_nlos = max(1, h_los.sum()), max(1, h_nlos.sum())
        histograms[c] = [
            {"x0": _num(edges[i], 3), "x1": _num(edges[i + 1], 3), "mid": _num((edges[i] + edges[i + 1]) / 2, 3),
             "los": int(h_los[i]), "nlos": int(h_nlos[i]),
             "los_share": _num(h_los[i] / tot_los, 5), "nlos_share": _num(h_nlos[i] / tot_nlos, 5)}
            for i in range(len(edges) - 1)
        ]

    # --- Корреляции Пирсона ----------------------------------------------------
    corr_cols = cols + ["label"]
    corr = df[corr_cols].corr(method="pearson")
    correlation = {
        "columns": corr_cols,
        "matrix": [[_num(corr.loc[a, b], 4) for b in corr_cols] for a in corr_cols],
    }

    # --- Облако точек (стратифицированная подвыборка) ---------------------------
    labeled = df[lab.isin([0, 1])]
    n = min(int(scatter_n), len(labeled))
    if n < len(labeled):
        parts = []
        for cls in (0, 1):
            g = labeled[labeled["label"] == cls]
            k = min(len(g), max(1, int(round(n * len(g) / len(labeled)))))
            parts.append(g.sample(n=k, random_state=0))
        sample = pd.concat(parts).sample(frac=1.0, random_state=0)
    else:
        sample = labeled
    points = []
    for _, r in sample.iterrows():
        p = {c: _num(r[c], 3) for c in cols}
        p["label"] = int(r["label"])
        points.append(p)

    return {
        "summary": summary,
        "features": [{"feature": c, **FEATURE_META.get(c, {"label": c, "unit": "", "group": "other"})} for c in cols],
        "describe": describe,
        "histograms": histograms,
        "bins": bins,
        "correlation": correlation,
        "scatter": points,
        "scatter_total": int(len(labeled)),
        "include_user": include_user,
        "notes": {
            "model_features": FEATURES,
            "aux_features": [c for c in AUX_FEATURES if c in cols],
        },
    }
