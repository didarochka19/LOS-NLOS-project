"""Карта покрытия: 2D-план аудитории, препятствия и точки замеров с вердиктом моделей."""
from __future__ import annotations

import math

import numpy as np

from .ml import WINDOW, store, synth_window, window_features

ROOM = {"width": 20.0, "height": 12.0, "name": "Аудитория 305"}
AP = {"x": 2.5, "y": 9.0, "name": "Точка доступа AP-01", "tx_dbm": 20}

OBSTACLES = [
    {"id": "OB-1", "name": "Несущая колонна (бетон)", "x": 7.0, "y": 5.0, "w": 1.0, "h": 1.0, "atten": 14},
    {"id": "OB-2", "name": "Металлический стеллаж", "x": 5.0, "y": 1.2, "w": 3.2, "h": 0.7, "atten": 16},
    {"id": "OB-3", "name": "Шкаф с оборудованием", "x": 10.5, "y": 7.6, "w": 1.2, "h": 3.2, "atten": 12},
    {"id": "OB-4", "name": "Перегородка (гипсокартон)", "x": 14.0, "y": 0.0, "w": 0.3, "h": 6.8, "atten": 8},
    {"id": "OB-5", "name": "Серверная стойка", "x": 16.6, "y": 9.0, "w": 1.4, "h": 1.6, "atten": 18},
]


def _seg_hits_rect(x1, y1, x2, y2, r) -> bool:
    """Пересекает ли отрезок прямоугольник (алгоритм Лианга–Барски)."""
    dx, dy = x2 - x1, y2 - y1
    p = [-dx, dx, -dy, dy]
    q = [x1 - r["x"], r["x"] + r["w"] - x1, y1 - r["y"], r["y"] + r["h"] - y1]
    u1, u2 = 0.0, 1.0
    for pi, qi in zip(p, q):
        if pi == 0:
            if qi < 0:
                return False
        else:
            t = qi / pi
            if pi < 0:
                u1 = max(u1, t)
            else:
                u2 = min(u2, t)
    return u1 <= u2


def _blockers(x1, y1, x2, y2) -> list[dict]:
    return [o for o in OBSTACLES if _seg_hits_rect(x1, y1, x2, y2, o)]


def _inside_any(x, y, pad=0.35) -> bool:
    return any(o["x"] - pad <= x <= o["x"] + o["w"] + pad and
               o["y"] - pad <= y <= o["y"] + o["h"] + pad for o in OBSTACLES)


def _reflection(px, py):
    """Однократное отражение от стены аудитории, не перекрытое препятствиями."""
    W, H = ROOM["width"], ROOM["height"]
    best = None
    mirrors = [("x", 0.0), ("x", W), ("y", 0.0), ("y", H)]
    for axis, c in mirrors:
        if axis == "x":
            mx, my = 2 * c - AP["x"], AP["y"]
            if mx == px:
                continue
            t = (c - mx) / (px - mx)
            rx, ry = c, my + t * (py - my)
            if not 0 <= ry <= H:
                continue
        else:
            mx, my = AP["x"], 2 * c - AP["y"]
            if my == py:
                continue
            t = (c - my) / (py - my)
            rx, ry = mx + t * (px - mx), c
            if not 0 <= rx <= W:
                continue
        if _blockers(AP["x"], AP["y"], rx, ry) or _blockers(rx, ry, px, py):
            continue
        length = math.dist((AP["x"], AP["y"]), (rx, ry)) + math.dist((rx, ry), (px, py))
        if best is None or length < best["length"]:
            best = {"x": round(rx, 2), "y": round(ry, 2), "length": round(length, 2)}
    return best


def build_coverage(seed: int = 7) -> dict:
    rng = np.random.default_rng(seed)
    points = []
    xs = np.linspace(1.4, 18.6, 8)
    ys = np.linspace(1.0, 11.0, 5)
    n = 0
    for y in ys:
        for x in xs:
            px = float(np.clip(x + rng.uniform(-0.5, 0.5), 0.6, ROOM["width"] - 0.6))
            py = float(np.clip(y + rng.uniform(-0.4, 0.4), 0.6, ROOM["height"] - 0.6))
            if _inside_any(px, py) or math.dist((px, py), (AP["x"], AP["y"])) < 1.2:
                continue
            n += 1
            d = math.dist((px, py), (AP["x"], AP["y"]))
            blockers = _blockers(AP["x"], AP["y"], px, py)
            los = not blockers
            atten = sum(o["atten"] for o in blockers)
            # Логарифмическая модель потерь: PL = PL0 + 10·n·lg(d)
            base = -36.0 - 10 * 2.1 * math.log10(max(d, 1.0)) - atten
            base += rng.normal(0, 1.5)
            window = synth_window(rng, 0 if los else 1, base=base)
            feats = window_features(window)
            verdict = store.verdict(feats)
            points.append({
                "id": f"PT-{n:02d}",
                "x": round(px, 2),
                "y": round(py, 2),
                "distance": round(d, 2),
                "truth": "LOS" if los else "NLOS",
                "blockers": [o["name"] for o in blockers],
                "attenuation": atten,
                "features": {k: round(v, 2) for k, v in feats.items()},
                "window": [float(v) for v in window],
                "verdict": verdict,
                "reflection": None if los else _reflection(px, py),
            })
    return {"room": ROOM, "ap": AP, "obstacles": OBSTACLES, "points": points,
            "window": WINDOW, "seed": seed}
