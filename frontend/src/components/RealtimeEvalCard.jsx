import { useMemo, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api, COLORS, fmt, MODEL_LABELS, pct } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { axisProps, Card, EmptyState, gridProps, Readout, StatusChip } from './ui.jsx';

export default function RealtimeEvalCard({ telemetry, model, modelsInfo, notify, refresh }) {
  const { t, units } = useI18n();
  const [busy, setBusy] = useState(false);

  const rt = telemetry?.realtime;
  const truth = rt?.truth ?? {};
  const m = rt?.models?.[model] ?? {};
  const log = rt?.log ?? [];

  const activeMeta = modelsInfo?.models?.[model];
  const modelTitle = activeMeta
    ? `${activeMeta.name}${activeMeta.version > 0 ? ` (v${activeMeta.version})` : ''}`
    : MODEL_LABELS[model];

  const setTruth = async (mode, label = null) => {
    setBusy(true);
    try {
      await api.setTruth(mode, label);
      await refresh();
      if (mode === 'manual') {
        notify(t('rt.toastManual', { label }), 'info');
      } else if (mode === 'auto') {
        notify(t('rt.toastAuto'), 'info');
      } else {
        notify(t('rt.toastOff'), 'info');
      }
    } catch (e) {
      notify(e.message, 'warn');
    } finally {
      setBusy(false);
    }
  };

  const resetEval = async () => {
    setBusy(true);
    try {
      await api.resetRealtime();
      await refresh();
      notify(t('rt.toastReset'), 'info');
    } catch (e) {
      notify(e.message, 'warn');
    } finally {
      setBusy(false);
    }
  };

  const confSeries = useMemo(
    () =>
      log.map((row) => {
        const mv = row[model];
        return {
          ts: row.ts,
          rssi: row.rssi,
          confidence: mv ? Number((mv.confidence * 100).toFixed(1)) : null,
          p_nlos: mv?.p_nlos ?? null,
          label: mv?.label ?? null,
          truth: row.truth,
          correct: mv?.correct ?? null,
        };
      }),
    [log, model],
  );

  const last20 = useMemo(() => log.slice(-20).reverse(), [log]);

  const accTone =
    m.accuracy == null ? 'muted' : m.accuracy >= 0.85 ? 'los' : m.accuracy >= 0.65 ? 'accent' : 'nlos';

  const truthBadgeText =
    truth.current === 'LOS'
      ? truth.origin === 'sim'
        ? t('rt.badgeAutoLos')
        : t('rt.badgeManualLos')
      : truth.current === 'NLOS'
        ? truth.origin === 'sim'
          ? t('rt.badgeAutoNlos')
          : t('rt.badgeManualNlos')
        : truth.mode === 'auto' && !truth.auto_available
          ? t('rt.badgeNeedManual')
          : t('rt.badgeOff');

  return (
    <Card
      id={t('rt.cardTitle', { model: modelTitle.toUpperCase() })}
      className="col-span-4 md:col-span-8 xl:col-span-12"
      bodyClass="p-0"
      right={
        <div className="flex items-center gap-2">
          <span className="hidden label-sm text-ink-dim md:inline">
            {t('rt.started', { t: rt?.started_at ?? '--:--:--' })}
          </span>
          <button type="button" className="btn-secondary !h-6 !px-2 !text-label-sm" disabled={busy} onClick={resetEval}>
            {t('rt.resetBtn')}
          </button>
        </div>
      }
    >
      {/* Верхняя полоса живых счётчиков */}
      <div className="grid grid-cols-2 gap-px border-b border-line bg-line md:grid-cols-3 xl:grid-cols-6">
        <div className="bg-plane2 px-3 py-2.5">
          <Readout label={t('rt.kpiTotal')} value={m.n ?? 0} unit={units.win} tone="ink" small />
        </div>
        <div className="bg-plane2 px-3 py-2.5">
          <Readout
            label={t('rt.kpiLos')}
            value={m.n ? `${fmt(m.los_pct, 1)}` : '—'}
            unit={m.n ? `% (${m.n_los})` : ''}
            tone="los"
            small
          />
        </div>
        <div className="bg-plane2 px-3 py-2.5">
          <Readout
            label={t('rt.kpiNlos')}
            value={m.n ? `${fmt(m.nlos_pct, 1)}` : '—'}
            unit={m.n ? `% (${m.n_nlos})` : ''}
            tone="nlos"
            small
          />
        </div>
        <div className="bg-plane2 px-3 py-2.5">
          <Readout
            label={t('rt.kpiConf')}
            value={m.mean_confidence != null ? pct(m.mean_confidence, 1) : '—'}
            unit="%"
            tone="accent"
            small
          />
        </div>
        <div className="bg-plane2 px-3 py-2.5">
          <Readout
            label={t('rt.kpiInfer')}
            value={m.infer_ms_last != null ? fmt(m.infer_ms_last, 2) : '—'}
            unit={m.infer_ms_mean != null ? t('rt.inferMean', { ms: units.ms, avg: fmt(m.infer_ms_mean, 2) }) : units.ms}
            tone="ink"
            small
          />
        </div>
        <div className="bg-plane2 px-3 py-2.5">
          <Readout
            label={t('rt.kpiAcc')}
            value={m.accuracy != null ? pct(m.accuracy, 1) : '—'}
            unit={m.n_eval ? `% (${m.n_correct}/${m.n_eval})` : ''}
            tone={accTone}
            small
          />
        </div>
      </div>

      {/* Панель ручной / автоматической сверки истинного класса */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-plane1 px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="label-sm text-ink-dim">{t('rt.truthLabel')}</span>
          <span
            className={`inline-flex h-5 items-center gap-1.5 rounded-sm border px-2 label-sm ${
              truth.current === 'LOS'
                ? 'border-los/40 bg-los/10 text-los'
                : truth.current === 'NLOS'
                  ? 'border-nlos/40 bg-nlos/10 text-nlos'
                  : 'border-line bg-canvas text-ink-dim'
            }`}
          >
            <span
              className={`h-1 w-1 rounded-full ${
                truth.current === 'LOS' ? 'bg-los' : truth.current === 'NLOS' ? 'bg-nlos' : 'bg-ink-dim'
              }`}
            />
            {truthBadgeText}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => setTruth('manual', 'LOS')}
            className={
              truth.mode === 'manual' && truth.manual_label === 'LOS'
                ? 'btn !h-7 border border-los bg-los/15 !px-2.5 !text-label-sm text-los'
                : 'btn-los !h-7 !px-2.5 !text-label-sm'
            }
          >
            {t('rt.btnRealLos')}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setTruth('manual', 'NLOS')}
            className={
              truth.mode === 'manual' && truth.manual_label === 'NLOS'
                ? 'btn !h-7 border border-nlos bg-nlos/15 !px-2.5 !text-label-sm text-nlos'
                : 'btn-nlos !h-7 !px-2.5 !text-label-sm'
            }
          >
            {t('rt.btnRealNlos')}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setTruth('auto')}
            className={
              truth.mode === 'auto'
                ? 'btn-primary !h-7 !px-2.5 !text-label-sm'
                : 'btn-secondary !h-7 !px-2.5 !text-label-sm'
            }
            title={t('rt.btnAutoTip')}
          >
            {t('rt.btnAuto')}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setTruth('off')}
            className={
              truth.mode === 'off'
                ? 'btn !h-7 border border-overlay bg-plane2 !px-2.5 !text-label-sm text-ink'
                : 'btn-secondary !h-7 !px-2.5 !text-label-sm'
            }
          >
            {t('rt.btnOff')}
          </button>
        </div>
      </div>

      {/* Основное содержимое: скользящий график уверенности + журнал последних 20 предсказаний */}
      <div className="grid grid-cols-1 gap-px bg-line xl:grid-cols-12">
        {/* График уверенности */}
        <div className="bg-plane2 p-4 xl:col-span-5">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="label-sm text-ink-muted">{t('rt.chartTitle')}</span>
            <span className="flex items-center gap-3 label-sm text-ink-dim">
              <span className="flex items-center gap-1">
                <span className="h-1.5 w-1.5 rounded-full bg-los" />{t('common.correct')}
              </span>
              <span className="flex items-center gap-1">
                <span className="h-1.5 w-1.5 rounded-full bg-nlos" />{t('common.error')}
              </span>
            </span>
          </div>
          <div className="h-[290px] rounded border border-line bg-canvas px-1 py-2">
            {confSeries.length < 2 ? (
              <div className="h-full p-2">
                <EmptyState>{t('rt.emptyChart')}</EmptyState>
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={confSeries} margin={{ top: 10, right: 20, bottom: 4, left: 0 }}>
                  <CartesianGrid {...gridProps} />
                  <XAxis dataKey="ts" {...axisProps} minTickGap={48} padding={{ left: 4, right: 8 }} />
                  <YAxis {...axisProps} domain={[50, 100]} ticks={[50, 60, 70, 80, 90, 100]} width={38} tickFormatter={(v) => `${v}%`} />
                  <ReferenceLine y={70} stroke={COLORS.overlay} strokeDasharray="3 3" strokeWidth={1} />
                  <Tooltip
                    cursor={{ stroke: COLORS.overlay, strokeWidth: 1 }}
                    isAnimationActive={false}
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const d = payload[0].payload;
                      return (
                        <div className="rounded border border-overlay bg-canvas px-3 py-2 font-mono text-label-md tabular-nums">
                          <div className="mb-1 text-ink-dim">{d.ts} · RSSI {fmt(d.rssi, 1)} dBm</div>
                          <div className="flex justify-between gap-4">
                            <span className="text-ink-muted">{t('rt.tipPred')}</span>
                            <span className={d.label === 'LOS' ? 'text-los' : 'text-nlos'}>{d.label}</span>
                          </div>
                          <div className="flex justify-between gap-4">
                            <span className="text-ink-muted">{t('rt.tipConf')}</span>
                            <span className="text-ink">{fmt(d.confidence, 1)} %</span>
                          </div>
                          <div className="flex justify-between gap-4">
                            <span className="text-ink-muted">p_nlos</span>
                            <span className="text-ink-soft">{fmt(d.p_nlos, 3)}</span>
                          </div>
                          {d.truth && (
                            <div className="mt-1 flex justify-between gap-4 border-t border-line pt-1">
                              <span className="text-ink-muted">{t('rt.tipFact', { v: d.truth })}</span>
                              <span className={d.correct ? 'text-los' : 'text-nlos'}>
                                {d.correct ? t('common.correct') : t('common.error')}
                              </span>
                            </div>
                          )}
                        </div>
                      );
                    }}
                  />
                  <Line
                    type="linear"
                    dataKey="confidence"
                    name={t('rt.tipConf')}
                    stroke={COLORS.accent}
                    strokeWidth={1.5}
                    isAnimationActive={false}
                    dot={(props) => {
                      const { cx, cy, payload, index } = props;
                      if (cx == null || cy == null || payload.correct === null) return null;
                      return (
                        <circle
                          key={`dot-${index}`}
                          cx={cx}
                          cy={cy}
                          r={payload.correct ? 2 : 3.5}
                          fill={payload.correct ? COLORS.los : COLORS.nlos}
                        />
                      );
                    }}
                  />
                </LineChart>
              </ResponsiveContainer>
            )}
          </div>
          <div className="mt-2 flex flex-wrap justify-between gap-2 label-sm text-ink-dim">
            <span>{t('rt.dashedThreshold')}</span>
            {m.n_eval > 0 && (
              <span>
                PRECISION: {m.precision != null ? `${pct(m.precision, 1)}%` : '—'} · RECALL:{' '}
                {m.recall != null ? `${pct(m.recall, 1)}%` : '—'}
              </span>
            )}
          </div>
        </div>

        {/* Журнал последних 20 предсказаний */}
        <div className="bg-plane2 xl:col-span-7">
          <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
            <span className="label-sm text-ink-muted">{t('rt.logTitle')}</span>
            <span className="label-sm text-ink-dim">{t('rt.logCount', { n: last20.length })}</span>
          </div>
          {last20.length === 0 ? (
            <div className="p-4">
              <EmptyState>{t('rt.emptyLog')}</EmptyState>
            </div>
          ) : (
            <div className="max-h-[324px] overflow-auto">
              <table className="w-full whitespace-nowrap text-label-md">
                <thead className="sticky top-0 bg-plane1">
                  <tr className="border-b border-line text-left text-ink-dim">
                    <th className="px-3 py-2 font-normal">{t('rt.colTime')}</th>
                    <th className="px-3 py-2 text-right font-normal">RSSI, dBm</th>
                    <th className="px-3 py-2 font-normal">{t('rt.colPred')}</th>
                    <th className="px-3 py-2 text-right font-normal">p_nlos</th>
                    <th className="px-3 py-2 text-right font-normal">{t('rt.colConf')}</th>
                    <th className="px-3 py-2 text-right font-normal">{t('rt.colInfer', { ms: units.ms })}</th>
                    <th className="px-3 py-2 text-right font-normal">{t('rt.colCheck')}</th>
                  </tr>
                </thead>
                <tbody>
                  {last20.map((row) => {
                    const mv = row[model];
                    const isErr = mv?.correct === false;
                    return (
                      <tr
                        key={row.seq}
                        className={`border-b border-line/50 last:border-0 ${isErr ? 'bg-nlos/10' : ''}`}
                      >
                        <td className="px-3 py-1.5 text-ink-muted">{row.ts}</td>
                        <td className="px-3 py-1.5 text-right text-ink">{fmt(row.rssi, 1)}</td>
                        <td className="px-3 py-1.5">
                          <StatusChip label={mv?.label} />
                        </td>
                        <td className="px-3 py-1.5 text-right text-ink-soft">{fmt(mv?.p_nlos, 3)}</td>
                        <td className="px-3 py-1.5 text-right text-ink">{mv ? `${pct(mv.confidence, 1)}%` : '—'}</td>
                        <td className="px-3 py-1.5 text-right text-ink-dim">{fmt(mv?.infer_ms, 2)}</td>
                        <td className="px-3 py-1.5 text-right">
                          {mv?.correct === true ? (
                            <span className="inline-flex h-5 items-center rounded-sm border border-los/40 bg-los/10 px-1.5 label-sm text-los">
                              {t('common.correct')}
                            </span>
                          ) : mv?.correct === false ? (
                            <span className="inline-flex h-5 items-center rounded-sm border border-nlos/40 bg-nlos/10 px-1.5 label-sm text-nlos">
                              {t('rt.errWithTruth', { truth: row.truth })}
                            </span>
                          ) : (
                            <span className="label-sm text-ink-dim">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
