// Точная геометрия реальной аудитории (viewBox="0 0 100 100", 10 м × 10 м),
// проверка пересечений луча TX→RX с колоннами К-01/К-02, конусы радиотени и тепловая карта RSSI.

export const ROOM_PATH = 'M 2 2 L 98 2 L 98 98 L 17 98 Q 5 55 2 2 Z';
export const SCALE = 10; // 10 единиц SVG = 1.0 метр

export const ROOM = {
  width: 10,
  height: 10,
  scale: SCALE,
  viewBox: '0 0 100 100',
  path: ROOM_PATH,
  name: 'Учебная аудитория',
};

export const TX = {
  id: 'TX-01',
  name: 'TX-01 // РОУТЕР (Wi-Fi)',
  x: 55,
  y: 18,
  tx_dbm: 20,
};

export const WHITEBOARD = {
  id: 'WB-01',
  label: 'ИНТЕРАКТИВНАЯ ДОСКА',
  x: 39,
  y: 3.5,
  width: 32,
  height: 2.5,
};

export const TEACHER_DESK = {
  id: 'TD-01',
  label: 'СТОЛ ПРЕПОДАВАТЕЛЯ',
  x: 43,
  y: 12.5,
  width: 24,
  height: 9.5,
  rx: 1,
};

export const DOOR = {
  id: 'Д-01',
  label: 'Д-01 // ВХОД',
  x: 90,
  y: 49.5,
  width: 8,
  height: 4,
};

export const COLUMNS = [
  {
    id: 'К-01',
    code: 'K-01',
    name: 'Колонна К-01 (бетон)',
    x: 28.5,
    y: 53.5,
    width: 8,
    height: 8,
    w: 8,
    h: 8,
    rx: 1.5,
    atten: 16,
  },
  {
    id: 'К-02',
    code: 'K-02',
    name: 'Колонна К-02 (бетон)',
    x: 67,
    y: 53.5,
    width: 8,
    height: 8,
    w: 8,
    h: 8,
    rx: 1.5,
    atten: 16,
  },
];

// 15 реалистичных стартовых точек замеров:
// 9 в зоне прямой видимости (LOS) и 6 строго в конусах радиотени за колоннами К-01 и К-02 (NLOS).
export const INITIAL_POINTS = [
  { id: 'PT-01', x: 30, y: 32, zone: 'Левый сектор (перед К-01)' },
  { id: 'PT-02', x: 55, y: 36, zone: 'Центр (перед доской)' },
  { id: 'PT-03', x: 78, y: 34, zone: 'Правый сектор (перед К-02)' },
  { id: 'PT-04', x: 16, y: 46, zone: 'У левой стены (LOS)' },
  { id: 'PT-05', x: 44, y: 48, zone: 'Центральный проход (передний)' },
  { id: 'PT-06', x: 52, y: 60, zone: 'Центральный проход' },
  { id: 'PT-07', x: 85, y: 52, zone: 'У входа (Д-01)' },
  { id: 'PT-08', x: 50, y: 82, zone: 'Тыловой центр (проход)' },
  { id: 'PT-09', x: 60, y: 74, zone: 'Задний проход (между колоннами)' },
  { id: 'PT-10', x: 24, y: 74, zone: 'За колонной К-01' },
  { id: 'PT-11', x: 17, y: 79, zone: 'Левый тыл (радиотень К-01)' },
  { id: 'PT-12', x: 22, y: 90, zone: 'За колонной К-01 (дальняя тень)' },
  { id: 'PT-13', x: 74, y: 72, zone: 'За колонной К-02' },
  { id: 'PT-14', x: 84, y: 81, zone: 'Правый тыл (радиотень К-02)' },
  { id: 'PT-15', x: 80, y: 91, zone: 'За колонной К-02 (дальняя тень)' },
];

/** Точная координата X левой кривой стены Q 5 55 2 2 (от (17, 98) к (2, 2)) для заданного Y. */
export function leftWallX(y) {
  const yc = Math.max(2, Math.min(98, Number(y)));
  const disc = 86 * 86 + 40 * (98 - yc);
  const t = (-86 + Math.sqrt(disc)) / 20;
  return 9 * t * t - 24 * t + 17;
}

