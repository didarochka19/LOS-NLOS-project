// Клиент к API бэкенда (локально: прокси Vite /api → http://127.0.0.1:8000;
// при заданном VITE_API_URL → внешний FastAPI; если Python-бэкенд не запущен или на Netlify → встроенный ML-движок).
import { staticApi } from './staticEngine.js';

const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
const FORCE_STATIC = import.meta.env.VITE_USE_STATIC === 'true';
const IS_LOCALHOST =
  typeof window !== 'undefined' &&
  (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
const INITIAL_STATIC = FORCE_STATIC || (!API_BASE && !IS_LOCALHOST);

let backendMode = INITIAL_STATIC ? 'static' : 'unknown';
let healthCheckPromise = null;

async function ensureBackendMode() {
  if (backendMode !== 'unknown') return backendMode;
  if (!healthCheckPromise) {
    healthCheckPromise = (async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1200);
      try {
        const res = await fetch(`${API_BASE}/api/health`, { signal: controller.signal });
        if (res.ok) {
          const data = await res.json().catch(() => null);
          if (data?.status === 'ok') {
            backendMode = 'http';
            return 'http';
          }
        }
      } catch {
        /* ignore — fallback to built-in ML engine */
      } finally {
        clearTimeout(timer);
      }
      backendMode = !API_BASE ? 'static' : 'http';
      return backendMode;
    })();
  }
  return healthCheckPromise;
}

async function request(path, options = {}) {
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, options);
  } catch {
    throw new Error('Бэкенд недоступен. Запустите сервер: uvicorn app.main:app --port 8000');
  }
  if (!res.ok) {
    let detail = `Ошибка сервера (${res.status})`;
    try {
      const body = await res.json();
      if (body?.detail) detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail);
    } catch {
      /* ignore */
    }
    throw new Error(detail);
  }
  return res.json();
}

const post = (path, body) =>
  request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });

const httpApi = {
  isStatic: false,
  telemetry: () => request('/api/telemetry'),
  setMode: (mode) => post('/api/mode', { mode }),
  setPaused: (paused) => post('/api/telemetry/pause', { paused }),
  resetTelemetry: () => post('/api/telemetry/reset'),
  probeWifi: (switchToReal = true) => post('/api/wifi/probe', { switch_to_real: switchToReal }),
  telemetryExportUrl: `${API_BASE}/api/telemetry/export`,
  setScenario: (scenario) => post('/api/sim/scenario', { scenario }),
  saveWindow: (label) => post('/api/dataset/save', { label }),

  // Оценка в реальном времени
  setTruth: (mode, label = null) => post('/api/realtime/truth', label ? { mode, label } : { mode }),
  resetRealtime: () => post('/api/realtime/reset'),

  // Модели и тюнинг гиперпараметров
  metrics: () => request('/api/models/metrics'),
  retrain: () => post('/api/models/retrain'),
  activeModel: () => request('/api/models/active'),
  setActiveKey: (key) => post('/api/models/active', { key }),
  activateVersion: (version_id) => post('/api/models/activate', { version_id }),
  tuning: () => request('/api/tuning'),
  tuneTrain: (body) => post('/api/tuning/train', body),
  tuneReset: () => post('/api/tuning/reset'),

  // Карта покрытия
  coverage: (seed) => request(`/api/coverage?seed=${seed}`),
  coverageMeasure: (body) => post('/api/coverage/measure', body),
  coverageClassify: (points) => post('/api/coverage/classify', { points }),

  // EDA
  eda: (includeUser = true, bins = 30, scatterN = 1500) =>
    request(`/api/eda?include_user=${includeUser}&bins=${bins}&scatter_n=${scatterN}`),

  // CSV
  predictCsv: (file, model = 'active') => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('model', model);
    return request('/api/predict/csv', { method: 'POST', body: fd });
  },
  downloadUrl: (id) => `${API_BASE}/api/predict/csv/${id}/download`,
  sampleCsvUrl: `${API_BASE}/api/sample-csv`,
  csvTemplateUrl: (labeled = false, n = 60) => `${API_BASE}/api/csv/template?labeled=${labeled}&n=${n}`,

  // Внесение своего вклада в датасет
  contributions: (limit = 100) => request(`/api/contributions?limit=${limit}`),
  addManualContribution: (body) => post('/api/contributions/manual', body),
  addCsvContribution: (file, { author = '', location = '', note = '' } = {}) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('author', author);
    fd.append('location', location);
    fd.append('note', note);
    return request('/api/contributions/csv', { method: 'POST', body: fd });
  },
  deleteContribution: (id) => request(`/api/contributions/${id}`, { method: 'DELETE' }),
  clearContributions: () => request('/api/contributions', { method: 'DELETE' }),
};

// Прокси автоматически использует FastAPI при его доступности и прозрачно переключается
// на встроенный клиентский ML-движок (экспортированные веса SVM/RF), если бэкенд не запущен.
const SYNC_URL_KEYS = new Set(['downloadUrl', 'sampleCsvUrl', 'csvTemplateUrl', 'downloadTelemetry']);

export const api = new Proxy(httpApi, {
  get(target, prop) {
    if (prop === 'isStatic') return backendMode === 'static';
    if (prop === 'telemetryExportUrl') {
      return backendMode === 'static' ? staticApi.telemetryExportUrl : httpApi.telemetryExportUrl;
    }
    if (SYNC_URL_KEYS.has(prop)) {
      return (...args) => {
        const impl = backendMode === 'static' ? staticApi : httpApi;
        return typeof impl[prop] === 'function' ? impl[prop](...args) : '#';
      };
    }
    if (typeof target[prop] === 'function') {
      return async (...args) => {
        const mode = await ensureBackendMode();
        const impl = mode === 'static' ? staticApi : httpApi;
        return impl[prop](...args);
      };
    }
    return target[prop];
  },
});

export const COLORS = {
  canvas: '#0B0F17',
  plane1: '#111827',
  plane2: '#1E293B',
  line: '#334155',
  overlay: '#475569',
  los: '#10B981',
  nlos: '#F43F5E',
  accent: '#2563EB',
  muted: '#94A3B8',
  dim: '#64748B',
  grid: 'rgba(148, 163, 184, 0.1)',
};

export const MODEL_LABELS = { rf: 'Random Forest', svm: 'SVM' };

export const FEATURE_META = {
  rssi_curr: { ru: 'Текущий RSSI', unit: 'dBm' },
  rssi_mean: { ru: 'Среднее в окне', unit: 'dBm' },
  rssi_std: { ru: 'Ст. отклонение σ', unit: 'dB' },
  rssi_min: { ru: 'Минимум', unit: 'dBm' },
  rssi_max: { ru: 'Максимум', unit: 'dBm' },
  rssi_diff: { ru: 'Изменение Δ', unit: 'dB' },
  snr_db: { ru: 'Отношение сигнал/шум (SNR)', unit: 'dB' },
  link_speed_mbps: { ru: 'Канальная скорость (MCS)', unit: 'Мбит/с' },
  delay_spread_ns: { ru: 'Разброс задержек (RMS)', unit: 'нс' },
};

export const fmt = (v, digits = 1) =>
  v === null || v === undefined || Number.isNaN(Number(v)) ? '—' : Number(v).toFixed(digits);

export const pct = (v, digits = 1) =>
  v === null || v === undefined || Number.isNaN(Number(v)) ? '—' : `${(Number(v) * 100).toFixed(digits)}`;
