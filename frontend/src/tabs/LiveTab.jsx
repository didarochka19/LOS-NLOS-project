import { useMemo, useState } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, COLORS, fmt, MODEL_LABELS, pct } from '../api.js';
import {
  axisProps,
  Card,
  ChartTooltip,
  EmptyState,
  gridProps,
  Grid,
  Notice,
  PageHead,
  Readout,
  Segmented,
  StatusChip,
} from '../components/ui.jsx';
import { useI18n } from '../i18n.jsx';
import RealtimeEvalCard from '../components/RealtimeEvalCard.jsx';

const MODEL_OPTIONS = [
  { value: 'rf', label: 'Random Forest' },
  { value: 'svm', label: 'SVM' },
];

/** Разбивает ряд RSSI на сегменты LOS (сплошной) и NLOS (пунктир) с общими граничными точками. */
function buildSeries(samples, model) {
  let prev = null;
  return samples.map((s) => {
    const label = s.verdict?.[model]?.label ?? prev ?? 'LOS';
    const row = {
      ts: s.ts,
      rssi: s.rssi,
      std: s.std,
      rate: s.rate,
      rtt_ms: s.rtt_ms,
      rx_kbps: s.rx_kbps,
      label,
      rssi_los: null,
      rssi_nlos: null,
    };
    if (label === 'LOS') row.rssi_los = s.rssi;
    else row.rssi_nlos = s.rssi;
    if (prev && prev !== label) {
      if (prev === 'LOS') row.rssi_los = s.rssi;
      else row.rssi_nlos = s.rssi;
    }
    prev = label;
    return row;
  });
}