export function isInsideRoom(x, y, margin = 1.2) {
  if (y < 2 + margin || y > 98 - margin || x > 98 - margin) return false;
  return x >= leftWallX(y) + margin;
}

export function isInsideColumn(x, y, pad = 0.6) {
  return COLUMNS.some(
    (c) => x >= c.x - pad && x <= c.x + c.width + pad && y >= c.y - pad && y <= c.y + c.height + pad,
  );
}

export function isValidPointPosition(x, y) {
  return isInsideRoom(x, y, 1.2) && !isInsideColumn(x, y, 0.7) && Math.hypot(x - TX.x, y - TX.y) >= 3.2;
}

/** Пересечение отрезка (x1, y1)→(x2, y2) с прямоугольником r (алгоритм Лианга–Барски). */
export function segRectIntersection(x1, y1, x2, y2, r) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const p = [-dx, dx, -dy, dy];
  const q = [x1 - r.x, r.x + r.width - x1, y1 - r.y, r.y + r.height - y1];
  let u1 = 0;
  let u2 = 1;
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return null;
    } else {
      const t = q[i] / p[i];
      if (p[i] < 0) u1 = Math.max(u1, t);
      else u2 = Math.min(u2, t);
    }
  }
  if (u1 <= u2) {
    return {
      t_enter: u1,
      t_exit: u2,
      x: Number((x1 + u1 * dx).toFixed(2)),
      y: Number((y1 + u1 * dy).toFixed(2)),
    };
  }
  return null;
}

export function getBlockers(x1, y1, x2, y2) {
  const hits = [];
  for (const col of COLUMNS) {
    const hit = segRectIntersection(x1, y1, x2, y2, col);
    if (hit) hits.push({ column: col, hit });
  }
  hits.sort((a, b) => a.hit.t_enter - b.hit.t_enter);
  return hits;
}

/** Полигон конуса радиотени (умбры) за прямоугольной колонной относительно TX-01. */
export function computeShadowCone(col, tx = TX) {
  const cx = col.x + col.width / 2;
  const cy = col.y + col.height / 2;
  const baseAngle = Math.atan2(cy - tx.y, cx - tx.x);
  const corners = [
    { x: col.x, y: col.y },
    { x: col.x + col.width, y: col.y },
    { x: col.x + col.width, y: col.y + col.height },
    { x: col.x, y: col.y + col.height },
  ];

  let minCorner = corners[0];
  let maxCorner = corners[0];
  let minDelta = Infinity;
  let maxDelta = -Infinity;

  for (const pt of corners) {
    let delta = Math.atan2(pt.y - tx.y, pt.x - tx.x) - baseAngle;
    while (delta > Math.PI) delta -= 2 * Math.PI;
    while (delta < -Math.PI) delta += 2 * Math.PI;
    if (delta < minDelta) {
      minDelta = delta;
      minCorner = pt;
    }
    if (delta > maxDelta) {
      maxDelta = delta;
      maxCorner = pt;
    }
  }

  const projectFar = (pt) => {
    const vx = pt.x - tx.x;
    const vy = pt.y - tx.y;
    const len = Math.hypot(vx, vy) || 1;
    const extend = 160;
    return {
      x: Number((pt.x + (vx / len) * extend).toFixed(2)),
      y: Number((pt.y + (vy / len) * extend).toFixed(2)),
    };
  };

  const farMin = projectFar(minCorner);
  const farMax = projectFar(maxCorner);

  // Позиция аккуратной подписи внутри конуса тени
  const midAngle = baseAngle + (minDelta + maxDelta) / 2;
  const labelDist = Math.hypot(cx - tx.x, cy - tx.y) + 17;
  const labelPos = {
    x: Number((tx.x + Math.cos(midAngle) * labelDist).toFixed(1)),
    y: Number((tx.y + Math.sin(midAngle) * labelDist).toFixed(1)),
  };

  return {
    id: col.id,
    polygonPoints: `${minCorner.x},${minCorner.y} ${farMin.x},${farMin.y} ${farMax.x},${farMax.y} ${maxCorner.x},${maxCorner.y}`,
    ray1: { x1: minCorner.x, y1: minCorner.y, x2: farMin.x, y2: farMin.y },
    ray2: { x1: maxCorner.x, y1: maxCorner.y, x2: farMax.x, y2: farMax.y },
    labelPos,
  };
}

