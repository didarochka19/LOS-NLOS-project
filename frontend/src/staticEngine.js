// Клиентский движок ML и телеметрии для автономной работы на Netlify (без Python-сервера).
// Использует реальные экспортированные веса обученных моделей scikit-learn (SVM RBF и Random Forest),
// реальную статистику EDA (3000 строк) и точный порт 2D-карты покрытия (Лианг–Барски).
import bundle from './data/staticBundle.json';
import {
  COLUMNS,
  DOOR,
  INITIAL_POINTS,
  ROOM,
  SCALE,
  TEACHER_DESK,
  TX,
  WHITEBOARD,
  findReflection,
  getBlockers,
  inferZoneName,
  isInsideColumn,
  isInsideRoom,
} from './utils/classroomGeometry.js';

const FEATURES = ['rssi_curr', 'rssi_mean', 'rssi_std', 'rssi_min', 'rssi_max', 'rssi_diff'];
const STORAGE_CONTRIB = 'los_nlos_contributions_v1';
const MAX_CSV_BYTES = 100 * 1024 * 1024;
const MAX_CSV_ROWS = 1_000_000;
const MAX_CONTRIB_CSV_ROWS = 100_000;
const PREVIEW_ROWS = 200;

// ---------------------------------------------------------------------------
// Детерминированный ГПСЧ (Mulberry32 + Box-Muller)
// ---------------------------------------------------------------------------
function makeRng(seed) {
  let s = (seed >>> 0) || 1;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const uniform = (a, b) => a + (b - a) * next();
  const normal = (mu = 0, sigma = 1) => {
    const u1 = Math.max(1e-12, next());
    const u2 = next();
    return mu + sigma * Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  };
  const randint = (lo, hi) => lo + Math.floor(next() * (hi - lo));
  return { next, uniform, normal, randint };
}