function fmtDuration(sec) {
  const s = Math.max(0, Math.floor(sec ?? 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`;
}

function fmtRateKbps(kbps, units) {
  if (kbps === null || kbps === undefined || Number.isNaN(kbps)) return { val: '—', unit: '' };
  if (kbps >= 1000) return { val: (kbps / 1000).toFixed(2), unit: units.mbps };
  return { val: kbps.toFixed(0), unit: units.kbps };
}

function fmtSpeedText(obj) {
  return obj.unit ? `${obj.val} ${obj.unit}` : '—';
}

const rssiDomain = [(min) => Math.floor((min - 4) / 10) * 10, (max) => Math.min(-10, Math.ceil((max + 4) / 10) * 10)];

function StatRow({ label, value, tone = 'text-ink-soft' }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-line/50 py-1.5 last:border-0">
      <span className="font-body text-body-sm text-ink-dim">{label}</span>
      <span className={`font-mono text-label-md tabular-nums ${tone}`}>{value}</span>
    </div>
  );
}

export default function LiveTab({ telemetry, model, setModel, modelsInfo, notify, refresh }) {
  const { t, units, features, verdictText, translateBand } = useI18n();
  const [busy, setBusy] = useState(null);
  const [probing, setProbing] = useState(false);

  const samples = telemetry?.samples ?? [];
  const current = telemetry?.current;
  const verdict = current?.verdict?.[model];
  const other = model === 'rf' ? 'svm' : 'rf';
  const otherVerdict = current?.verdict?.[other];
  const mode = telemetry?.mode ?? 'sim';
  const paused = Boolean(telemetry?.paused);
  const adapter = telemetry?.adapter ?? {};
  const link = telemetry?.link ?? {};
  const stats = telemetry?.stats;
  const mStats = stats?.models?.[model];
  const events = telemetry?.events?.[model] ?? [];

  const series = useMemo(() => buildSeries(samples, model), [samples, model]);
  const hasRtt = useMemo(() => series.some((s) => s.rtt_ms !== null && s.rtt_ms !== undefined), [series]);

  const rawBand = mode === 'real' && !telemetry?.fallback ? adapter.band ?? '—' : `2.4 ${units.ghz}`;
  const band = translateBand(rawBand);
  const chPart = adapter.channel && mode === 'real' ? ` · ${t('live.chShort')} ${adapter.channel}` : '';
  const rxId = t('live.cardRx', { prefix: mode === 'sim' ? 'SIM' : 'RX', band, ch: chPart });

  const rxSpeed = fmtRateKbps(current?.rx_kbps ?? link.rx_kbps, units);
  const txSpeed = fmtRateKbps(current?.tx_kbps ?? link.tx_kbps, units);
  const displayLinkRate = link.rx_link_mbps ?? current?.rate;
  const adapterError = adapter.location_blocked ? t('live.locationHint') : adapter.error;

  const save = async (label) => {
    setBusy(label);
    try {
      const r = await api.saveWindow(label);
      notify(t('toast.savedWindow', { label, n: r.n_user }), 'ok');
    } catch (e) {
      notify(e.message, 'warn');
    } finally {
      setBusy(null);
    }
  };

  const simulate = async (scenario) => {
    try {
      await api.setScenario(scenario);
      await refresh();
      notify(scenario === 'los' ? t('toast.simLos') : t('toast.simNlos'), 'info');
    } catch (e) {
      notify(e.message, 'warn');
    }
  };

  const togglePause = async () => {
    try {
      await api.setPaused(!paused);
      await refresh();
      notify(!paused ? t('toast.paused') : t('toast.resumed'), 'info');
    } catch (e) {
      notify(e.message, 'warn');
    }
  };

  const resetSession = async () => {
    try {
      await api.resetTelemetry();
      await refresh();
      notify(t('toast.reset'), 'info');
    } catch (e) {
      notify(e.message, 'warn');
    }
  };

  const probeAdapter = async () => {
    setProbing(true);
    try {
      const r = await api.probeWifi(true);
      await refresh();
      if (r.adapter?.ok) {
        notify(t('toast.probeOk', { ssid: r.adapter.ssid ?? t('toast.connected'), rssi: r.adapter.rssi }), 'ok');
      } else {
        notify(r.adapter?.location_blocked ? t('live.locationHint') : (r.adapter?.error ?? t('toast.probeFail')), 'warn');
      }
    } catch (e) {
      notify(e.message, 'warn');
    } finally {
      setProbing(false);
    }
  };

  const confColor = verdict?.label === 'NLOS' ? 'bg-nlos' : 'bg-los';
  const losPct = mStats?.los_pct ?? 0;
  const nlosPct = mStats?.nlos_pct ?? 0;

  return (
    <>
      <PageHead
        code={t('live.code')}
        title={t('live.title')}
        desc={t('live.desc')}
        right={
          <>
            <button type="button" className={paused ? 'btn-primary' : 'btn-secondary'} onClick={togglePause}>
              {paused ? t('live.resume') : t('live.pause')}
            </button>
            <button type="button" className="btn-secondary" onClick={resetSession}>
              {t('live.reset')}
            </button>
            {api.isStatic ? (
              <button type="button" className="btn-secondary" onClick={() => api.downloadTelemetry()}>
                {t('live.exportCsv')}
              </button>
            ) : (
              <a className="btn-secondary" href={api.telemetryExportUrl} download>
                {t('live.exportCsv')}
              </a>
            )}
          </>
        }
      />

      {mode === 'real' && telemetry?.fallback && (
        <div className="mb-6">
          <Notice tone="warn">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <span className="label-sm mr-2 text-nlos">{t('live.rssiBlockedTag')}</span>
                {adapterError ?? t('toast.probeFail')}{' '}
                <span className="text-ink-muted">
                  {t('live.rssiBlockedTail', {
                    rate: fmt(link.rx_link_mbps, 1),
                    mbps: units.mbps,
                    rtt: fmt(link.rtt_ms, 1),
                    ms: units.ms,
                  })}
                </span>
              </div>
              <button type="button" className="btn-secondary shrink-0" disabled={probing} onClick={probeAdapter}>
                {probing ? t('live.checking') : t('live.checkWifi')}
              </button>
            </div>
          </Notice>
        </div>
      )}

      <Grid>
        {/* ----------- Левая колонка: графики + статистика сессии + журнал ----------- */}
        <div className="col-span-4 flex flex-col gap-4 md:col-span-8 xl:col-span-8 xl:gap-6">
          <Card
            id={rxId}
            right={
              <>
                {paused && <span className="label-sm text-nlos">{t('header.paused')}</span>}
                <span className="flex items-center gap-1.5 label-sm text-ink-muted">
                  <svg width="18" height="6"><line x1="0" y1="3" x2="18" y2="3" stroke={COLORS.los} strokeWidth="1" /></svg>LOS
                </span>
                <span className="flex items-center gap-1.5 label-sm text-ink-muted">
                  <svg width="18" height="6"><line x1="0" y1="3" x2="18" y2="3" stroke={COLORS.nlos} strokeWidth="1" strokeDasharray="4 3" /></svg>NLOS
                </span>
              </>
            }
            bodyClass="p-0"
          >
            {/* Верхняя полоса реальных мгновенных показателей */}
            <div className="grid grid-cols-2 gap-px border-b border-line bg-line md:grid-cols-3 xl:grid-cols-6">
              {[
                [t('live.kpiRssi'), fmt(current?.rssi, 1), 'dBm', verdict?.label === 'NLOS' ? 'nlos' : verdict ? 'los' : 'ink'],
                [t('live.kpiStd'), fmt(current?.std, 2), 'dB', 'accent'],
                [t('live.kpiLink'), fmt(displayLinkRate, 0), units.mbps, 'ink'],
                [t('live.kpiRtt'), fmt(current?.rtt_ms ?? link.rtt_ms, 1), units.ms, 'ink'],
                [t('live.kpiRx'), rxSpeed.val, rxSpeed.unit, 'muted'],
                [t('live.kpiSession'), stats?.total_samples ?? samples.length, units.smpl, 'muted'],
              ].map(([l, v, u, tone]) => (
                <div key={l} className="bg-plane2 px-3 py-2.5">
                  <Readout label={l} value={v} unit={u} tone={tone} small />
                </div>
              ))}
            </div>

            {/* График 1: RSSI */}
            <div className="p-4">
              <div className="mb-2 flex items-center justify-between">
                <span className="label-sm text-ink-muted">{t('live.chartRssi')}</span>
                <span className="label-sm text-ink-dim">{t('live.timeAxis')}</span>
              </div>
              <div className="h-[250px] rounded border border-line bg-canvas px-1 py-2">
                {series.length < 2 ? (
                  <div className="h-full p-3"><EmptyState>{t('live.waitingSamples')}</EmptyState></div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={series} margin={{ top: 8, right: 30, bottom: 4, left: 0 }}>
                      <CartesianGrid {...gridProps} />
                      <XAxis dataKey="ts" {...axisProps} minTickGap={52} padding={{ left: 4, right: 8 }} />
                      <YAxis {...axisProps} domain={rssiDomain} width={44} allowDecimals={false} />
                      <Tooltip
                        content={<ChartTooltip formatter={(v) => `${fmt(v, 1)} dBm`} />}
                        cursor={{ stroke: COLORS.overlay, strokeWidth: 1 }}
                        isAnimationActive={false}
                      />
                      <Line name="RSSI · LOS" type="linear" dataKey="rssi_los" stroke={COLORS.los} strokeWidth={1} dot={false} isAnimationActive={false} connectNulls={false} />
                      <Line name="RSSI · NLOS" type="linear" dataKey="rssi_nlos" stroke={COLORS.nlos} strokeWidth={1} strokeDasharray="4 3" dot={false} isAnimationActive={false} connectNulls={false} />
                    </LineChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>

            {/* График 2: Скользящее σ */}
            <div className="border-t border-line p-4">
              <div className="mb-2 flex items-center justify-between">
                <span className="label-sm text-ink-muted">{t('live.chartStd', { n: telemetry?.window ?? 10 })}</span>
                <span className="flex items-center gap-1.5 label-sm text-ink-dim">
                  <svg width="18" height="6"><line x1="0" y1="3" x2="18" y2="3" stroke={COLORS.accent} strokeWidth="1" /></svg>σ
                </span>
              </div>
              <div className="h-[135px] rounded border border-line bg-canvas px-1 py-2">
                {series.length >= 2 && (
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={series} margin={{ top: 8, right: 30, bottom: 4, left: 0 }}>
                      <CartesianGrid {...gridProps} />
                      <XAxis dataKey="ts" {...axisProps} minTickGap={52} padding={{ left: 4, right: 8 }} />
                      <YAxis {...axisProps} width={44} domain={[0, (max) => Math.max(4, Math.ceil(max + 1))]} allowDecimals={false} />
                      <Tooltip content={<ChartTooltip formatter={(v) => `${fmt(v, 2)} dB`} />} cursor={{ stroke: COLORS.overlay, strokeWidth: 1 }} isAnimationActive={false} />
                      <Line name="σ RSSI" type="linear" dataKey="std" stroke={COLORS.accent} strokeWidth={1} dot={false} isAnimationActive={false} />
                    </LineChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>

            {/* График 3: Реальная задержка RTT до Wi-Fi шлюза */}
            <div className="border-t border-line p-4">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <span className="label-sm text-ink-muted">
                  {t('live.chartRtt')}{link.gateway ? ` · ${link.gateway}` : ''}
                </span>
                <span className="flex items-center gap-3 label-sm text-ink-dim">
                  {stats?.rtt?.jitter != null && <span>{t('live.jitter', { v: fmt(stats.rtt.jitter, 1) })}</span>}
                  <span className="flex items-center gap-1.5">
                    <svg width="18" height="6"><line x1="0" y1="3" x2="18" y2="3" stroke="#B4C5FF" strokeWidth="1" /></svg>RTT
                  </span>
                </span>
              </div>
              <div className="h-[130px] rounded border border-line bg-canvas px-1 py-2">
                {!hasRtt ? (
                  <div className="h-full p-2"><EmptyState>{t('live.noRtt')}</EmptyState></div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={series} margin={{ top: 8, right: 30, bottom: 4, left: 0 }}>
                      <CartesianGrid {...gridProps} />
                      <XAxis dataKey="ts" {...axisProps} minTickGap={52} padding={{ left: 4, right: 8 }} />
                      <YAxis {...axisProps} width={44} domain={[0, (max) => Math.max(10, Math.ceil(max * 1.15))]} allowDecimals={false} />
                      <Tooltip content={<ChartTooltip formatter={(v) => `${fmt(v, 1)} ${units.ms}`} />} cursor={{ stroke: COLORS.overlay, strokeWidth: 1 }} isAnimationActive={false} />
                      <Line name={t('live.rttTooltip')} type="linear" dataKey="rtt_ms" stroke="#B4C5FF" strokeWidth={1} dot={false} isAnimationActive={false} connectNulls={false} />
                    </LineChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>
          </Card>

          {/* Карточка реальной статистики за всю сессию */}
          <Card
            id={t('live.cardStats')}
            right={
              <span className="label-sm text-ink-dim">
                {t('live.durationN', { dur: fmtDuration(stats?.duration_sec), n: stats?.total_samples ?? 0 })}
              </span>
            }
            bodyClass="p-0"
          >
            <div className="p-4">
              <div className="mb-1.5 flex items-center justify-between label-sm">
                <span className="text-los">
                  LOS: {fmt(losPct, 1)}% ({mStats?.n_los ?? 0})
                </span>
                <span className="text-ink-dim">
                  {t('live.channelDist', { model: MODEL_LABELS[model].toUpperCase() })}
                </span>
                <span className="text-nlos">
                  NLOS: {fmt(nlosPct, 1)}% ({mStats?.n_nlos ?? 0})
                </span>
              </div>
              <div className="flex h-2 overflow-hidden rounded-sm border border-line bg-canvas">
                <div className="h-full bg-los" style={{ width: `${losPct}%` }} />
                <div className="h-full bg-nlos" style={{ width: `${nlosPct}%` }} />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-px border-t border-line bg-line md:grid-cols-3">
              <div className="bg-plane2 px-4 py-3">
                <div className="label-sm mb-2 text-ink-muted">{t('live.secRssi')}</div>
                <StatRow label={t('live.mean')} value={stats?.rssi ? `${fmt(stats.rssi.mean, 2)} dBm` : '—'} />
                <StatRow label={t('live.median')} value={stats?.rssi ? `${fmt(stats.rssi.median, 2)} dBm` : '—'} />
                <StatRow label={t('live.minMax')} value={stats?.rssi ? `${fmt(stats.rssi.min, 0)} / ${fmt(stats.rssi.max, 0)} dBm` : '—'} />
                <StatRow
                  label={t('live.sessionStd')}
                  value={stats?.rssi && stats?.std_rolling ? `${fmt(stats.rssi.std, 2)} / ${fmt(stats.std_rolling.p95, 2)} dB` : '—'}
                />
              </div>

              <div className="bg-plane2 px-4 py-3">
                <div className="label-sm mb-2 text-ink-muted">{t('live.secNet')}</div>
                <StatRow
                  label={t('live.rttMeanMax')}
                  value={stats?.rtt?.mean != null ? `${fmt(stats.rtt.mean, 1)} / ${fmt(stats.rtt.max, 1)} ${units.ms}` : '—'}
                />
                <StatRow
                  label={t('live.jitterLoss')}
                  value={stats?.rtt?.sent ? `${fmt(stats.rtt.jitter, 1)} ${units.ms} / ${fmt(stats.rtt.loss_pct, 1)}%` : '—'}
                  tone={stats?.rtt?.loss_pct > 5 ? 'text-nlos' : 'text-ink-soft'}
                />
                <StatRow
                  label={t('live.trafficRxTx')}
                  value={`${fmtSpeedText(rxSpeed)} / ${fmtSpeedText(txSpeed)}`}
                />
                <StatRow
                  label={t('live.volumeRxTx')}
                  value={stats?.traffic?.rx_total_mb != null ? `${fmt(stats.traffic.rx_total_mb, 2)} / ${fmt(stats.traffic.tx_total_mb, 2)} ${units.mb}` : '—'}
                />
              </div>

              <div className="bg-plane2 px-4 py-3">
                <div className="label-sm mb-2 text-ink-muted">{t('live.secClf', { model: MODEL_LABELS[model].toUpperCase() })}</div>
                <StatRow label={t('live.meanConf')} value={mStats?.mean_confidence != null ? `${pct(mStats.mean_confidence, 1)} %` : '—'} />
                <StatRow
                  label={t('live.agreement')}
                  value={stats?.model_agreement_pct != null ? `${fmt(stats.model_agreement_pct, 1)} %` : '—'}
                  tone={stats?.model_agreement_pct != null && stats.model_agreement_pct >= 85 ? 'text-los' : 'text-ink-soft'}
                />
                <StatRow label={t('live.transitions')} value={mStats?.transitions ?? 0} />
                <StatRow
                  label={t('live.pingsSentLost')}
                  value={`${stats?.rtt?.sent ?? 0} / ${stats?.rtt?.lost ?? 0}`}
                />
              </div>
            </div>
          </Card>

          {/* Журнал смены состояний за всю сессию */}
          <Card
            id={t('live.cardLog')}
            right={<span className="label-sm text-ink-dim">{t('live.logRight', { model: MODEL_LABELS[model].toUpperCase(), n: events.length })}</span>}
            bodyClass="p-0"
          >
            {events.length === 0 ? (
              <div className="p-4"><EmptyState>{t('live.noEvents')}</EmptyState></div>
            ) : (
              <div className="max-h-[260px] overflow-auto">
                <table className="w-full text-label-md">
                  <thead className="sticky top-0 bg-plane1">
                    <tr className="border-b border-line text-left text-ink-dim">
                      <th className="px-4 py-2 font-normal">{t('live.colTime')}</th>
                      <th className="px-4 py-2 font-normal">{t('live.colEvent')}</th>
                      <th className="px-4 py-2 text-right font-normal">RSSI, dBm</th>
                      <th className="px-4 py-2 text-right font-normal">σ, dB</th>
                      <th className="px-4 py-2 text-right font-normal">RTT, {units.ms}</th>
                      <th className="px-4 py-2 text-right font-normal">{t('live.colConf')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {events.map((e, i) => (
                      <tr key={`${e.seq}-${i}`} className="border-b border-line/50 last:border-0">
                        <td className="px-4 py-2 text-ink-muted">{e.ts}</td>
                        <td className="px-4 py-2">
                          <div className="flex items-center gap-3">
                            <StatusChip label={e.label} />
                            <span className="font-body text-body-sm text-ink-muted">
                              {e.first ? t('live.evStart') : e.label === 'NLOS' ? t('live.evToNlos') : t('live.evToLos')}
                            </span>
                          </div>
                        </td>
                        <td className="px-4 py-2 text-right text-ink">{fmt(e.rssi, 1)}</td>
                        <td className="px-4 py-2 text-right text-ink-soft">{fmt(e.std, 2)}</td>
                        <td className="px-4 py-2 text-right text-ink-soft">{e.rtt_ms != null ? fmt(e.rtt_ms, 1) : '—'}</td>
                        <td className="px-4 py-2 text-right text-ink">{pct(e.conf)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>

        {/* ----------- Правая колонка: вердикт, признаки, симулятор, адаптер ----------- */}
        <div className="col-span-4 flex flex-col gap-4 md:col-span-8 xl:col-span-4 xl:gap-6">
          <Card id={t('live.cardVerdict')} right={<span className="label-sm text-ink-dim">{current?.ts ?? '--:--:--'}</span>}>
            <div className="label-sm text-ink-dim">{t('live.channelState')}</div>
            <div className="mt-2 min-h-[36px]">
              {verdict ? <StatusChip label={verdict.label} text={verdictText(verdict.label)} size="lg" /> : <StatusChip />}
            </div>

            <div className="mt-5 flex items-end justify-between">
              <div>
                <div className="label-sm text-ink-dim">{t('live.confidence')}</div>
                <div className="mt-1 flex items-baseline gap-1 font-mono tabular-nums">
                  <span className={`text-[48px] font-medium leading-[56px] ${verdict?.label === 'NLOS' ? 'text-nlos' : verdict ? 'text-los' : 'text-ink-dim'}`}>
                    {verdict ? pct(verdict.confidence) : '—'}
                  </span>
                  <span className="text-label-lg text-ink-dim">%</span>
                </div>
              </div>
              <div className="text-right">
                <div className="label-sm text-ink-dim">{t('live.probNlos')}</div>
                <div className="mt-1 font-mono text-label-lg tabular-nums text-ink">{verdict ? fmt(verdict.p_nlos, 3) : '—'}</div>
              </div>
            </div>
            <div className="relative mt-3 h-2 rounded-sm border border-line bg-canvas">
              <div className={`h-full ${confColor}`} style={{ width: `${(verdict?.confidence ?? 0) * 100}%` }} />
              <div className="absolute left-1/2 top-[-3px] h-[12px] w-px bg-overlay" />
            </div>
            <div className="mt-1 flex justify-between label-sm text-ink-dim">
              <span>0</span><span>50</span><span>100 %</span>
            </div>

            <div className="mt-5 flex items-center justify-between gap-3">
              <span className="label-sm text-ink-dim">{t('live.activeModel')}</span>
              <Segmented value={model} onChange={setModel} options={MODEL_OPTIONS} size="sm" />
            </div>
            <div className="mt-3 flex items-center justify-between rounded border border-line bg-plane1 px-3 py-2">
              <span className="text-body-sm text-ink-muted">{t('live.secondModel', { model: MODEL_LABELS[other] })}</span>
              {otherVerdict ? (
                <span className="flex items-center gap-2">
                  <StatusChip label={otherVerdict.label} />
                  <span className="font-mono text-label-md tabular-nums text-ink">{pct(otherVerdict.confidence)}%</span>
                </span>
              ) : (
                <span className="font-mono text-label-md text-ink-dim">—</span>
              )}
            </div>
          </Card>

          <Card id={t('live.cardFeatures')} right={<span className="label-sm text-ink-dim">N = {current?.n_window ?? 0}</span>} bodyClass="p-0">
            <table className="w-full text-label-md">
              <thead>
                <tr className="border-b border-line text-left text-ink-dim">
                  <th className="px-4 py-2 font-normal">{t('live.colFeature')}</th>
                  <th className="px-4 py-2 text-right font-normal">{t('live.colValue')}</th>
                  <th className="w-16 px-4 py-2 font-normal">{t('live.colUnit')}</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(features).map(([k, meta]) => (
                  <tr key={k} className="border-b border-line/50 last:border-0">
                    <td className="px-4 py-1.5">
                      <div className="text-ink-soft">{k}</div>
                      <div className="font-body text-body-sm text-ink-dim">{meta.label}</div>
                    </td>
                    <td className="px-4 py-1.5 text-right text-label-lg text-ink">{fmt(current?.features?.[k], 2)}</td>
                    <td className="px-4 py-1.5 text-ink-dim">{meta.unit}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="border-t border-line p-4">
              <div className="label-sm mb-2 text-ink-dim">{t('live.labeling')}</div>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" className="btn-los" disabled={!!busy || !current} onClick={() => save('LOS')}>
                  {busy === 'LOS' ? t('live.saving') : t('live.saveLos')}
                </button>
                <button type="button" className="btn-nlos" disabled={!!busy || !current} onClick={() => save('NLOS')}>
                  {busy === 'NLOS' ? t('live.saving') : t('live.saveNlos')}
                </button>
              </div>
              <p className="mt-2 text-body-sm text-ink-dim">{t('live.saveHint')}</p>
            </div>
          </Card>

          <Card
            id={t('live.cardSim')}
            right={<span className={`label-sm ${mode === 'sim' ? 'text-[#B4C5FF]' : 'text-ink-dim'}`}>{mode === 'sim' ? t('live.active') : t('live.disabled')}</span>}
          >
            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                disabled={mode !== 'sim'}
                onClick={() => simulate('los')}
                className={telemetry?.scenario === 'los' && mode === 'sim' ? 'btn-primary' : 'btn-secondary'}
              >
                {t('live.btnSimLos')}
              </button>
              <button
                type="button"
                disabled={mode !== 'sim'}
                onClick={() => simulate('nlos')}
                className={telemetry?.scenario === 'nlos' && mode === 'sim' ? 'btn-primary' : 'btn-secondary'}
              >
                {t('live.btnSimNlos')}
              </button>
            </div>
            <p className="mt-3 text-body-sm text-ink-dim">
              {mode === 'sim' ? t('live.simHintOn') : t('live.simHintOff')}
            </p>
          </Card>

          <Card
            id={t('live.cardAdapter')}
            plane={1}
            right={
              <span className={`label-sm ${link.wifi_up ? 'text-los' : 'text-ink-dim'}`}>
                {link.wifi_up ? t('live.adapterUp') : t('live.adapterDown')}
              </span>
            }
            bodyClass="p-0"
          >
            <dl className="text-label-md">
              {[
                ['RSSI (NETSH)', adapter.ok ? t('live.rssiAvailable') : adapter.location_blocked ? t('live.rssiNeedLoc') : t('common.noData'), adapter.ok ? 'text-los' : 'text-nlos'],
                [t('live.rowAdapter'), link.adapter_name ?? adapter.interface ?? '—'],
                [t('live.rowHardware'), link.adapter_desc ?? '—'],
                [t('live.rowMac'), link.mac ?? '—'],
                [t('live.rowPhysLink'), link.rx_link_mbps != null ? `${fmt(link.rx_link_mbps, 1)} / ${fmt(link.tx_link_mbps, 1)} ${units.mbps}` : '—'],
                [t('live.rowGwRtt'), link.gateway ? `${link.gateway} · ${link.rtt_ms != null ? `${fmt(link.rtt_ms, 1)} ${units.ms}` : t('live.timeout')}` : '—'],
                [t('live.rowTraffic'), `${fmtSpeedText(rxSpeed)} / ${fmtSpeedText(txSpeed)}`],
                [t('live.rowErrors'), `${link.rx_errors ?? 0} / ${link.tx_errors ?? 0}`],
                ['SSID', adapter.ssid ?? '—'],
                [t('live.rowChanBand'), adapter.channel || adapter.band ? `${adapter.channel ?? '—'} / ${translateBand(adapter.band)}` : '—'],
                [t('live.rowSignalPct'), adapter.signal_percent != null ? `${adapter.signal_percent} %` : '—'],
              ].map(([k, v, cls]) => (
                <div key={k} className="flex justify-between gap-3 border-b border-plane2 px-4 py-1.5 last:border-0">
                  <dt className="shrink-0 text-ink-dim">{k}</dt>
                  <dd className={`truncate text-right ${cls ?? 'text-ink-soft'}`} title={String(v)}>{v}</dd>
                </div>
              ))}
            </dl>
            <div className="border-t border-plane2 p-4">
              {!adapter.ok && adapterError && (
                <p className="mb-3 text-body-sm text-ink-dim">{adapterError}</p>
              )}
              <button type="button" className="btn-secondary w-full" disabled={probing} onClick={probeAdapter}>
                {probing ? t('live.checkingAdapter') : t('live.checkAdapter')}
              </button>
            </div>
          </Card>
        </div>
        <RealtimeEvalCard
          telemetry={telemetry}
          model={model}
          modelsInfo={modelsInfo}
          notify={notify}
          refresh={refresh}
        />
      </Grid>
    </>
  );
}