/** Отражённый (от стен) или дифрагированный (вокруг угла колонны) путь для NLOS-точки. */
export function findReflection(px, py, blockers = null) {
  const bList = blockers ?? getBlockers(TX.x, TX.y, px, py);
  let bestWall = null;

  const flatMirrors = [
    ['x', 98, 'Правая стена'],
    ['y', 98, 'Нижняя стена'],
    ['y', 2, 'Верхняя стена'],
  ];

  for (const [axis, c, surface] of flatMirrors) {
    let rx;
    let ry;
    if (axis === 'x') {
      const mx = 2 * c - TX.x;
      if (Math.abs(px - mx) < 1e-6) continue;
      const t = (c - mx) / (px - mx);
      rx = c;
      ry = TX.y + t * (py - TX.y);
      if (ry < 2 || ry > 98) continue;
    } else {
      const my = 2 * c - TX.y;
      if (Math.abs(py - my) < 1e-6) continue;
      const t = (c - my) / (py - my);
      rx = TX.x + t * (px - TX.x);
      ry = c;
      if (rx < leftWallX(ry) || rx > 98) continue;
    }
    if (getBlockers(TX.x, TX.y, rx, ry).length || getBlockers(rx, ry, px, py).length) continue;
    const len = Math.hypot(rx - TX.x, ry - TX.y) + Math.hypot(px - rx, py - ry);
    if (!bestWall || len < bestWall.length) {
      bestWall = {
        x: Number(rx.toFixed(2)),
        y: Number(ry.toFixed(2)),
        x_m: Number((rx / SCALE).toFixed(2)),
        y_m: Number((ry / SCALE).toFixed(2)),
        length: Number(len.toFixed(2)),
        length_m: Number((len / SCALE).toFixed(2)),
        kind: 'reflection',
        surface,
      };
    }
  }

  // Отражение от изогнутой левой стены по принципу Ферма
  for (let i = 1; i < 48; i++) {
    const u = i / 48;
    const bx = 9 * u * u - 24 * u + 17;
    const by = -10 * u * u - 86 * u + 98;
    if (getBlockers(TX.x, TX.y, bx, by).length || getBlockers(bx, by, px, py).length) continue;
    const len = Math.hypot(bx - TX.x, by - TX.y) + Math.hypot(px - bx, py - by);
    if (!bestWall || len < bestWall.length) {
      bestWall = {
        x: Number(bx.toFixed(2)),
        y: Number(by.toFixed(2)),
        x_m: Number((bx / SCALE).toFixed(2)),
        y_m: Number((by / SCALE).toFixed(2)),
        length: Number(len.toFixed(2)),
        length_m: Number((len / SCALE).toFixed(2)),
        kind: 'reflection',
        surface: 'Левая стена',
      };
    }
  }

  if (bestWall) return bestWall;

  // Запасной вариант: дифракция вокруг угла блокирующей колонны
  let bestDiff = null;
  const pad = 1.4;
  for (const b of bList) {
    const c = b.column;
    const corners = [
      [c.x - pad, c.y - pad],
      [c.x + c.width + pad, c.y - pad],
      [c.x - pad, c.y + c.height + pad],
      [c.x + c.width + pad, c.y + c.height + pad],
    ];
    for (const [cx, cy] of corners) {
      if (!isInsideRoom(cx, cy, 0.5)) continue;
      if (getBlockers(TX.x, TX.y, cx, cy).length || getBlockers(cx, cy, px, py).length) continue;
      const len = Math.hypot(cx - TX.x, cy - TX.y) + Math.hypot(px - cx, py - cy);
      if (!bestDiff || len < bestDiff.length) {
        bestDiff = {
          x: Number(cx.toFixed(2)),
          y: Number(cy.toFixed(2)),
          x_m: Number((cx / SCALE).toFixed(2)),
          y_m: Number((cy / SCALE).toFixed(2)),
          length: Number(len.toFixed(2)),
          length_m: Number((len / SCALE).toFixed(2)),
          kind: 'diffraction',
          surface: `Дифракция (${c.id})`,
        };
      }
    }
  }
  return bestDiff;
}