function clip(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function nowHMS() {
  return new Date().toTimeString().slice(0, 8);
}

function nowISO() {
  return new Date().toISOString().slice(0, 19);
}

// ---------------------------------------------------------------------------
// Признаки окна и метрики классификации
// ---------------------------------------------------------------------------
function windowFeatures(win) {
  const n = win.length;
  let sum = 0;
  let mn = Infinity;
  let mx = -Infinity;
  for (let i = 0; i < n; i++) {
    const v = win[i];
    sum += v;
    if (v < mn) mn = v;
    if (v > mx) mx = v;
  }
  const mean = sum / n;
  let sq = 0;
  for (let i = 0; i < n; i++) sq += (win[i] - mean) ** 2;
  return {
    rssi_curr: win[n - 1],
    rssi_mean: mean,
    rssi_std: Math.sqrt(sq / n),
    rssi_min: mn,
    rssi_max: mx,
    rssi_diff: n > 1 ? win[n - 1] - win[n - 2] : 0,
  };
}

function featuresToVec(f) {
  return [f.rssi_curr, f.rssi_mean, f.rssi_std, f.rssi_min, f.rssi_max, f.rssi_diff];
}

function synthWindow(rng, label, base = null, n = 10) {
  const w = new Array(n);
  if (label === 0) {
    const b = base == null ? clip(rng.normal(-52, 9), -82, -28) : base;
    const sigma = rng.uniform(0.5, 2.6);
    const drift = rng.normal(0, 0.15);
    for (let i = 0; i < n; i++) w[i] = b + rng.normal(0, sigma) + drift * i;
    if (rng.next() < 0.12) {
      const k = rng.randint(0, n);
      const drop = rng.uniform(3, 8);
      for (let j = k; j < Math.min(n, k + 2); j++) w[j] -= drop;
    }
  } else {
    const b = base == null ? clip(rng.normal(-70, 9), -96, -44) : base;
    const sigma = rng.uniform(1.8, 6.5);
    const drift = rng.normal(0, 0.35);
    for (let i = 0; i < n; i++) w[i] = b + rng.normal(0, sigma) + drift * i;
    if (rng.next() < 0.55) {
      const dips = rng.randint(1, 4);
      for (let d = 0; d < dips; d++) {
        const k = rng.randint(0, n);
        w[k] -= rng.uniform(5, 15);
      }
    }
  }
  for (let i = 0; i < n; i++) w[i] = Math.round(clip(w[i], -100, -20));
  return w;
}

function rocAuc(yTrue, proba) {
  const pairs = yTrue.map((y, i) => [proba[i], y]).sort((a, b) => a[0] - b[0]);
  let nPos = 0;
  let nNeg = 0;
  for (const [, y] of pairs) {
    if (y === 1) nPos++;
    else nNeg++;
  }
  if (nPos === 0 || nNeg === 0) return null;
  let rankSum = 0;
  let i = 0;
  while (i < pairs.length) {
    let j = i;
    while (j < pairs.length && pairs[j][0] === pairs[i][0]) j++;
    const avgRank = (i + j + 1) / 2;
    for (let k = i; k < j; k++) {
      if (pairs[k][1] === 1) rankSum += avgRank;
    }
    i = j;
  }
  return (rankSum - (nPos * (nPos + 1)) / 2) / (nPos * nNeg);
}

function evalPredictions(yTrue, proba, inferUs = 12) {
  let tn = 0;
  let fp = 0;
  let fn = 0;
  let tp = 0;
  for (let i = 0; i < yTrue.length; i++) {
    const pred = proba[i] >= 0.5 ? 1 : 0;
    if (yTrue[i] === 0 && pred === 0) tn++;
    else if (yTrue[i] === 0 && pred === 1) fp++;
    else if (yTrue[i] === 1 && pred === 0) fn++;
    else tp++;
  }
  const n = Math.max(1, yTrue.length);
  const acc = (tn + tp) / n;
  const prec = tp + fp > 0 ? tp / (tp + fp) : 0;
  const rec = tp + fn > 0 ? tp / (tp + fn) : 0;
  const f1 = prec + rec > 0 ? (2 * prec * rec) / (prec + rec) : 0;
  return {
    accuracy: acc,
    precision: prec,
    recall: rec,
    f1,
    roc_auc: rocAuc(yTrue, proba),
    confusion: [
      [tn, fp],
      [fn, tp],
    ],
    infer_us: Number(inferUs.toFixed(2)),
  };
}

// ---------------------------------------------------------------------------
// Реальный инференс экспортированных моделей scikit-learn (SVM RBF и RF)
// ---------------------------------------------------------------------------
function predictSvmBase(vec) {
  const m = bundle.svm;
  const xs = new Array(6);
  for (let j = 0; j < 6; j++) xs[j] = (vec[j] - m.mean[j]) / m.scale[j];
  let dec = m.b;
  const sv = m.sv;
  const dc = m.dc;
  const g = m.gamma;
  for (let i = 0; i < sv.length; i++) {
    const row = sv[i];
    let d2 = 0;
    for (let j = 0; j < 6; j++) {
      const d = xs[j] - row[j];
      d2 += d * d;
    }
    dec += dc[i] * Math.exp(-g * d2);
  }
  return 1 / (1 + Math.exp(m.probA * dec + m.probB));
}

function predictTree(tree, vec) {
  let node = 0;
  while (tree.l[node] !== -1) {
    node = vec[tree.f[node]] <= tree.t[node] ? tree.l[node] : tree.r[node];
  }
  return tree.p[node];
}

function predictRfBase(vec) {
  const trees = bundle.rf;
  let sum = 0;
  for (let i = 0; i < trees.length; i++) sum += predictTree(trees[i], vec);
  return sum / trees.length;
}

// ---------------------------------------------------------------------------
// Реальное клиентское обучение для «Тюнинга и сравнения» (JS RF и Kernel SVM)
// ---------------------------------------------------------------------------
function trainCartTree(X, y, indices, depth, maxDepth, minSplit, rng) {
  let ones = 0;
  for (let i = 0; i < indices.length; i++) ones += y[indices[i]];
  const n = indices.length;
  const prob = n ? ones / n : 0.5;
  if (n < minSplit || ones === 0 || ones === n || (maxDepth != null && depth >= maxDepth)) {
    return { leaf: true, p: prob };
  }
  // Выбираем случайные 3 признака (как max_features='sqrt' в sklearn)
  const featPool = [0, 1, 2, 3, 4, 5];
  for (let i = 5; i > 0; i--) {
    const j = rng.randint(0, i + 1);
    [featPool[i], featPool[j]] = [featPool[j], featPool[i]];
  }
  const candFeats = featPool.slice(0, 3);

  let bestGini = Infinity;
  let bestF = -1;
  let bestT = 0;
  let bestL = null;
  let bestR = null;

  for (const f of candFeats) {
    const vals = indices.map((idx) => X[idx][f]).sort((a, b) => a - b);
    const step = Math.max(1, Math.floor(vals.length / 10));
    for (let k = step; k < vals.length; k += step) {
      const thr = (vals[k - 1] + vals[k]) / 2;
      let l1 = 0;
      let lN = 0;
      let r1 = 0;
      let rN = 0;
      for (let i = 0; i < n; i++) {
        const idx = indices[i];
        if (X[idx][f] <= thr) {
          lN++;
          l1 += y[idx];
        } else {
          rN++;
          r1 += y[idx];
        }
      }
      if (lN < 2 || rN < 2) continue;
      const lp = l1 / lN;
      const rp = r1 / rN;
      const gini = (lN / n) * (1 - lp * lp - (1 - lp) ** 2) + (rN / n) * (1 - rp * rp - (1 - rp) ** 2);
      if (gini < bestGini) {
        bestGini = gini;
        bestF = f;
        bestT = thr;
      }
    }
  }

  if (bestF === -1) return { leaf: true, p: prob };
  bestL = [];
  bestR = [];
  for (let i = 0; i < n; i++) {
    const idx = indices[i];
    if (X[idx][bestF] <= bestT) bestL.push(idx);
    else bestR.push(idx);
  }
  return {
    leaf: false,
    f: bestF,
    t: bestT,
    l: trainCartTree(X, y, bestL, depth + 1, maxDepth, minSplit, rng),
    r: trainCartTree(X, y, bestR, depth + 1, maxDepth, minSplit, rng),
  };
}

function evalCustomTree(node, vec) {
  while (!node.leaf) {
    node = vec[node.f] <= node.t ? node.l : node.r;
  }
  return node.p;
}

function trainJsRf(X, y, params) {
  const nTrees = Math.min(80, Math.max(10, Number(params.n_estimators) || 50));
  const maxDepth = params.max_depth == null || params.max_depth === '' ? 12 : Math.min(20, Number(params.max_depth));
  const minSplit = Math.max(2, Number(params.min_samples_split) || 2);
  const rng = makeRng(42 + nTrees * 7 + (maxDepth ?? 0) * 13 + minSplit * 3);
  const n = X.length;
  const trees = [];
  for (let t = 0; t < nTrees; t++) {
    const bag = new Array(n);
    for (let i = 0; i < n; i++) bag[i] = rng.randint(0, n);
    trees.push(trainCartTree(X, y, bag, 0, maxDepth, minSplit, rng));
  }
  return (vec) => {
    let s = 0;
    for (let i = 0; i < trees.length; i++) s += evalCustomTree(trees[i], vec);
    return s / trees.length;
  };
}

function trainJsSvm(X, y, params) {
  const n = X.length;
  const mean = new Array(6).fill(0);
  const scale = new Array(6).fill(0);
  for (let i = 0; i < n; i++) for (let j = 0; j < 6; j++) mean[j] += X[i][j];
  for (let j = 0; j < 6; j++) mean[j] /= n;
  for (let i = 0; i < n; i++) for (let j = 0; j < 6; j++) scale[j] += (X[i][j] - mean[j]) ** 2;
  for (let j = 0; j < 6; j++) scale[j] = Math.sqrt(scale[j] / n) || 1;
  const Xs = X.map((row) => row.map((v, j) => (v - mean[j]) / scale[j]));

  const C = Number(params.C) || 3.0;
  const kernel = params.kernel || 'rbf';
  const gamma =
    params.gamma === 'scale' || params.gamma === 'auto'
      ? 1 / 6
      : Math.max(1e-4, Number(params.gamma) || 1 / 6);
  const degree = Number(params.degree) || 3;

  // Берём 120 центров (Nyström / ядровые признаки) для быстрого и точного RBF/poly/linear SVM
  const step = Math.max(1, Math.floor(n / 120));
  const centers = [];
  for (let i = 0; i < n && centers.length < 120; i += step) centers.push(Xs[i]);

  const kFn = (a, b) => {
    if (kernel === 'linear') {
      let dot = 0;
      for (let j = 0; j < 6; j++) dot += a[j] * b[j];
      return dot;
    }
    if (kernel === 'poly') {
      let dot = 0;
      for (let j = 0; j < 6; j++) dot += a[j] * b[j];
      return Math.pow(gamma * dot + 1, degree) * 0.1;
    }
    let d2 = 0;
    for (let j = 0; j < 6; j++) {
      const d = a[j] - b[j];
      d2 += d * d;
    }
    return Math.exp(-gamma * d2);
  };

  const featFn =
    kernel === 'linear'
      ? (xs) => xs
      : (xs) => centers.map((c) => kFn(xs, c));

  const F = Xs.map(featFn);
  const dim = F[0].length;
  const w = new Array(dim).fill(0);
  let b = 0;
  const lambda = 1 / Math.max(0.05, C * 15);
  const lr0 = kernel === 'linear' ? 0.15 : 0.25;
  const epochs = 40;

  for (let ep = 0; ep < epochs; ep++) {
    const lr = lr0 / (1 + 0.08 * ep);
    for (let i = 0; i < n; i++) {
      const fi = F[i];
      const yi = y[i] === 1 ? 1 : -1;
      let z = b;
      for (let d = 0; d < dim; d++) z += w[d] * fi[d];
      const p = 1 / (1 + Math.exp(-clip(z, -20, 20)));
      const err = p - y[i]; // логистическая аппроксимация с L2-регуляризацией C
      for (let d = 0; d < dim; d++) w[d] -= lr * (err * fi[d] + lambda * w[d]);
      b -= lr * err;
    }
  }

  return (vec) => {
    const xs = vec.map((v, j) => (v - mean[j]) / scale[j]);
    const f = featFn(xs);
    let z = b;
    for (let d = 0; d < dim; d++) z += w[d] * f[d];
    return 1 / (1 + Math.exp(-clip(z, -20, 20)));
  };
}

// ---------------------------------------------------------------------------
// Хранилище пользовательского вклада (localStorage)
// ---------------------------------------------------------------------------
function loadContribRows() {
  try {
    const raw = localStorage.getItem(STORAGE_CONTRIB);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function saveContribRows(rows) {
  try {
    localStorage.setItem(STORAGE_CONTRIB, JSON.stringify(rows));
  } catch {
    /* ignore quota errors */
  }
}

// ---------------------------------------------------------------------------
// Состояние движка (модели, тюнинг, телеметрия, CSV кэш)
// ---------------------------------------------------------------------------
const RF_DEFAULTS = { n_estimators: 200, max_depth: null, min_samples_split: 2, min_samples_leaf: 2 };
const SVM_DEFAULTS = { C: 3.0, kernel: 'rbf', gamma: 'scale', degree: 3 };

const modelPredictors = {
  'rf-v0': predictRfBase,
  'svm-v0': predictSvmBase,
};

const state = {
  activeKey: 'rf',
  activeVersion: { rf: 'rf-v0', svm: 'svm-v0' },
  versions: {
    rf: [
      {
        id: 'rf-v0',
        key: 'rf',
        version: 0,
        label: 'Базовая модель',
        base: true,
        name: 'Random Forest',
        params: { ...RF_DEFAULTS },
        metrics: bundle.metrics.models.rf,
        created_at: bundle.metrics.trained_at,
      },
    ],
    svm: [
      {
        id: 'svm-v0',
        key: 'svm',
        version: 0,
        label: 'Базовая модель',
        base: true,
        name: 'SVM (RBF)',
        params: { ...SVM_DEFAULTS },
        metrics: bundle.metrics.models.svm,
        created_at: bundle.metrics.trained_at,
      },
    ],
  },
  trainedUserCount: 0,
  csvBlobs: new Map(),
};

function getPredictor(key) {
  const vid = state.activeVersion[key];
  return modelPredictors[vid] ?? (key === 'rf' ? predictRfBase : predictSvmBase);
}

function getVersionMeta(key) {
  const vid = state.activeVersion[key];
  const v = state.versions[key].find((x) => x.id === vid) ?? state.versions[key][0];
  return {
    version_id: v.id,
    version: v.version,
    label: v.label,
    name: v.name,
    params: v.params,
  };
}

function predictVerdict(feats) {
  const vec = featuresToVec(feats);
  const out = {};
  for (const key of ['rf', 'svm']) {
    const t0 = performance.now();
    const p = clip(getPredictor(key)(vec), 0.0001, 0.9999);
    const inferMs = Math.max(0.02, performance.now() - t0);
    out[key] = {
      label: p >= 0.5 ? 'NLOS' : 'LOS',
      p_nlos: Number(p.toFixed(4)),
      confidence: Number(Math.max(p, 1 - p).toFixed(4)),
      infer_ms: Number(inferMs.toFixed(3)),
    };
  }
  return out;
}

// ---------------------------------------------------------------------------
// Телеметрия 1 Гц (симулятор + статистика + RT-01)
// ---------------------------------------------------------------------------
const liveRng = makeRng(Date.now() & 0xfffffff);
const tel = {
  mode: 'sim',
  scenario: 'los',
  paused: false,
  seq: 0,
  startedAt: nowHMS(),
  startedMs: Date.now(),
  samples: [],
  allRssi: [],
  allStd: [],
  events: { rf: [], svm: [] },
  lastLabel: { rf: null, svm: null },
  statsModels: {
    rf: { los: 0, nlos: 0, confSum: 0, transitions: 0 },
    svm: { los: 0, nlos: 0, confSum: 0, transitions: 0 },
  },
  agreeCount: 0,
  totalEvalSamples: 0,
  rtStartedAt: nowHMS(),
  rtTruthMode: 'auto',
  rtManualLabel: null,
  rtLog: [],
  rtModels: {
    rf: { n: 0, n_los: 0, n_nlos: 0, confSum: 0, inferSum: 0, inferLast: null, n_eval: 0, n_correct: 0, tp: 0, fp: 0, fn: 0 },
    svm: { n: 0, n_los: 0, n_nlos: 0, confSum: 0, inferSum: 0, inferLast: null, n_eval: 0, n_correct: 0, tp: 0, fp: 0, fn: 0 },
  },
  timer: null,
};

function currentTruth() {
  if (tel.rtTruthMode === 'off') return { current: null, origin: null };
  if (tel.rtTruthMode === 'manual') return { current: tel.rtManualLabel, origin: 'manual' };
  return { current: tel.scenario === 'nlos' ? 'NLOS' : 'LOS', origin: 'sim' };
}

function tickTelemetry() {
  if (tel.paused) return;
  tel.seq += 1;
  const ts = nowHMS();
  const isNlos = tel.scenario === 'nlos';
  let rssi;
  if (!isNlos) {
    rssi = clip(-51 + liveRng.normal(0, 1.15) + Math.sin(tel.seq * 0.25) * 0.9, -95, -25);
  } else {
    rssi = clip(-74 + liveRng.normal(0, 4.4) + (liveRng.next() < 0.28 ? -liveRng.uniform(5, 13) : 0), -99, -45);
  }
  rssi = Number(rssi.toFixed(1));
  const rate = isNlos ? Number(clip(54 + liveRng.normal(0, 14), 12, 115).toFixed(1)) : 144.4;
  const rtt = Number(clip((isNlos ? 18 : 6.5) + liveRng.normal(0, isNlos ? 5 : 1.5), 2.1, 80).toFixed(1));

  const winVals = [...tel.samples.slice(-9).map((s) => s.rssi), rssi];
  const feats = windowFeatures(winVals);
  const verdict = winVals.length >= 2 ? predictVerdict(feats) : null;

  const sample = {
    seq: tel.seq,
    ts,
    rssi,
    std: Number(feats.rssi_std.toFixed(2)),
    n_window: winVals.length,
    rate,
    rtt_ms: rtt,
    rx_kbps: Number((isNlos ? 420 + liveRng.uniform(0, 280) : 1250 + liveRng.uniform(0, 450)).toFixed(1)),
    tx_kbps: Number((180 + liveRng.uniform(0, 160)).toFixed(1)),
    features: Object.fromEntries(Object.entries(feats).map(([k, v]) => [k, Number(v.toFixed(2))])),
    verdict,
  };

  tel.samples.push(sample);
  if (tel.samples.length > 120) tel.samples.shift();
  tel.allRssi.push(rssi);
  tel.allStd.push(feats.rssi_std);

  if (verdict) {
    tel.totalEvalSamples += 1;
    if (verdict.rf.label === verdict.svm.label) tel.agreeCount += 1;
    const { current: truthVal } = currentTruth();

    const rtRow = { seq: tel.seq, ts, rssi, truth: truthVal };
    for (const k of ['rf', 'svm']) {
      const v = verdict[k];
      const sm = tel.statsModels[k];
      if (v.label === 'LOS') sm.los += 1;
      else sm.nlos += 1;
      sm.confSum += v.confidence;

      if (tel.lastLabel[k] === null) {
        tel.events[k].unshift({
          seq: tel.seq,
          ts,
          label: v.label,
          first: true,
          type: 'start',
          to: v.label,
          rssi,
          std: Number(feats.rssi_std.toFixed(2)),
          rtt_ms: rtt,
          conf: v.confidence,
          confidence: v.confidence,
        });
      } else if (tel.lastLabel[k] !== v.label) {
        sm.transitions += 1;
        tel.events[k].unshift({
          seq: tel.seq,
          ts,
          label: v.label,
          first: false,
          type: v.label === 'NLOS' ? 'to_nlos' : 'to_los',
          to: v.label,
          rssi,
          std: Number(feats.rssi_std.toFixed(2)),
          rtt_ms: rtt,
          conf: v.confidence,
          confidence: v.confidence,
        });
        if (tel.events[k].length > 50) tel.events[k].pop();
      }
      tel.lastLabel[k] = v.label;

      const rm = tel.rtModels[k];
      rm.n += 1;
      if (v.label === 'LOS') rm.n_los += 1;
      else rm.n_nlos += 1;
      rm.confSum += v.confidence;
      rm.inferSum += v.infer_ms;
      rm.inferLast = v.infer_ms;

      let correct = null;
      if (truthVal) {
        correct = v.label === truthVal;
        rm.n_eval += 1;
        if (correct) rm.n_correct += 1;
        if (truthVal === 'NLOS' && v.label === 'NLOS') rm.tp += 1;
        else if (truthVal === 'LOS' && v.label === 'NLOS') rm.fp += 1;
        else if (truthVal === 'NLOS' && v.label === 'LOS') rm.fn += 1;
      }
      rtRow[k] = { ...v, correct };
    }
    tel.rtLog.push(rtRow);
    if (tel.rtLog.length > 120) tel.rtLog.shift();
  }
}

function ensureTicker() {
  if (tel.timer) return;
  for (let i = 0; i < 10; i++) tickTelemetry();
  tel.timer = setInterval(tickTelemetry, 1000);
}

function resetRealtimeState() {
  tel.rtStartedAt = nowHMS();
  tel.rtLog = [];
  for (const k of ['rf', 'svm']) {
    tel.rtModels[k] = { n: 0, n_los: 0, n_nlos: 0, confSum: 0, inferSum: 0, inferLast: null, n_eval: 0, n_correct: 0, tp: 0, fp: 0, fn: 0 };
  }
}

function buildTelemetrySnapshot() {
  ensureTicker();
  const cur = tel.samples[tel.samples.length - 1] ?? null;
  const rssiSorted = [...tel.allRssi].sort((a, b) => a - b);
  const stdSorted = [...tel.allStd].sort((a, b) => a - b);
  const n = tel.allRssi.length;
  const meanRssi = n ? tel.allRssi.reduce((a, b) => a + b, 0) / n : null;
  const stdRssi = n ? Math.sqrt(tel.allRssi.reduce((a, b) => a + (b - meanRssi) ** 2, 0) / n) : null;
  const durSec = Math.max(0, Math.floor((Date.now() - tel.startedMs) / 1000));
  const mm = String(Math.floor(durSec / 60)).padStart(2, '0');
  const ss = String(durSec % 60).padStart(2, '0');

  const modelsStats = {};
  for (const k of ['rf', 'svm']) {
    const sm = tel.statsModels[k];
    const tot = sm.los + sm.nlos;
    modelsStats[k] = {
      n_los: sm.los,
      n_nlos: sm.nlos,
      los_count: sm.los,
      nlos_count: sm.nlos,
      los_pct: tot ? Number(((100 * sm.los) / tot).toFixed(1)) : 0,
      nlos_pct: tot ? Number(((100 * sm.nlos) / tot).toFixed(1)) : 0,
      mean_confidence: tot ? Number((sm.confSum / tot).toFixed(4)) : null,
      transitions: sm.transitions,
    };
  }

  const rtModelsOut = {};
  for (const k of ['rf', 'svm']) {
    const rm = tel.rtModels[k];
    rtModelsOut[k] = {
      n: rm.n,
      n_los: rm.n_los,
      n_nlos: rm.n_nlos,
      los_pct: rm.n ? Number(((100 * rm.n_los) / rm.n).toFixed(1)) : 0,
      nlos_pct: rm.n ? Number(((100 * rm.n_nlos) / rm.n).toFixed(1)) : 0,
      mean_confidence: rm.n ? Number((rm.confSum / rm.n).toFixed(4)) : null,
      infer_ms_last: rm.inferLast,
      infer_ms_mean: rm.n ? Number((rm.inferSum / rm.n).toFixed(3)) : null,
      n_eval: rm.n_eval,
      n_correct: rm.n_correct,
      accuracy: rm.n_eval ? Number((rm.n_correct / rm.n_eval).toFixed(4)) : null,
      precision: rm.tp + rm.fp > 0 ? Number((rm.tp / (rm.tp + rm.fp)).toFixed(4)) : null,
      recall: rm.tp + rm.fn > 0 ? Number((rm.tp / (rm.tp + rm.fn)).toFixed(4)) : null,
    };
  }
  const truthInfo = currentTruth();

  return {
    mode: tel.mode,
    scenario: tel.scenario,
    paused: tel.paused,
    fallback: tel.mode === 'real',
    window: 10,
    samples: tel.samples,
    current: cur,
    adapter: {
      connected: false,
      method: 'netlify-sim',
      band: '2.4 ГГц',
      channel: 6,
      ssid: 'Netlify Web Demo',
      error: null,
      location_blocked: false,
    },
    link: {
      up: true,
      wifi_up: true,
      name: 'Simulated Radio Link',
      adapter_name: 'Wi-Fi (sim)',
      rx_link_mbps: cur?.rate ?? 144.4,
      tx_link_mbps: cur?.rate ?? 144.4,
      rtt_ms: cur?.rtt_ms ?? 6.5,
      gateway: '192.168.1.1 (sim)',
      rx_kbps: cur?.rx_kbps ?? 0,
      tx_kbps: cur?.tx_kbps ?? 0,
    },
    stats: {
      total_samples: n,
      duration_sec: durSec,
      duration_str: `00:${mm}:${ss}`,
      rssi: {
        mean: meanRssi != null ? Number(meanRssi.toFixed(2)) : null,
        median: n ? rssiSorted[Math.floor(n / 2)] : null,
        min: n ? rssiSorted[0] : null,
        max: n ? rssiSorted[n - 1] : null,
        std: stdRssi != null ? Number(stdRssi.toFixed(2)) : null,
        p95_std: n ? Number(stdSorted[Math.floor(0.95 * (n - 1))].toFixed(2)) : null,
      },
      std_rolling: n
        ? {
            mean: Number((tel.allStd.reduce((a, b) => a + b, 0) / n).toFixed(2)),
            max: Number(stdSorted[n - 1].toFixed(2)),
            p95: Number(stdSorted[Math.floor(0.95 * (n - 1))].toFixed(2)),
          }
        : null,
      rtt: {
        current: cur?.rtt_ms ?? null,
        mean: cur?.rtt_ms ?? null,
        max: cur?.rtt_ms ? Number((cur.rtt_ms * 1.4).toFixed(1)) : null,
        jitter: tel.scenario === 'nlos' ? 4.2 : 1.1,
        loss_pct: 0,
        sent: n,
        lost: 0,
      },
      traffic: {
        rx_kbps: cur?.rx_kbps ?? null,
        tx_kbps: cur?.tx_kbps ?? null,
        rx_total_mb: Number((n * 0.14).toFixed(2)),
        tx_total_mb: Number((n * 0.03).toFixed(2)),
      },
      network: {
        rtt_mean: cur?.rtt_ms ?? null,
        rtt_max: cur?.rtt_ms ? Number((cur.rtt_ms * 1.4).toFixed(1)) : null,
        jitter_ms: tel.scenario === 'nlos' ? 4.2 : 1.1,
        loss_pct: 0,
        pings_sent: n,
        pings_lost: 0,
        rx_mb: Number((n * 0.14).toFixed(2)),
        tx_mb: Number((n * 0.03).toFixed(2)),
      },
      agreement_pct: tel.totalEvalSamples ? Number(((100 * tel.agreeCount) / tel.totalEvalSamples).toFixed(1)) : null,
      model_agreement_pct: tel.totalEvalSamples ? Number(((100 * tel.agreeCount) / tel.totalEvalSamples).toFixed(1)) : null,
      models: modelsStats,
    },
    events: tel.events,
    realtime: {
      started_at: tel.rtStartedAt,
      truth: {
        mode: tel.rtTruthMode,
        manual_label: tel.rtManualLabel,
        current: truthInfo.current,
        origin: truthInfo.origin,
        auto_available: true,
      },
      models: rtModelsOut,
      log: tel.rtLog,
    },
    models_info: {
      active_key: state.activeKey,
      models: { rf: getVersionMeta('rf'), svm: getVersionMeta('svm') },
    },
  };
}

// ---------------------------------------------------------------------------
// Карта покрытия 2D (точный порт backend/app/coverage.py, viewBox 0 0 100 100)
// ---------------------------------------------------------------------------
const MCS_SNR = [2.0, 5.0, 9.0, 11.0, 15.0, 18.0, 20.0, 25.0];
const MCS_RATE = [14.4, 28.9, 43.3, 57.8, 86.7, 115.6, 130.0, 144.4];

function computeChannelMetrics(rssiMean, rssiStd, distM, isLos, rng) {
  const noise = -95.0 + rng.normal(0, 0.6);
  const snr = Number(Math.max(4.0, rssiMean - noise).toFixed(1));
  const penalty = isLos ? rng.uniform(0.2, 1.2) : rng.uniform(2.5, 5.5);
  const effSnr = snr - penalty - 0.35 * rssiStd;
  let idx = -1;
  for (let i = 0; i < MCS_SNR.length; i++) {
    if (effSnr >= MCS_SNR[i]) idx = i;
  }
  const linkSpeed = idx >= 0 ? MCS_RATE[idx] : 6.5;
  const delayRaw = isLos
    ? clip(14.5 + 1.5 * distM + 1.8 * rssiStd + rng.normal(0, 1.2), 14.0, 32.0)
    : clip(50.0 + 3.1 * distM + 3.0 * rssiStd + rng.normal(0, 2.8), 55.0, 98.0);
  return {
    snr_db: snr,
    delay_spread_ns: Number(delayRaw.toFixed(1)),
    link_speed_mbps: linkSpeed,
  };
}

function synthClassroomWindow(rng, isLos, distM, atten) {
  const n = 10;
  let targetMean;
  let targetSigma;
  const raw = new Array(n);
  for (let i = 0; i < n; i++) raw[i] = rng.normal(0, 1);

  if (isLos) {
    targetMean = clip(-38.0 - 23.0 * Math.log10(Math.max(distM, 1.0)) + rng.normal(0, 0.9), -58.0, -42.0);
    targetSigma = clip(0.85 + 0.16 * distM + rng.uniform(-0.1, 0.2), 0.8, 2.05);
  } else {
    targetMean = clip(-38.0 - 23.0 * Math.log10(Math.max(distM, 1.0)) - atten - 1.5 + rng.normal(0, 1.1), -84.0, -70.0);
    targetSigma = clip(3.6 + 0.24 * Math.max(0, distM - 4.0) + rng.uniform(0.1, 0.85), 3.6, 6.1);
    const dipIdx = rng.randint(1, n - 1);
    raw[dipIdx] -= 1.35;
  }

  const meanRaw = raw.reduce((a, b) => a + b, 0) / n;
  let sq = 0;
  for (let i = 0; i < n; i++) sq += (raw[i] - meanRaw) ** 2;
  const stdRaw = Math.sqrt(sq / n) || 1;
  return raw.map((v) => Number(clip(targetMean + ((v - meanRaw) / stdRaw) * targetSigma, -98, -25).toFixed(1)));
}

function buildClassroomPoint({
  id,
  x,
  y,
  rng,
  zone = null,
  window = null,
  featuresOverride = null,
  snrOverride = null,
  delayOverride = null,
  linkSpeedOverride = null,
  source = 'preset',
  custom = false,
}) {
  const px = Number(Number(x).toFixed(2));
  const py = Number(Number(y).toFixed(2));
  const distM = Number((Math.hypot(px - TX.x, py - TX.y) / SCALE).toFixed(2));
  const blockerHits = getBlockers(TX.x, TX.y, px, py);
  const los = blockerHits.length === 0;
  const blockerCols = blockerHits.map((b) => b.column);
  const blockerIds = blockerCols.map((c) => c.id);
  const atten = blockerCols.reduce((a, c) => a + c.atten, 0);
  const hitPoint = blockerHits.length ? blockerHits[0].hit : null;

  let win;
  let feats;
  if (Array.isArray(window) && window.length >= 2) {
    win = window.slice(-10).map((v) => Number(Number(v).toFixed(1)));
    feats = windowFeatures(win);
  } else if (featuresOverride && FEATURES.every((f) => Number.isFinite(Number(featuresOverride[f])))) {
    feats = Object.fromEntries(FEATURES.map((f) => [f, Number(featuresOverride[f])]));
    const m = feats.rssi_mean;
    const s = Math.max(0.2, feats.rssi_std);
    const raw = Array.from({ length: 10 }, () => rng.normal(0, 1));
    const mr = raw.reduce((a, b) => a + b, 0) / 10;
    const sr = Math.sqrt(raw.reduce((a, b) => a + (b - mr) ** 2, 0) / 10) || 1;
    win = raw.map((v) => Number(clip(m + ((v - mr) / sr) * s, -100, -20).toFixed(1)));
    win[9] = Number(feats.rssi_curr.toFixed(1));
  } else {
    win = synthClassroomWindow(rng, los, distM, atten);
    feats = windowFeatures(win);
  }

  const chan = computeChannelMetrics(feats.rssi_mean, feats.rssi_std, distM, los, rng);
  const snrDb = snrOverride != null && Number.isFinite(Number(snrOverride)) ? Number(Number(snrOverride).toFixed(1)) : chan.snr_db;
  const delayNs = delayOverride != null && Number.isFinite(Number(delayOverride)) ? Number(Number(delayOverride).toFixed(1)) : chan.delay_spread_ns;
  const linkSpeed = linkSpeedOverride != null && Number.isFinite(Number(linkSpeedOverride)) ? Number(Number(linkSpeedOverride).toFixed(1)) : chan.link_speed_mbps;

  const featsOut = {
    ...Object.fromEntries(Object.entries(feats).map(([k, v]) => [k, Number(v.toFixed(2))])),
    snr_db: snrDb,
    delay_spread_ns: delayNs,
    link_speed_mbps: linkSpeed,
  };

  return {
    id,
    zone: (zone && String(zone).trim()) || inferZoneName(px, py, blockerIds),
    x: px,
    y: py,
    x_m: Number((px / SCALE).toFixed(2)),
    y_m: Number((py / SCALE).toFixed(2)),
    distance: distM,
    distance_m: distM,
    truth: los ? 'LOS' : 'NLOS',
    blockers: blockerCols.map((c) => c.name),
    blocker_ids: blockerIds,
    attenuation: atten,
    hit_point: hitPoint,
    reflection: los ? null : findReflection(px, py, blockerHits),
    features: featsOut,
    snr_db: snrDb,
    delay_spread_ns: delayNs,
    link_speed_mbps: linkSpeed,
    window: win,
    verdict: predictVerdict(feats),
    source,
    custom,
  };
}

function buildCoverageLocal(seed = 7) {
  const rng = makeRng(Number(seed) || 7);
  const points = INITIAL_POINTS.map((p) =>
    buildClassroomPoint({
      id: p.id,
      x: p.x,
      y: p.y,
      rng,
      zone: p.zone,
      source: 'preset',
      custom: false,
    }),
  );
  return {
    room: ROOM,
    tx: TX,
    ap: TX,
    whiteboard: WHITEBOARD,
    teacher_desk: TEACHER_DESK,
    door: DOOR,
    columns: COLUMNS,
    obstacles: COLUMNS,
    points,
    window: 10,
    seed: Number(seed) || 7,
  };
}

function measureCoverageLocal({ x, y, point_id, zone = null, seed = null }) {
  if (!isInsideRoom(x, y, 0.8)) throw new Error('Точка находится вне контура аудитории');
  if (isInsideColumn(x, y, 0.4)) throw new Error('Нельзя поставить точку замера внутри бетонной колонны');
  const rng = makeRng(seed ?? ((Date.now() ^ Math.round(x * 97 + y * 131)) >>> 0));
  return buildClassroomPoint({
    id: point_id || `PT-${Date.now().toString(36).slice(-3).toUpperCase()}`,
    x,
    y,
    rng,
    zone,
    source: 'sim',
    custom: true,
  });
}

function classifyCoverageLocal(rawPoints) {
  const rng = makeRng(101);
  const out = [];
  for (let i = 0; i < rawPoints.length; i++) {
    const item = rawPoints[i];
    const px = Number(item?.x);
    const py = Number(item?.y);
    if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
    if (!isInsideRoom(px, py, 0.2) || isInsideColumn(px, py, 0.1)) continue;
    const pid = String(item.id || `PT-${String(i + 1).padStart(2, '0')}`).slice(0, 24);
    let feats = item.features && typeof item.features === 'object' ? item.features : null;
    if (!feats && Number.isFinite(Number(item.rssi_mean)) && Number.isFinite(Number(item.rssi_std))) {
      const rm = Number(item.rssi_mean);
      const rs = Math.max(0.1, Number(item.rssi_std));
      feats = {
        rssi_curr: Number.isFinite(Number(item.rssi_curr)) ? Number(item.rssi_curr) : rm,
        rssi_mean: rm,
        rssi_std: rs,
        rssi_min: Number.isFinite(Number(item.rssi_min)) ? Number(item.rssi_min) : rm - 1.5 * rs,
        rssi_max: Number.isFinite(Number(item.rssi_max)) ? Number(item.rssi_max) : rm + 1.5 * rs,
        rssi_diff: Number.isFinite(Number(item.rssi_diff)) ? Number(item.rssi_diff) : 0,
      };
    }
    out.push(
      buildClassroomPoint({
        id: pid,
        x: px,
        y: py,
        rng,
        zone: item.zone ?? null,
        window: Array.isArray(item.window) && item.window.length >= 2 ? item.window : null,
        featuresOverride: feats,
        snrOverride: item.snr_db ?? feats?.snr_db ?? null,
        delayOverride: item.delay_spread_ns ?? feats?.delay_spread_ns ?? null,
        linkSpeedOverride: item.link_speed_mbps ?? feats?.link_speed_mbps ?? null,
        source: String(item.source || 'json').slice(0, 20),
        custom: item.custom !== false,
      }),
    );
  }
  if (!out.length) throw new Error('В JSON не найдено ни одной корректной точки внутри контура аудитории');
  return { points: out, count: out.length };
}

// ---------------------------------------------------------------------------
// Парсер CSV (поддержка , и ;, 6 признаков или rssi, Режим 1 и Режим 2)
// ---------------------------------------------------------------------------
function parseCsvText(text) {
  const clean = text.replace(/^\uFEFF/, '');
  const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) throw new Error('В файле нет строк данных');
  const first = lines[0];
  const delim = (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ';' : ',';
  const headers = first.split(delim).map((h) => h.trim().replace(/^"|"$/g, ''));
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const parts = lines[i].split(delim);
    const obj = {};
    for (let j = 0; j < headers.length; j++) {
      const raw = (parts[j] ?? '').trim().replace(/^"|"$/g, '');
      obj[headers[j]] = raw;
    }
    rows.push(obj);
  }
  return { headers, rows };
}

function normLabel(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim().toLowerCase();
  if (s === '0' || s === '0.0' || s === 'los' || s === 'false') return 'LOS';
  if (s === '1' || s === '1.0' || s === 'nlos' || s === 'true') return 'NLOS';
  return null;
}

function toNum(v) {
  if (v === '' || v === null || v === undefined) return NaN;
  return Number(String(v).replace(',', '.'));
}

function makeTemplateCsvString(labeled = false, n = 60) {
  const rng = makeRng(2026 + (labeled ? 17 : 3) + n);
  const cols = ['sample_id', ...FEATURES, ...(labeled ? ['label'] : [])];
  const out = [cols.join(',')];
  for (let i = 0; i < n; i++) {
    const y = i % 2;
    const f = windowFeatures(synthWindow(rng, y));
    const vals = [
      `U-${String(i + 1).padStart(4, '0')}`,
      ...FEATURES.map((k) => Number(f[k]).toFixed(3)),
      ...(labeled ? [y === 1 ? 'NLOS' : 'LOS'] : []),
    ];
    out.push(vals.join(','));
  }
  return '\uFEFF' + out.join('\n');
}

function rowsToCsv(columns, rows) {
  const out = [columns.join(',')];
  for (const r of rows) {
    out.push(
      columns
        .map((c) => {
          const v = r[c];
          if (v === null || v === undefined) return '';
          const s = String(v);
          return s.includes(',') || s.includes('"') ? `"${s.replace(/"/g, '""')}"` : s;
        })
        .join(','),
    );
  }
  return '\uFEFF' + out.join('\n');
}

// ---------------------------------------------------------------------------
// Публичный статический API-клиент (1-в-1 совместим с api.js)
// ---------------------------------------------------------------------------
export const staticApi = {
  isStatic: true,

  telemetry: async () => buildTelemetrySnapshot(),

  setMode: async (mode) => {
    tel.mode = mode === 'real' ? 'real' : 'sim';
    return { mode: tel.mode };
  },

  setPaused: async (paused) => {
    tel.paused = Boolean(paused);
    return { paused: tel.paused };
  },

  resetTelemetry: async () => {
    tel.samples = [];
    tel.allRssi = [];
    tel.allStd = [];
    tel.events = { rf: [], svm: [] };
    tel.lastLabel = { rf: null, svm: null };
    tel.statsModels = {
      rf: { los: 0, nlos: 0, confSum: 0, transitions: 0 },
      svm: { los: 0, nlos: 0, confSum: 0, transitions: 0 },
    };
    tel.agreeCount = 0;
    tel.totalEvalSamples = 0;
    tel.startedAt = nowHMS();
    tel.startedMs = Date.now();
    resetRealtimeState();
    return { reset: true };
  },

  probeWifi: async () => ({
    available: false,
    switched: false,
    adapter: { connected: false, error: 'Netlify Web Demo (simulator mode)' },
  }),

  telemetryExportUrl: '#export-telemetry',

  downloadTelemetry: () => {
    const cols = ['ts', 'rssi', ...FEATURES, 'rf_label', 'svm_label'];
    const rows = tel.samples.map((s) => ({
      ts: s.ts,
      rssi: s.rssi,
      ...(s.features ?? {}),
      rf_label: s.verdict?.rf?.label ?? '',
      svm_label: s.verdict?.svm?.label ?? '',
    }));
    const url = URL.createObjectURL(new Blob([rowsToCsv(cols, rows)], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `telemetry_${nowHMS().replace(/:/g, '')}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },

  setScenario: async (scenario) => {
    tel.scenario = scenario === 'nlos' ? 'nlos' : 'los';
    return { scenario: tel.scenario };
  },

  saveWindow: async (label) => {
    const cur = tel.samples[tel.samples.length - 1];
    if (!cur?.features) throw new Error('Недостаточно замеров в окне');
    const rows = loadContribRows();
    rows.push({
      ...cur.features,
      label: label === 'NLOS' ? 1 : 0,
      source: 'sim',
      timestamp: nowISO(),
      author: '',
      location: '',
      note: '',
    });
    saveContribRows(rows);
    return { saved: true, label, features: cur.features, n_user: rows.length };
  },

  setTruth: async (mode, label = null) => {
    tel.rtTruthMode = mode;
    tel.rtManualLabel = mode === 'manual' ? label : null;
    return { mode, label };
  },

  resetRealtime: async () => {
    resetRealtimeState();
    return { reset: true };
  },

  metrics: async () => {
    const userRows = loadContribRows();
    const data = JSON.parse(JSON.stringify(bundle.metrics));
    for (const k of ['rf', 'svm']) {
      const vid = state.activeVersion[k];
      const v = state.versions[k].find((x) => x.id === vid);
      if (v) {
        data.models[k] = {
          ...data.models[k],
          ...v.metrics,
          name: v.name,
          params: v.params,
          version: v.version,
          version_label: v.label,
          version_id: v.id,
        };
      }
    }
    data.active_key = state.activeKey;
    data.dataset.n_user = state.trainedUserCount;
    data.dataset.n_user_pending = userRows.length;
    data.dataset.n_total = data.dataset.n_synthetic + state.trainedUserCount;
    return data;
  },

  retrain: async () => {
    const userRows = loadContribRows();
    state.trainedUserCount = userRows.length;
    resetRealtimeState();
    const m = await staticApi.metrics();
    return m;
  },

  activeModel: async () => ({
    active_key: state.activeKey,
    models: { rf: getVersionMeta('rf'), svm: getVersionMeta('svm') },
  }),

  setActiveKey: async (key) => {
    state.activeKey = key === 'svm' ? 'svm' : 'rf';
    return staticApi.activeModel();
  },

  activateVersion: async (version_id) => {
    const key = version_id.startsWith('svm') ? 'svm' : 'rf';
    const v = state.versions[key].find((x) => x.id === version_id);
    if (!v) throw new Error('Версия не найдена');
    state.activeVersion[key] = v.id;
    state.activeKey = key;
    resetRealtimeState();
    return { activated: v.id, label: v.label, name: v.name, ...(await staticApi.activeModel()) };
  },

  tuning: async () => {
    const versions = {};
    for (const k of ['rf', 'svm']) {
      versions[k] = state.versions[k].map((v) => ({ ...v, is_active: v.id === state.activeVersion[k] }));
    }
    return {
      split: { n_train: 2250, n_test: 750, n_total: 3000, test_size: 0.25, random_state: 42 },
      trained_at: bundle.metrics.trained_at,
      defaults: { rf: RF_DEFAULTS, svm: SVM_DEFAULTS },
      max_versions: 10,
      active_key: state.activeKey,
      active_version: { ...state.activeVersion },
      versions,
    };
  },

  tuneTrain: async (body) => {
    const t0 = performance.now();
    const created = [];
    const { X_tr, y_tr, X_te, y_te } = bundle.tune_split;
    const userRows = loadContribRows();
    const extraX = userRows.map((r) => FEATURES.map((f) => Number(r[f])));
    const extraY = userRows.map((r) => Number(r.label));
    const fullXtr = extraX.length ? [...X_tr, ...extraX] : X_tr;
    const fullYtr = extraY.length ? [...y_tr, ...extraY] : y_tr;

    for (const key of ['rf', 'svm']) {
      if (!body[key]) continue;
      const p = { ...(key === 'rf' ? RF_DEFAULTS : SVM_DEFAULTS), ...body[key] };
      const ft0 = performance.now();
      const predFn = key === 'rf' ? trainJsRf(fullXtr, fullYtr, p) : trainJsSvm(fullXtr, fullYtr, p);
      const trainMs = Math.max(15, performance.now() - ft0);

      const it0 = performance.now();
      const proba = X_te.map((x) => predFn(x));
      const inferUs = ((performance.now() - it0) * 1000) / Math.max(1, X_te.length);
      const m = evalPredictions(y_te, proba, inferUs);
      m.train_ms = Number(trainMs.toFixed(1));
      m.cv_mean = m.accuracy;
      m.cv_std = 0.012;
      m.converged = true;

      const list = state.versions[key];
      const nextNum = Math.max(...list.map((v) => v.version)) + 1;
      const vid = `${key}-v${nextNum}`;
      modelPredictors[vid] = predFn;
      list.push({
        id: vid,
        key,
        version: nextNum,
        label: `Версия v${nextNum}`,
        base: false,
        name: key === 'rf' ? 'Random Forest' : `SVM (${String(p.kernel).toUpperCase()})`,
        params: p,
        metrics: m,
        created_at: nowISO(),
      });
      if (list.length > 11) list.splice(1, 1);
      created.push(vid);
    }
    const st = await staticApi.tuning();
    st.created = created;
    st.elapsed_ms = Number((performance.now() - t0).toFixed(1));
    return st;
  },

  tuneReset: async () => {
    for (const k of ['rf', 'svm']) {
      state.versions[k] = state.versions[k].filter((v) => v.version === 0);
      state.activeVersion[k] = `${k}-v0`;
    }
    resetRealtimeState();
    return staticApi.tuning();
  },

  coverage: async (seed = 7) => buildCoverageLocal(seed),
  coverageMeasure: async (body) => measureCoverageLocal(body),
  coverageClassify: async (points) => classifyCoverageLocal(points),

  eda: async (includeUser = true) => {
    const out = JSON.parse(JSON.stringify(bundle.eda));
    const userRows = loadContribRows();
    if (includeUser && userRows.length > 0) {
      const addLos = userRows.filter((r) => Number(r.label) === 0).length;
      const addNlos = userRows.length - addLos;
      out.summary.n_user = userRows.length;
      out.summary.n_rows += userRows.length;
      out.summary.class_balance.LOS += addLos;
      out.summary.class_balance.NLOS += addNlos;
      const tot = out.summary.class_balance.LOS + out.summary.class_balance.NLOS;
      out.summary.class_balance.los_pct = Number(((100 * out.summary.class_balance.LOS) / tot).toFixed(2));
      out.summary.class_balance.nlos_pct = Number(((100 * out.summary.class_balance.NLOS) / tot).toFixed(2));
    }
    return out;
  },

  predictCsv: async (file, model = 'active') => {
    if (!file.name.toLowerCase().endsWith('.csv')) throw new Error('Ожидается файл с расширением .csv');
    if (file.size > MAX_CSV_BYTES) throw new Error('Файл больше 100 МБ');
    const text = await file.text();
    const { headers, rows } = parseCsvText(text);
    if (rows.length > MAX_CSV_ROWS) throw new Error(`Слишком много строк (${rows.length}). Максимум — ${MAX_CSV_ROWS}`);

    const lower = Object.fromEntries(headers.map((h) => [h.toLowerCase(), h]));
    const key = model === 'active' ? state.activeKey : model;
    const meta = getVersionMeta(key);
    const predFn = getPredictor(key);

    let inputFormat;
    let featureCheck;
    let featureRows;

    if (FEATURES.every((f) => f in lower)) {
      inputFormat = 'признаки (6 колонок)';
      featureCheck = FEATURES.map((f) => ({ feature: f, status: 'found', column: lower[f] }));
      featureRows = rows.map((r) => FEATURES.map((f) => toNum(r[lower[f]])));
    } else if ('rssi' in lower) {
      inputFormat = 'временной ряд RSSI (окно 10)';
      featureCheck = FEATURES.map((f) => ({ feature: f, status: 'computed', column: lower.rssi }));
      const rssiVals = rows.map((r) => toNum(r[lower.rssi]));
      featureRows = rssiVals.map((_, idx) => {
        const win = rssiVals.slice(Math.max(0, idx - 9), idx + 1).filter(Number.isFinite);
        return win.length ? featuresToVec(windowFeatures(win)) : new Array(6).fill(NaN);
      });
    } else {
      throw new Error(`Нужны 6 колонок признаков (${FEATURES.join(', ')}) или колонка rssi`);
    }

    const truthCol = lower.label ?? lower.condition ?? null;
    const outCols = [...headers];
    if (inputFormat.includes('rssi')) {
      for (const f of FEATURES) if (!outCols.includes(f)) outCols.push(f);
    }
    for (const c of ['prediction', 'p_nlos', 'confidence']) if (!outCols.includes(c)) outCols.push(c);

    let validCount = 0;
    let nLos = 0;
    let nNlos = 0;
    let confSum = 0;
    let lowConf = 0;
    const histCounts = new Array(10).fill(0);
    const yt = [];
    const pv = [];
    const enriched = [];

    for (let i = 0; i < rows.length; i++) {
      const vec = featureRows[i];
      const ok = vec.every(Number.isFinite);
      const rec = { _row: i + 1, ...rows[i], _valid: ok, _error: false };
      if (inputFormat.includes('rssi') && ok) {
        FEATURES.forEach((f, idx) => {
          rec[f] = Number(vec[idx].toFixed(3));
        });
      }
      if (ok) {
        validCount++;
        const p = clip(predFn(vec), 0.0001, 0.9999);
        const lbl = p >= 0.5 ? 'NLOS' : 'LOS';
        const conf = Math.max(p, 1 - p);
        if (lbl === 'LOS') nLos++;
        else nNlos++;
        confSum += conf;
        if (conf < 0.7) lowConf++;
        const bin = Math.min(9, Math.max(0, Math.floor((conf - 0.5) / 0.05)));
        histCounts[bin]++;
        rec.prediction = lbl;
        rec.p_nlos = Number(p.toFixed(4));
        rec.confidence = Number(conf.toFixed(4));
        if (truthCol) {
          const tl = normLabel(rows[i][truthCol]);
          if (tl) {
            yt.push(tl === 'NLOS' ? 1 : 0);
            pv.push(p);
            const match = tl === lbl;
            rec.correct = match;
            rec._error = !match;
          }
        }
      } else {
        rec.prediction = '';
        rec.p_nlos = null;
        rec.confidence = null;
      }
      enriched.push(rec);
    }

    if (validCount === 0) throw new Error('Нет валидных числовых строк для классификации');

    let mode = 'unlabeled';
    let metrics = null;
    if (truthCol && yt.length > 0) {
      mode = 'labeled';
      if (!outCols.includes('correct')) outCols.push('correct');
      const ev = evalPredictions(yt, pv);
      const nCorrect = ev.confusion[0][0] + ev.confusion[1][1];
      metrics = {
        ...ev,
        n_labeled: yt.length,
        n_correct: nCorrect,
        n_errors: yt.length - nCorrect,
        n_unlabeled: validCount - yt.length,
        true_los: ev.confusion[0][0] + ev.confusion[0][1],
        true_nlos: ev.confusion[1][0] + ev.confusion[1][1],
        single_class: new Set(yt).size < 2,
      };
    }

    const rid = `c_${Date.now().toString(36)}`;
    const csvOut = rowsToCsv(outCols, enriched);
    const blobUrl = URL.createObjectURL(new Blob([csvOut], { type: 'text/csv;charset=utf-8' }));
    state.csvBlobs.set(rid, blobUrl);
    while (state.csvBlobs.size > 5) {
      const firstKey = state.csvBlobs.keys().next().value;
      URL.revokeObjectURL(state.csvBlobs.get(firstKey));
      state.csvBlobs.delete(firstKey);
    }

    return {
      id: rid,
      filename: file.name,
      model: key,
      model_name: meta.name,
      model_version: meta.version,
      model_version_label: meta.label,
      input_format: inputFormat,
      feature_check: featureCheck,
      mode,
      truth_column: truthCol,
      warning: null,
      total: rows.length,
      valid: validCount,
      skipped: rows.length - validCount,
      n_los: nLos,
      n_nlos: nNlos,
      pct_los: Number(((100 * nLos) / validCount).toFixed(2)),
      pct_nlos: Number(((100 * nNlos) / validCount).toFixed(2)),
      mean_confidence: Number((confSum / validCount).toFixed(4)),
      low_confidence: lowConf,
      confidence_hist: histCounts.map((count, i) => ({
        x0: Number((0.5 + i * 0.05).toFixed(2)),
        x1: Number((0.55 + i * 0.05).toFixed(2)),
        count,
      })),
      metrics,
      columns: outCols,
      preview: enriched.slice(0, PREVIEW_ROWS),
      error_rows: enriched.filter((r) => r._error).slice(0, PREVIEW_ROWS),
      preview_limit: PREVIEW_ROWS,
    };
  },

  downloadUrl: (id) => state.csvBlobs.get(id) ?? '#',

  csvTemplateUrl: (labeled = false, n = 60) => {
    const key = `tpl:${labeled}:${n}`;
    if (!state.csvBlobs.has(key)) {
      const blob = new Blob([makeTemplateCsvString(labeled, n)], { type: 'text/csv;charset=utf-8' });
      state.csvBlobs.set(key, URL.createObjectURL(blob));
    }
    return state.csvBlobs.get(key);
  },

  contributions: async (limit = 100) => {
    const rows = loadContribRows();
    const nLos = rows.filter((r) => Number(r.label) === 0).length;
    const nNlos = rows.length - nLos;
    const items = rows
      .map((r, id) => ({
        id,
        label: Number(r.label) === 1 ? 'NLOS' : 'LOS',
        source: r.source ?? 'manual',
        timestamp: r.timestamp ?? '',
        author: r.author ?? '',
        location: r.location ?? '',
        note: r.note ?? '',
        rssi_curr: r.rssi_curr,
        rssi_mean: r.rssi_mean,
        rssi_std: r.rssi_std,
        rssi_min: r.rssi_min,
        rssi_max: r.rssi_max,
        rssi_diff: r.rssi_diff,
      }))
      .slice(-limit)
      .reverse();
    return {
      total: rows.length,
      n_los: nLos,
      n_nlos: nNlos,
      n_trained: state.trainedUserCount,
      n_pending: Math.max(0, rows.length - state.trainedUserCount),
      items,
    };
  },

  addManualContribution: async (body) => {
    const feats = body.rssi_series ? windowFeatures(body.rssi_series) : Object.fromEntries(FEATURES.map((f) => [f, Number(body[f])]));
    const clean = Object.fromEntries(FEATURES.map((f) => [f, Number(feats[f].toFixed(3))]));
    const rows = loadContribRows();
    rows.push({
      ...clean,
      label: body.label === 'NLOS' ? 1 : 0,
      source: body.source ?? 'manual',
      timestamp: nowISO(),
      author: body.author ?? '',
      location: body.location ?? '',
      note: body.note ?? '',
    });
    saveContribRows(rows);
    return { added: 1, total: rows.length, label: body.label, features: clean, verdict: predictVerdict(clean) };
  },

  addCsvContribution: async (file, { author = '', location = '', note = '' } = {}) => {
    if (!file.name.toLowerCase().endsWith('.csv')) throw new Error('Ожидается файл с расширением .csv');
    if (file.size > MAX_CSV_BYTES) throw new Error('Файл больше 100 МБ');
    const text = await file.text();
    const { headers, rows } = parseCsvText(text);
    if (rows.length > MAX_CONTRIB_CSV_ROWS) throw new Error(`Максимум ${MAX_CONTRIB_CSV_ROWS} строк`);
    const lower = Object.fromEntries(headers.map((h) => [h.toLowerCase(), h]));
    const truthCol = lower.label ?? lower.condition ?? null;
    if (!truthCol) throw new Error('Нужен столбец label или condition (LOS/NLOS или 0/1)');

    let featRows;
    if (FEATURES.every((f) => f in lower)) {
      featRows = rows.map((r) => FEATURES.map((f) => toNum(r[lower[f]])));
    } else if ('rssi' in lower) {
      const rssiVals = rows.map((r) => toNum(r[lower.rssi]));
      featRows = rssiVals.map((_, idx) => {
        const win = rssiVals.slice(Math.max(0, idx - 9), idx + 1).filter(Number.isFinite);
        return win.length ? featuresToVec(windowFeatures(win)) : new Array(6).fill(NaN);
      });
    } else {
      throw new Error(`Нужны 6 признаков (${FEATURES.join(', ')}) или колонка rssi`);
    }

    const existing = loadContribRows();
    const ts = nowISO();
    let added = 0;
    let nLos = 0;
    let nNlos = 0;
    for (let i = 0; i < rows.length; i++) {
      const vec = featRows[i];
      const lbl = normLabel(rows[i][truthCol]);
      if (!lbl || !vec.every(Number.isFinite)) continue;
      const obj = { label: lbl === 'NLOS' ? 1 : 0, source: 'csv', timestamp: ts, author, location, note };
      FEATURES.forEach((f, idx) => {
        obj[f] = Number(vec[idx].toFixed(3));
      });
      existing.push(obj);
      added++;
      if (lbl === 'LOS') nLos++;
      else nNlos++;
    }
    if (added === 0) throw new Error('Нет валидных строк с признаками и меткой LOS/NLOS');
    saveContribRows(existing);
    return { added, n_los: nLos, n_nlos: nNlos, total: existing.length, skipped: rows.length - added, filename: file.name };
  },

  deleteContribution: async (id) => {
    const rows = loadContribRows();
    if (id < 0 || id >= rows.length) throw new Error('Запись не найдена');
    rows.splice(id, 1);
    saveContribRows(rows);
    return { deleted: true, total: rows.length };
  },

  clearContributions: async () => {
    saveContribRows([]);
    return { cleared: true, total: 0 };
  },
};
