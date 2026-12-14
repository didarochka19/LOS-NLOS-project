import { useCallback, useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import { api, COLORS, fmt, pct } from '../api.js';
import {
  axisProps,
  Card,
  ChartTooltip,
  ConfusionMatrix,
  EmptyState,
  gridProps,
  Grid,
  PageHead,
  Segmented,
} from '../components/ui.jsx';
import TuningPanel from '../components/TuningPanel.jsx';
import { useI18n } from '../i18n.jsx';

const RF_COLOR = '#94A3B8';

export default function ArenaTab({ initialSubTab = 'overview', onActivated, notify }) {
  const { t, units, features } = useI18n();
  const [subTab, setSubTab] = useState(initialSubTab);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [training, setTraining] = useState(false);

  const subTabs = [
    { value: 'overview', label: t('arena.subOverview') },
    { value: 'tuning', label: t('arena.subTuning') },
  ];

  const loadMetrics = useCallback(() => {
    api.metrics().then(setData).catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    loadMetrics();
  }, [loadMetrics]);

  const retrain = async () => {
    setTraining(true);
    try {
      const r = await api.retrain();
      const fresh = await api.metrics();
      setData(fresh);
      notify(t('toast.retrained', { total: r.dataset.n_total, user: r.dataset.n_user }), 'ok');
    } catch (e) {
      notify(e.message, 'warn');
    } finally {
      setTraining(false);
    }
  };

  if (error) return <EmptyState>{error}</EmptyState>;
  if (!data) return <EmptyState>{t('arena.loading')}</EmptyState>;

  const metricsDef = [
    { key: 'accuracy', label: 'Accuracy', sub: t('arena.mAcc') },
    { key: 'precision', label: 'Precision', sub: t('arena.mPrec') },
    { key: 'recall', label: 'Recall', sub: t('arena.mRec') },
    { key: 'f1', label: 'F1-score', sub: t('arena.mF1') },
    { key: 'roc_auc', label: 'ROC-AUC', sub: t('arena.mRocAuc') },
  ];

  const { svm, rf } = data.models;
  const ds = data.dataset;
  const bars = metricsDef.map((m) => ({ name: m.label, SVM: svm[m.key] ?? 0, RF: rf[m.key] ?? 0 }));
  const minVal = Math.min(...bars.flatMap((b) => [b.SVM, b.RF]).filter((v) => v > 0));
  const lower = Math.max(0, Math.floor((minVal - 0.05) * 20) / 20);
  const scatterLos = data.scatter.filter((p) => p.label === 0);
  const scatterNlos = data.scatter.filter((p) => p.label === 1);
  const fi = (rf.feature_importance ?? []).map((f) => ({
    ...f,
    label: features[f.feature]?.label ?? f.label,
    value: f.importance,
  }));
  const winner = (key, higherBetter = true) => {
    if (svm[key] == null || rf[key] == null || svm[key] === rf[key]) return null;
    return (svm[key] > rf[key]) === higherBetter ? 'svm' : 'rf';
  };

  const rows = [
    ...metricsDef.map((m) => ({
      ...m,
      svm: svm[m.key] != null ? pct(svm[m.key], 2) : '—',
      rf: rf[m.key] != null ? pct(rf[m.key], 2) : '—',
      unit: '%',
      win: winner(m.key),
    })),
    {
      key: 'cv',
      label: t('arena.mCvLabel'),
      sub: t('arena.mCvSub'),
      svm: svm.cv_mean != null ? `${pct(svm.cv_mean, 1)} ± ${pct(svm.cv_std, 1)}` : '—',
      rf: rf.cv_mean != null ? `${pct(rf.cv_mean, 1)} ± ${pct(rf.cv_std, 1)}` : '—',
      unit: '%',
      win: winner('cv_mean'),
    },
    { key: 'train', label: t('arena.mTrainLabel'), sub: t('arena.mTrainSub'), svm: fmt(svm.train_ms, 0), rf: fmt(rf.train_ms, 0), unit: units.ms, win: winner('train_ms', false) },
    { key: 'infer', label: t('arena.mInferLabel'), sub: t('arena.mInferSub'), svm: fmt(svm.infer_us, 1), rf: fmt(rf.infer_us, 1), unit: units.us, win: winner('infer_us', false) },
  ];

  return (
    <>
      <PageHead
        code={t('arena.code')}
        title={t('arena.title')}
        desc={t('arena.desc', { train: ds.n_train, test: ds.n_test })}
        right={
          <>
            <Segmented value={subTab} onChange={setSubTab} options={subTabs} />
            {subTab === 'overview' && (
              <button type="button" className="btn-primary" onClick={retrain} disabled={training}>
                {training ? t('arena.training') : t('arena.retrain')}
              </button>
            )}
          </>
        }
      />

      {subTab === 'tuning' ? (
        <TuningPanel notify={notify} onActivated={onActivated} onMetricsChanged={loadMetrics} />
      ) : (
        <Grid>
          <Card
            id={t('arena.cardSummary')}
            className="col-span-4 md:col-span-8 xl:col-span-5"
            bodyClass="p-0"
            right={
              <span className="label-sm text-ink-dim">
                {svm.version > 0 || rf.version > 0
                  ? `SVM v${svm.version ?? 0} · RF v${rf.version ?? 0}`
                  : t('arena.trainedAt', { dt: data.trained_at?.replace('T', ' ') })}
              </span>
            }
          >
            <table className="w-full text-label-md">
              <thead>
                <tr className="border-b border-line text-left text-ink-dim">
                  <th className="px-4 py-2 font-normal">{t('arena.colMetric')}</th>
                  <th className="px-4 py-2 text-right font-normal">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-1 w-2 bg-accent" />SVM
                    </span>
                  </th>
                  <th className="px-4 py-2 text-right font-normal">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-1 w-2" style={{ background: RF_COLOR }} />RF
                    </span>
                  </th>
                  <th className="w-12 px-4 py-2 font-normal">{t('arena.colUnit')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key} className="border-b border-line/50 last:border-0">
                    <td className="px-4 py-2">
                      <div className="text-ink-soft">{r.label}</div>
                      <div className="font-body text-body-sm text-ink-dim">{r.sub}</div>
                    </td>
                    {['svm', 'rf'].map((k) => (
                      <td key={k} className={`px-4 py-2 text-right text-label-lg ${r.win === k ? 'text-ink' : 'text-ink-muted'}`}>
                        <span className="inline-flex items-center gap-1.5">
                          {r.win === k && <span className="h-1 w-1 rounded-full bg-accent" title={t('arena.bestTip')} />}
                          {r[k]}
                        </span>
                      </td>
                    ))}
                    <td className="px-4 py-2 text-ink-dim">{r.unit}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="flex items-center justify-between gap-2 border-t border-line px-4 py-2 text-body-sm text-ink-dim">
              <span className="flex items-center gap-2">
                <span className="h-1 w-1 rounded-full bg-accent" /> {t('arena.bestRow')}
              </span>
              <button
                type="button"
                className="font-mono text-label-sm text-[#B4C5FF] hover:underline"
                onClick={() => setSubTab('tuning')}
              >
                {t('arena.tuneLink')}
              </button>
            </div>
          </Card>

          <Card
            id={t('arena.cardBars')}
            className="col-span-4 md:col-span-8 xl:col-span-7"
            bodyClass="p-4"
            right={
              <>
                <span className="flex items-center gap-1.5 label-sm text-ink-muted"><span className="h-1 w-2 bg-accent" />SVM</span>
                <span className="flex items-center gap-1.5 label-sm text-ink-muted"><span className="h-1 w-2" style={{ background: RF_COLOR }} />RF</span>
              </>
            }
          >
            <div className="h-[370px] rounded border border-line bg-canvas px-1 py-2">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={bars} margin={{ top: 24, right: 16, bottom: 4, left: 0 }} barGap={6} barCategoryGap="24%">
                  <CartesianGrid {...gridProps} vertical={false} />
                  <XAxis dataKey="name" {...axisProps} />
                  <YAxis {...axisProps} domain={[lower, 1]} tickFormatter={(v) => `${Math.round(v * 100)}%`} width={48} />
                  <Tooltip content={<ChartTooltip formatter={(v) => `${pct(v, 2)} %`} />} cursor={{ fill: 'rgba(148,163,184,0.06)' }} isAnimationActive={false} />
                  <Bar dataKey="SVM" name="SVM" fill="rgba(37,99,235,0.35)" stroke={COLORS.accent} strokeWidth={1} isAnimationActive={false}>
                    <LabelList dataKey="SVM" position="top" formatter={(v) => pct(v, 1)} fill={COLORS.muted} fontSize={10} />
                  </Bar>
                  <Bar dataKey="RF" name="Random Forest" fill="rgba(148,163,184,0.25)" stroke={RF_COLOR} strokeWidth={1} isAnimationActive={false}>
                    <LabelList dataKey="RF" position="top" formatter={(v) => pct(v, 1)} fill={COLORS.muted} fontSize={10} />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <Card id={t('arena.cardCmSvm')} className="col-span-4 md:col-span-4 xl:col-span-4">
            <ConfusionMatrix cm={svm.confusion} />
          </Card>
          <Card id={t('arena.cardCmRf')} className="col-span-4 md:col-span-4 xl:col-span-4">
            <ConfusionMatrix cm={rf.confusion} />
          </Card>

          <Card id={t('arena.cardFi')} className="col-span-4 md:col-span-8 xl:col-span-4" bodyClass="p-4">
            <div className="h-[280px] rounded border border-line bg-canvas px-1 py-2">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={fi} layout="vertical" margin={{ top: 4, right: 48, bottom: 4, left: 8 }}>
                  <CartesianGrid {...gridProps} horizontal={false} />
                  <XAxis type="number" {...axisProps} tickFormatter={(v) => `${Math.round(v * 100)}%`} domain={[0, 'dataMax']} />
                  <YAxis type="category" dataKey="feature" {...axisProps} width={76} />
                  <Tooltip content={<ChartTooltip formatter={(v) => `${pct(v, 1)} %`} />} cursor={{ fill: 'rgba(148,163,184,0.06)' }} isAnimationActive={false} />
                  <Bar dataKey="value" name={t('arena.fiTooltip')} fill="rgba(37,99,235,0.35)" stroke={COLORS.accent} strokeWidth={1} isAnimationActive={false} barSize={14}>
                    {fi.map((f, i) => (
                      <Cell key={f.feature} fillOpacity={i === 0 ? 1 : 0.7} />
                    ))}
                    <LabelList dataKey="value" position="right" formatter={(v) => `${pct(v, 1)}%`} fill={COLORS.muted} fontSize={10} />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
            {fi[0] && (
              <p className="mt-3 text-body-sm text-ink-dim">
                {t('arena.fiTop', { label: fi[0].label.toLowerCase(), feature: fi[0].feature })}
              </p>
            )}
          </Card>

          <Card
            id={t('arena.cardScatter')}
            className="col-span-4 md:col-span-8 xl:col-span-8"
            bodyClass="p-4"
            right={
              <>
                <span className="flex items-center gap-1.5 label-sm text-ink-muted"><span className="h-1 w-1 rounded-full bg-los" />LOS</span>
                <span className="flex items-center gap-1.5 label-sm text-ink-muted"><span className="h-1 w-1 rounded-full bg-nlos" />NLOS</span>
              </>
            }
          >
            <div className="h-[340px] rounded border border-line bg-canvas px-1 py-2">
              <ResponsiveContainer width="100%" height="100%">
                <ScatterChart margin={{ top: 8, right: 24, bottom: 20, left: 0 }}>
                  <CartesianGrid {...gridProps} />
                  <XAxis
                    type="number"
                    dataKey="rssi_mean"
                    name="rssi_mean"
                    {...axisProps}
                    domain={['dataMin - 2', 'dataMax + 2']}
                    tickFormatter={(v) => Math.round(v)}
                    label={{ value: t('arena.scatterX'), position: 'insideBottom', offset: -12, fill: COLORS.dim, fontSize: 10 }}
                  />
                  <YAxis
                    type="number"
                    dataKey="rssi_std"
                    name="rssi_std"
                    {...axisProps}
                    width={44}
                    tickFormatter={(v) => Math.round(v)}
                    label={{ value: 'σ, dB', angle: -90, position: 'insideLeft', offset: 12, fill: COLORS.dim, fontSize: 10 }}
                  />
                  <ZAxis range={[14, 14]} />
                  <Tooltip
                    cursor={{ stroke: COLORS.overlay, strokeWidth: 1 }}
                    isAnimationActive={false}
                    content={({ active, payload }) =>
                      active && payload?.length ? (
                        <div className="rounded border border-overlay bg-canvas px-3 py-2 font-mono text-label-md tabular-nums text-ink-soft">
                          <div className={payload[0].payload.label === 0 ? 'text-los' : 'text-nlos'}>
                            {payload[0].payload.label === 0 ? 'LOS' : 'NLOS'}
                          </div>
                          <div>rssi_mean: {fmt(payload[0].payload.rssi_mean, 1)} dBm</div>
                          <div>rssi_std: {fmt(payload[0].payload.rssi_std, 2)} dB</div>
                        </div>
                      ) : null
                    }
                  />
                  <Scatter name="LOS" data={scatterLos} fill={COLORS.los} fillOpacity={0.55} isAnimationActive={false} />
                  <Scatter name="NLOS" data={scatterNlos} fill={COLORS.nlos} fillOpacity={0.55} isAnimationActive={false} />
                </ScatterChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <Card id={t('arena.cardDataset')} className="col-span-4 md:col-span-8 xl:col-span-4" bodyClass="p-0">
            <dl className="text-label-md">
              {[
                [t('arena.dsTotal'), ds.n_total],
                ['LOS / NLOS', `${ds.n_los} / ${ds.n_nlos}`],
                [t('arena.dsSynth'), ds.n_synthetic],
                [t('arena.dsUserUsed'), ds.n_user],
                [t('arena.dsUserPending'), ds.n_user_pending],
                [t('arena.dsSplit'), `${ds.n_train} / ${ds.n_test}`],
                [t('arena.dsWindow'), t('arena.dsWindowVal', { n: ds.window })],
                ['SVM', `${(svm.params?.kernel ?? 'rbf').toUpperCase()} · C=${svm.params?.C} · γ=${svm.params?.gamma}`],
                [
                  'RANDOM FOREST',
                  t('arena.rfSummary', {
                    n: rf.params?.n_estimators,
                    depth: rf.params?.max_depth ?? '∞',
                    split: rf.params?.min_samples_split ?? 2,
                  }),
                ],
              ].map(([k, v]) => (
                <div key={k} className="flex justify-between gap-4 border-b border-line/50 px-4 py-2">
                  <dt className="text-ink-dim">{k}</dt>
                  <dd className="text-right text-ink-soft">{v}</dd>
                </div>
              ))}
            </dl>
            <div className="p-4">
              {ds.n_user_pending > ds.n_user && (
                <p className="mb-3 text-body-sm text-ink-muted">
                  {t('arena.pendingHint', { n: ds.n_user_pending - ds.n_user })}
                </p>
              )}
              <button type="button" className="btn-primary w-full" onClick={retrain} disabled={training}>
                {training ? t('arena.training') : t('arena.retrain')}
              </button>
            </div>
          </Card>
        </Grid>
      )}
    </>
  );
}