export function inferZoneName(x, y, blockerIds = []) {
  if (blockerIds.length >= 2) return 'За колоннами К-01 и К-02';
  if (blockerIds.length === 1) {
    const cid = blockerIds[0];
    return y >= 82 ? `За колонной ${cid} (дальняя тень)` : `За колонной ${cid}`;
  }
  if (x >= 80 && y >= 43 && y <= 60) return 'У входа (Д-01)';
  if (y <= 26 && x >= 38 && x <= 72) return 'У стола преподавателя';
  if (y < 52) {
    if (x < 38) return 'Левый сектор (перед К-01)';
    if (x > 66) return 'Правый сектор (перед К-02)';
    return 'Центр (перед доской)';
  }
  if (x >= 37 && x <= 66) return y <= 72 ? 'Центральный проход' : 'Тыловой центр (проход)';
  return x < 37 ? 'У левой стены (LOS)' : 'У правой стены (LOS)';
}

/** Дискретная цветовая шкала RSSI для тепловой карты (без градиентов и размытий, по DESIGN.md). */
export const HEATMAP_LEGEND = [
  { label: '≥ −52', color: 'rgba(16, 185, 129, 0.30)', swatch: '#10B981', min: -52 },
  { label: '−60', color: 'rgba(16, 185, 129, 0.16)', swatch: 'rgba(16, 185, 129, 0.55)', min: -60 },
  { label: '−68', color: 'rgba(37, 99, 235, 0.18)', swatch: '#2563EB', min: -68 },
  { label: '−75', color: 'rgba(244, 63, 94, 0.20)', swatch: 'rgba(244, 63, 94, 0.65)', min: -75 },
  { label: '< −75', color: 'rgba(244, 63, 94, 0.34)', swatch: '#F43F5E', min: -Infinity },
];

export function rssiToHeatmapColor(rssi) {
  for (const band of HEATMAP_LEGEND) {
    if (rssi >= band.min) return band.color;
  }
  return HEATMAP_LEGEND[HEATMAP_LEGEND.length - 1].color;
}

/** Построить квантованную сетку тепловой карты RSSI (ячейки step×step, без градиентов). */
export function buildHeatmapCells(points = [], step = 2.5) {
  const cells = [];
  for (let y = 2; y < 98; y += step) {
    const cy = y + step / 2;
    for (let x = 2; x < 98; x += step) {
      const cx = x + step / 2;
      if (!isInsideRoom(cx, cy, 0) || isInsideColumn(cx, cy, 0)) continue;
      const blockers = getBlockers(TX.x, TX.y, cx, cy);
      const distM = Math.max(0.6, Math.hypot(cx - TX.x, cy - TX.y) / SCALE);
      const atten = blockers.reduce((acc, b) => acc + b.column.atten, 0);
      const modelRssi = -38 - 23 * Math.log10(Math.max(distM, 1.0)) - atten;

      // Локальная коррекция по ближайшим точкам замера того же класса видимости (IDW)
      let weightSum = 0;
      let deltaSum = 0;
      const cellLos = blockers.length === 0;
      for (const pt of points) {
        if ((pt.truth === 'LOS') !== cellLos) continue;
        const d2 = (cx - pt.x) ** 2 + (cy - pt.y) ** 2;
        if (d2 > 360) continue; // радиус влияния ~1.9 м
        const ptDistM = Math.max(0.6, Math.hypot(pt.x - TX.x, pt.y - TX.y) / SCALE);
        const ptModelRssi = -38 - 23 * Math.log10(Math.max(ptDistM, 1.0)) - (pt.attenuation || 0);
        const w = 1 / (d2 + 18);
        weightSum += w;
        deltaSum += w * ((pt.features?.rssi_mean ?? ptModelRssi) - ptModelRssi);
      }

      const rssi = modelRssi + (weightSum > 0 ? (deltaSum / (weightSum + 0.04)) * 0.75 : 0);
      cells.push({
        key: `${x}_${y}`,
        x,
        y,
        size: step,
        rssi: Number(rssi.toFixed(1)),
        fill: rssiToHeatmapColor(rssi),
      });
    }
  }
  return cells;
}
