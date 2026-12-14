import { useCallback, useEffect, useRef, useState } from 'react';
import { api, MODEL_LABELS } from './api.js';
import { Toggle } from './components/ui.jsx';
import { LANG_OPTIONS, useI18n } from './i18n.jsx';
import LiveTab from './tabs/LiveTab.jsx';
import ArenaTab from './tabs/ArenaTab.jsx';
import CoverageTab from './tabs/CoverageTab.jsx';
import CsvTab from './tabs/CsvTab.jsx';
import EdaTab from './tabs/EdaTab.jsx';
import ContributeTab from './tabs/ContributeTab.jsx';
import TeamTab from './tabs/TeamTab.jsx';

const TAB_IDS = [
  { id: 'live', code: '01' },
  { id: 'arena', code: '02' },
  { id: 'map', code: '03' },
  { id: 'csv', code: '04' },
  { id: 'eda', code: '05' },
  { id: 'contribute', code: '06' },
  { id: 'team', code: '07' },
];

function useClock() {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

export default function App() {
  const { lang, setLang, locale, t, units } = useI18n();
  const [tab, setTab] = useState('live');
  const [arenaSubTab, setArenaSubTab] = useState('overview');
  const [model, setModelState] = useState('rf');
  const [modelsInfo, setModelsInfo] = useState(null);
  const [telemetry, setTelemetry] = useState(null);
  const [online, setOnline] = useState(true);
  const [modeBusy, setModeBusy] = useState(false);
  const [toasts, setToasts] = useState([]);
  const toastId = useRef(0);
  const syncedInit = useRef(false);
  const now = useClock();

  const notify = useCallback((text, tone = 'info') => {
    const id = ++toastId.current;
    setToasts((list) => [...list.slice(-3), { id, text, tone }]);
    setTimeout(() => setToasts((list) => list.filter((x) => x.id !== id)), 4000);
  }, []);

  const setModel = useCallback((nextKey) => {
    setModelState(nextKey);
    api.setActiveKey(nextKey).then((info) => setModelsInfo(info)).catch(() => {});
  }, []);

  const handleModelActivated = useCallback((info) => {
    if (info?.active_key) setModelState(info.active_key);
    if (info?.models) setModelsInfo({ active_key: info.active_key, models: info.models });
  }, []);

  const navigateTo = useCallback((nextTab, subTab = null) => {
    if (nextTab === 'arena') {
      setArenaSubTab(subTab || 'overview');
    }
    setTab(nextTab);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const refresh = useCallback(async () => {
    try {
      const data = await api.telemetry();
      setTelemetry(data);
      setOnline(true);
      if (data?.models_info) {
        setModelsInfo(data.models_info);
        if (!syncedInit.current && data.models_info.active_key) {
          syncedInit.current = true;
          setModelState(data.models_info.active_key);
        }
      }
    } catch {
      setOnline(false);
    }
  }, []);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 1000);
    return () => clearInterval(timer);
  }, [refresh]);

  const mode = telemetry?.mode ?? 'sim';

  const switchMode = async (sim) => {
    setModeBusy(true);
    try {
      await api.setMode(sim ? 'sim' : 'real');
      await refresh();
      notify(sim ? t('toast.modeSim') : t('toast.modeReal'), 'info');
    } catch (e) {
      notify(e.message, 'warn');
    } finally {
      setModeBusy(false);
    }
  };

  const source =
    mode === 'sim'
      ? t('header.srcSim')
      : telemetry?.fallback
        ? t('header.srcFallback')
        : (telemetry?.adapter?.method ?? 'WI-FI').toUpperCase();

  const activeMeta = modelsInfo?.models?.[model];
  const activeModelTitle = activeMeta
    ? `${activeMeta.name.toUpperCase()}${activeMeta.version > 0 ? ` · V${activeMeta.version}` : ''}`
    : MODEL_LABELS[model].toUpperCase();

  return (
    <div className="flex min-h-screen flex-col bg-canvas">
      {/* ---------- Верхняя панель ---------- */}
      <header className="sticky top-0 z-30 border-b border-plane2 bg-plane1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2 xl:px-6">
          <div className="flex shrink-0 items-center gap-2.5">
            <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden>
              <rect x="0.5" y="0.5" width="31" height="31" rx="4" fill="#0B0F17" stroke="#334155" />
              <path d="M6 22 L16 10" stroke="#10B981" strokeWidth="1.5" />
              <path d="M16 10 L26 22" stroke="#F43F5E" strokeWidth="1.5" strokeDasharray="3 2" />
              <rect x="14" y="8" width="4" height="4" fill="#2563EB" />
            </svg>
            <div className="leading-tight">
              <div className="font-head text-[16px] font-semibold tracking-tight text-ink">LOS/NLOS Lab</div>
              <div className="max-w-[260px] truncate text-[10px] leading-3.5 text-ink-dim">{t('subtitle')}</div>
            </div>
          </div>

          <nav className="order-3 flex w-full flex-wrap gap-1 border-t border-plane2/80 pt-2" aria-label={t('navAria')}>
            {TAB_IDS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (item.id === 'arena') setArenaSubTab('overview');
                  setTab(item.id);
                }}
                className={`flex h-8 shrink-0 items-center gap-1.5 rounded border px-2.5 text-[13px] leading-5 transition-colors duration-75 ease-linear ${
                  tab === item.id
                    ? 'border-accent bg-accent/10 text-ink'
                    : 'border-transparent text-ink-muted hover:border-line hover:bg-plane2 hover:text-ink'
                }`}
              >
                <span className={`font-mono text-label-sm ${tab === item.id ? 'text-[#B4C5FF]' : 'text-ink-dim'}`}>{item.code}</span>
                {t(`tabs.${item.id}`)}
              </button>
            ))}
          </nav>

          <div className="ml-auto flex shrink-0 items-center gap-2.5">
            {/* Переключатель режима Wi-Fi / Симуляция */}
            <div className="flex items-center gap-1.5 rounded border border-line bg-canvas px-2 py-1">
              <span className={`label-sm ${mode === 'real' ? 'text-ink' : 'text-ink-dim'}`}>{t('header.realWifi')}</span>
              <Toggle checked={mode === 'sim'} onChange={switchMode} disabled={modeBusy || !online} ariaLabel={t('header.modeAria')} />
              <span className={`label-sm ${mode === 'sim' ? 'text-ink' : 'text-ink-dim'}`}>{t('header.sim')}</span>
            </div>

            {/* Переключатель языка RU / KZ / EN */}
            <div className="inline-flex rounded border border-line bg-canvas p-0.5" role="group" aria-label={t('langAria')}>
              {LANG_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setLang(opt.value)}
                  className={`h-6 rounded-sm px-1.5 font-mono text-label-sm uppercase transition-colors duration-75 ease-linear ${
                    lang === opt.value
                      ? 'bg-accent text-white'
                      : 'text-ink-muted hover:bg-plane2 hover:text-ink'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="hidden items-center gap-1.5 md:flex">
              <span className={`h-1.5 w-1.5 rounded-full ${online ? 'bg-los' : 'bg-nlos'}`} />
              <span className="label-sm text-ink-muted">{online ? t('header.apiOnline') : t('header.apiOffline')}</span>
            </div>
            <div className="hidden font-mono text-label-md tabular-nums text-ink-muted xl:block">
              {now.toLocaleTimeString(locale, { hour12: false })}
            </div>
          </div>
        </div>

        {/* Строка состояния прибора */}
        <div className="flex flex-wrap gap-x-6 gap-y-1 border-t border-plane2 px-4 py-1.5 xl:px-6">
          {[
            [t('header.pollRate'), telemetry?.paused ? t('header.paused') : `1 ${units.hz}`, telemetry?.paused],
            [t('header.window'), t('header.windowVal', { n: telemetry?.window ?? 10 })],
            [t('header.rssiSource'), source],
            [t('header.wifiLink'), telemetry?.link?.rx_link_mbps != null ? `${telemetry.link.rx_link_mbps} ${units.mbps}` : '—'],
            [t('header.gwRtt'), telemetry?.link?.rtt_ms != null ? `${telemetry.link.rtt_ms.toFixed(1)} ${units.ms}` : '—'],
            [t('header.activeModel'), activeModelTitle],
            [t('header.session'), t('header.sessionVal', { n: telemetry?.stats?.total_samples ?? telemetry?.samples?.length ?? 0 })],
          ].map(([k, v, isPaused]) => (
            <div key={k} className="flex items-center gap-2 label-sm">
              <span className="text-ink-dim">{k}:</span>
              <span className={isPaused ? 'text-nlos' : 'text-ink-soft'}>{v}</span>
            </div>
          ))}
        </div>
      </header>

      {/* ---------- Содержимое ---------- */}
      <main className="flex-1 px-4 py-6 xl:px-8">
        {!online && (
          <div className="mb-6 rounded border border-nlos/50 bg-plane1 px-4 py-3 text-body-md text-ink-soft">
            <span className="label-sm mr-3 text-nlos">{t('header.noBackendTitle')}</span>
            {t('header.noBackendHint')}{' '}
            <code className="text-ink">cd backend && .venv\Scripts\python -m uvicorn app.main:app --port 8000</code>
          </div>
        )}
        {tab === 'live' && (
          <LiveTab telemetry={telemetry} model={model} setModel={setModel} modelsInfo={modelsInfo} notify={notify} refresh={refresh} />
        )}
        {tab === 'arena' && (
          <ArenaTab
            initialSubTab={arenaSubTab}
            model={model}
            setModel={setModel}
            onActivated={handleModelActivated}
            notify={notify}
          />
        )}
        {tab === 'map' && (
          <CoverageTab model={model} setModel={setModel} telemetry={telemetry} modelsInfo={modelsInfo} notify={notify} />
        )}
        {tab === 'csv' && <CsvTab model={model} setModel={setModel} modelsInfo={modelsInfo} notify={notify} />}
        {tab === 'eda' && <EdaTab notify={notify} />}
        {tab === 'contribute' && <ContributeTab telemetry={telemetry} notify={notify} onRetrained={refresh} />}
        {tab === 'team' && <TeamTab onNavigate={navigateTo} />}
      </main>

      <footer className="border-t border-plane2 bg-plane1 px-4 py-2 xl:px-8">
        <div className="flex flex-wrap justify-between gap-2 label-sm text-ink-dim">
          <span>{t('header.footerLeft')}</span>
          <span>PANDAS · SCIKIT-LEARN · SVM · RANDOM FOREST · FASTAPI · REACT</span>
        </div>
      </footer>

      {/* ---------- Уведомления ---------- */}
      <div className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-[360px] max-w-[calc(100vw-2rem)] flex-col gap-2">
        {toasts.map((item) => (
          <div
            key={item.id}
            className={`pointer-events-auto flex gap-3 rounded border bg-canvas px-3 py-2.5 text-body-sm text-ink-soft ${
              { info: 'border-overlay', ok: 'border-los/60', warn: 'border-nlos/60' }[item.tone]
            }`}
          >
            <span className={`mt-1.5 h-1 w-1 shrink-0 rounded-full ${{ info: 'bg-accent', ok: 'bg-los', warn: 'bg-nlos' }[item.tone]}`} />
            <span>{item.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
