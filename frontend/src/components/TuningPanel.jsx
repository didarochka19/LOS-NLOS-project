import { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api, COLORS, fmt, pct } from '../api.js';
import { useI18n } from '../i18n.jsx';
import {
  axisProps,
  Card,
  ChartTooltip,
  ConfusionMatrix,
  EmptyState,
  gridProps,
  Grid,
  Notice,
  Segmented,
} from './ui.jsx';

const MODEL_TABS = [
  { value: 'rf', label: 'Random Forest' },
  { value: 'svm', label: 'SVM' },
];

const inputCls =
  'h-8 w-full rounded border border-line bg-canvas px-2.5 font-mono text-label-md text-ink focus:border-accent focus:outline-none disabled:opacity-40';

function fmtParams(key, p) {
  if (!p) return '—';
  if (key === 'rf') {
    const md = p.max_depth == null ? '∞' : p.max_depth;
    return `trees=${p.n_estimators} · depth=${md} · split=${p.min_samples_split}`;
  }
  const deg = p.kernel === 'poly' ? ` · deg=${p.degree ?? 3}` : '';
  return `${p.kernel} · C=${p.C} · γ=${p.gamma}${deg}`;
}

function DeltaBadge({ diff }) {
  if (diff === null || diff === undefined || Number.isNaN(diff)) {
    return <span className="font-mono text-label-md text-ink-dim">—</span>;
  }
  const pp = diff * 100;
  if (Math.abs(pp) < 0.005) {
    return <span className="font-mono text-label-md text-ink-dim">0.00%</span>;
  }
  const pos = pp > 0;
  return (
    <span className={`font-mono text-label-md tabular-nums ${pos ? 'text-los' : 'text-nlos'}`}>
      {pos ? '+' : ''}
      {pp.toFixed(2)}%
    </span>
  );
}

export default function TuningPanel({ notify, onActivated, onMetricsChanged }) {
  const { lang, t, units, translateVersionLabel } = useI18n();
  const [state, setState] = useState(null);
  const [error, setError] = useState(null);
  const [selectedKey, setSelectedKey] = useState('rf');
  const [trainBoth, setTrainBoth] = useState(false);

  // Параметры Random Forest
  const [rfTrees, setRfTrees] = useState('200');
  const [rfMaxDepth, setRfMaxDepth] = useState('');
  const [rfMinSplit, setRfMinSplit] = useState('2');

  // Параметры SVM
  const [svmC, setSvmC] = useState('3.0');
  const [svmKernel, setSvmKernel] = useState('rbf');
  const [svmGammaMode, setSvmGammaMode] = useState('scale');
  const [svmGammaVal, setSvmGammaVal] = useState('0.1');
  const [svmDegree, setSvmDegree] = useState('3');

  // Выбор версий для сравнения: Было (baseId) → Стало (candId)
  const [baseId, setBaseId] = useState(null);
  const [candId, setCandId] = useState(null);

  const [busy, setBusy] = useState(false);
  const [activating, setActivating] = useState(null);
  const [formErr, setFormErr] = useState(null);

  const metricsDef = useMemo(
    () => [
      { key: 'accuracy', label: 'Accuracy', sub: t('arena.mAcc') },
      { key: 'precision', label: 'Precision', sub: t('arena.mPrec') },
      { key: 'recall', label: 'Recall', sub: t('arena.mRec') },
      { key: 'f1', label: 'F1-score', sub: t('arena.mF1') },
      { key: 'roc_auc', label: 'ROC-AUC', sub: t('arena.mRocAuc') },
    ],
    [t],
  );

  const syncCompareSelection = (nextState, key, preferCandId = null) => {
    const list = nextState?.versions?.[key] ?? [];
    if (!list.length) {
      setBaseId(null);
      setCandId(null);
      return;
    }
    const cand = preferCandId
      ? list.find((v) => v.id === preferCandId) ?? list[list.length - 1]
      : list[list.length - 1];
    const prev = list.length >= 2 ? list[list.length - 2] : list[0];
    setCandId(cand.id);
    setBaseId(prev.id === cand.id ? list[0].id : prev.id);
  };

  useEffect(() => {
    api
      .tuning()
      .then((s) => {
        setState(s);
        syncCompareSelection(s, 'rf');
      })
      .catch((e) => setError(e.message));
  }, []);

  const handleSelectKey = (nextKey) => {
    setSelectedKey(nextKey);
    setFormErr(null);
    if (state) syncCompareSelection(state, nextKey);
  };

  const buildPayload = () => {
    const payload = {};
    const needRf = trainBoth || selectedKey === 'rf';
    const needSvm = trainBoth || selectedKey === 'svm';

    if (needRf) {
      const nEst = Number(rfTrees);
      const minSplit = Number(rfMinSplit);
      const maxD = rfMaxDepth.trim() === '' ? null : Number(rfMaxDepth);
      if (!Number.isInteger(nEst) || nEst < 10 || nEst > 1000) {
        throw new Error(t('tuning.errRfTrees'));
      }
      if (maxD !== null && (!Number.isInteger(maxD) || maxD < 1 || maxD > 100)) {
        throw new Error(t('tuning.errRfDepth'));
      }
      if (!Number.isInteger(minSplit) || minSplit < 2 || minSplit > 100) {
        throw new Error(t('tuning.errRfSplit'));
      }
      payload.rf = { n_estimators: nEst, max_depth: maxD, min_samples_split: minSplit };
    }

    if (needSvm) {
      const cVal = Number(svmC);
      if (!Number.isFinite(cVal) || cVal <= 0 || cVal > 1000) {
        throw new Error(t('tuning.errSvmC'));
      }
      let gamma = svmGammaMode;
      if (svmGammaMode === 'custom') {
        const gVal = Number(svmGammaVal);
        if (!Number.isFinite(gVal) || gVal <= 0 || gVal > 100) {
          throw new Error(t('tuning.errSvmGamma'));
        }
        gamma = gVal;
      }
      const deg = Number(svmDegree);
      if (svmKernel === 'poly' && (!Number.isInteger(deg) || deg < 2 || deg > 5)) {
        throw new Error(t('tuning.errSvmDegree'));
      }
      payload.svm = { C: cVal, kernel: svmKernel, gamma, degree: deg };
    }
    return payload;
  };

  const runTune = async () => {
    setFormErr(null);
    let payload;
    try {
      payload = buildPayload();
    } catch (e) {
      setFormErr(e.message);
      return;
    }

    setBusy(true);
    try {
      const res = await api.tuneTrain(payload);
      setState(res);
      const createdForKey = (res.created ?? []).find((id) => id.startsWith(`${selectedKey}-`));
      syncCompareSelection(res, selectedKey, createdForKey ?? null);
      notify(
        t('tuning.toastTrained', {
          ms: fmt(res.elapsed_ms, 0),
          unit: units.ms,
          n: (res.created ?? []).length,
        }),
        'ok',
      );
    } catch (e) {
      setFormErr(e.message);
      notify(e.message, 'warn');
    } finally {
      setBusy(false);
    }
  };

  const activate = async (versionId) => {
    setActivating(versionId);
    try {
      const res = await api.activateVersion(versionId);
      const fresh = await api.tuning();
      setState(fresh);
      onActivated?.(res);
      onMetricsChanged?.();
      notify(t('tuning.toastActivated', { name: res.name, label: translateVersionLabel(res.label) }), 'ok');
    } catch (e) {
      notify(e.message, 'warn');
    } finally {
      setActivating(null);
    }
  };

  const resetHistory = async () => {
    setBusy(true);
    try {
      const fresh = await api.tuneReset();
      setState(fresh);
      syncCompareSelection(fresh, selectedKey);
      onMetricsChanged?.();
      notify(t('tuning.toastReset'), 'info');
    } catch (e) {
      notify(e.message, 'warn');
    } finally {
      setBusy(false);
    }
  };

  const loadParamsToForm = (v) => {
    if (!v?.params) return;
    if (v.key === 'rf') {
      setRfTrees(String(v.params.n_estimators ?? 200));
      setRfMaxDepth(v.params.max_depth == null ? '' : String(v.params.max_depth));
      setRfMinSplit(String(v.params.min_samples_split ?? 2));
    } else {
      setSvmC(String(v.params.C ?? 3.0));
      setSvmKernel(v.params.kernel ?? 'rbf');
      if (v.params.gamma === 'scale' || v.params.gamma === 'auto') {
        setSvmGammaMode(v.params.gamma);
      } else {
        setSvmGammaMode('custom');
        setSvmGammaVal(String(v.params.gamma ?? 0.1));
      }
      setSvmDegree(String(v.params.degree ?? 3));
    }
    notify(t('tuning.toastLoaded', { label: translateVersionLabel(v) }), 'info');
  };

  const versions = state?.versions?.[selectedKey] ?? [];
  const baseVer = useMemo(
    () => versions.find((v) => v.id === baseId) ?? versions[0] ?? null,
    [versions, baseId],
  );
  const candVer = useMemo(
    () => versions.find((v) => v.id === candId) ?? versions[versions.length - 1] ?? null,
    [versions, candId],
  );

  if (error) return <EmptyState>{error}</EmptyState>;
  if (!state) return <EmptyState>{t('tuning.loading')}</EmptyState>;

  const baseLabel = translateVersionLabel(baseVer);
  const candLabel = translateVersionLabel(candVer);

  const compareRows = metricsDef.map((m) => {
    const before = baseVer?.metrics?.[m.key] ?? null;
    const after = candVer?.metrics?.[m.key] ?? null;
    const diff = before != null && after != null ? after - before : null;
    return { ...m, before, after, diff };
  });

  const barData = compareRows.map((r) => ({
    name: r.label,
    before: r.before ?? 0,
    after: r.after ?? 0,
  }));
  const allBarVals = barData.flatMap((b) => [b.before, b.after]).filter((v) => v > 0);
  const barMin = allBarVals.length ? Math.max(0, Math.floor((Math.min(...allBarVals) - 0.05) * 20) / 20) : 0;

  const isSameVersion = baseVer && candVer && baseVer.id === candVer.id;
  const candIsActive = candVer?.is_active && state.active_key === selectedKey;
  const modelUpper = selectedKey === 'rf' ? 'RANDOM FOREST' : 'SVM';

  return (
    <Grid>
      {/* ---------- Левая колонка: форма гиперпараметров ---------- */}
      <Card
        id={t('tuning.cardForm')}
        className="col-span-4 md:col-span-8 xl:col-span-4"
        right={<Segmented value={selectedKey} onChange={handleSelectKey} options={MODEL_TABS} size="sm" />}
      >
        <div className="mb-4 rounded border border-line bg-plane1 px-3 py-2 text-body-sm text-ink-muted">
          {t('tuning.splitInfo1')}
          <span className="font-mono text-ink">
            {state.split.n_train} / {state.split.n_test}
          </span>
          {t('tuning.splitInfo2')}
        </div>

        {selectedKey === 'rf' ? (
          <div className="space-y-3">
            <div className="label-sm text-[#B4C5FF]">{t('tuning.rfHeading')}</div>
            <div>
              <label className="mb-1 flex justify-between label-sm text-ink-dim">
                <span>{t('tuning.rfTreesLabel')}</span>
                <span className="text-ink-muted">10 – 1000</span>
              </label>
              <input
                type="number"
                min={10}
                max={1000}
                step={10}
                value={rfTrees}
                onChange={(e) => setRfTrees(e.target.value)}
                className={inputCls}
              />
            </div>

            <div>
              <label className="mb-1 flex justify-between label-sm text-ink-dim">
                <span>{t('tuning.rfDepthLabel')}</span>
                <span className="text-ink-muted">{t('tuning.rfDepthHint')}</span>
              </label>
              <input
                type="number"
                min={1}
                max={100}
                placeholder={t('tuning.rfDepthPh')}
                value={rfMaxDepth}
                onChange={(e) => setRfMaxDepth(e.target.value)}
                className={inputCls}
              />
            </div>

            <div>
              <label className="mb-1 flex justify-between label-sm text-ink-dim">
                <span>{t('tuning.rfSplitLabel')}</span>
                <span className="text-ink-muted">2 – 100</span>
              </label>
              <input
                type="number"
                min={2}
                max={100}
                value={rfMinSplit}
                onChange={(e) => setRfMinSplit(e.target.value)}
                className={inputCls}
              />
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="label-sm text-[#B4C5FF]">{t('tuning.svmHeading')}</div>
            <div>
              <label className="mb-1 flex justify-between label-sm text-ink-dim">
                <span>{t('tuning.svmCLabel')}</span>
                <span className="text-ink-muted">0.01 – 1000</span>
              </label>
              <input
                type="number"
                min={0.01}
                max={1000}
                step={0.5}
                value={svmC}
                onChange={(e) => setSvmC(e.target.value)}
                className={inputCls}
              />
            </div>

            <div>
              <label className="mb-1 block label-sm text-ink-dim">{t('tuning.svmKernelLabel')}</label>
              <div className="grid grid-cols-3 gap-1.5">
                {['rbf', 'linear', 'poly'].map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setSvmKernel(k)}
                    className={`h-8 rounded border font-mono text-label-md uppercase transition-colors duration-75 ease-linear ${
                      svmKernel === k
                        ? 'border-accent bg-accent text-white'
                        : 'border-line bg-canvas text-ink-muted hover:bg-plane1 hover:text-ink'
                    }`}
                  >
                    {k}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="mb-1 block label-sm text-ink-dim">{t('tuning.svmGammaLabel')}</label>
              <div className="grid grid-cols-3 gap-1.5">
                {[
                  { v: 'scale', l: 'scale' },
                  { v: 'auto', l: 'auto' },
                  { v: 'custom', l: t('tuning.gammaCustom') },
                ].map((opt) => (
                  <button
                    key={opt.v}
                    type="button"
                    disabled={svmKernel === 'linear'}
                    onClick={() => setSvmGammaMode(opt.v)}
                    className={`h-8 rounded border font-mono text-label-md transition-colors duration-75 ease-linear disabled:opacity-40 ${
                      svmGammaMode === opt.v
                        ? 'border-accent bg-accent/15 text-ink'
                        : 'border-line bg-canvas text-ink-muted hover:bg-plane1 hover:text-ink'
                    }`}
                  >
                    {opt.l}
                  </button>
                ))}
              </div>
              {svmGammaMode === 'custom' && svmKernel !== 'linear' && (
                <input
                  type="number"
                  min={0.0001}
                  max={100}
                  step={0.05}
                  value={svmGammaVal}
                  onChange={(e) => setSvmGammaVal(e.target.value)}
                  className={`${inputCls} mt-2`}
                  placeholder={t('tuning.gammaPh')}
                />
              )}
              {svmKernel === 'linear' && (
                <div className="mt-1 text-body-sm text-ink-dim">{t('tuning.linearNote')}</div>
              )}
            </div>

            {svmKernel === 'poly' && (
              <div>
                <label className="mb-1 flex justify-between label-sm text-ink-dim">
                  <span>{t('tuning.svmDegreeLabel')}</span>
                  <span className="text-ink-muted">2 – 5</span>
                </label>
                <input
                  type="number"
                  min={2}
                  max={5}
                  value={svmDegree}
                  onChange={(e) => setSvmDegree(e.target.value)}
                  className={inputCls}
                />
              </div>
            )}
          </div>
        )}

        <label className="mt-4 flex cursor-pointer items-center gap-2 text-body-sm text-ink-muted">
          <input
            type="checkbox"
            checked={trainBoth}
            onChange={(e) => setTrainBoth(e.target.checked)}
            className="h-3.5 w-3.5 accent-accent"
          />
          {t('tuning.trainBoth')}
        </label>

        {formErr && (
          <div className="mt-3">
            <Notice tone="warn">{formErr}</Notice>
          </div>
        )}

        <div className="mt-4 flex flex-col gap-2">
          <button type="button" className="btn-primary w-full" disabled={busy} onClick={runTune}>
            {busy ? t('tuning.trainingBtn') : t('tuning.trainBtn')}
          </button>
          <button
            type="button"
            className="btn-secondary w-full"
            disabled={busy || (state.versions.rf.length <= 1 && state.versions.svm.length <= 1)}
            onClick={resetHistory}
          >
            {t('tuning.resetBtn')}
          </button>
        </div>
      </Card>

      {/* ---------- Правая колонка: Было → Стало ---------- */}
      <div className="col-span-4 flex flex-col gap-4 md:col-span-8 xl:col-span-8 xl:gap-6">
        <Card
          id={t('tuning.cardCompare', { model: modelUpper })}
          bodyClass="p-0"
          right={
            candVer && (
              <button
                type="button"
                disabled={activating === candVer.id || candIsActive}
                onClick={() => activate(candVer.id)}
                className={
                  candIsActive
                    ? 'btn !h-6 border border-los/40 bg-los/10 !px-2.5 !text-label-sm text-los'
                    : 'btn-primary !h-6 !px-2.5 !text-label-sm'
                }
              >
                {candIsActive
                  ? t('tuning.activeSite')
                  : activating === candVer.id
                    ? t('tuning.applying')
                    : t('tuning.makeActiveVer', { label: candLabel })}
              </button>
            )
          }
        >
          {/* Селекторы версий Было / Стало */}
          <div className="grid grid-cols-1 gap-3 border-b border-line bg-plane1 px-4 py-3 md:grid-cols-2">
            <div>
              <label className="mb-1 block label-sm text-ink-dim">{t('tuning.beforeSelect')}</label>
              <select
                value={baseVer?.id ?? ''}
                onChange={(e) => setBaseId(e.target.value)}
                className={inputCls}
              >
                {versions.map((v) => (
                  <option key={v.id} value={v.id}>
                    {translateVersionLabel(v)} ({fmtParams(v.key, v.params)})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block label-sm text-ink-dim">{t('tuning.afterSelect')}</label>
              <select
                value={candVer?.id ?? ''}
                onChange={(e) => setCandId(e.target.value)}
                className={inputCls}
              >
                {versions.map((v) => (
                  <option key={v.id} value={v.id}>
                    {translateVersionLabel(v)} ({fmtParams(v.key, v.params)})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {isSameVersion && (
            <div className="border-b border-line bg-canvas px-4 py-2 text-body-sm text-ink-muted">
              {t('tuning.sameHint1')}
              <span className="font-mono text-ink">
                {lang === 'en' ? `"${t('tuning.trainBtn')}"` : `«${t('tuning.trainBtn')}»`}
              </span>
              {t('tuning.sameHint2')}
            </div>
          )}

          {candVer?.metrics?.converged === false && (
            <div className="border-b border-line p-3">
              <Notice tone="warn">{t('tuning.svmNotConverged')}</Notice>
            </div>
          )}

          {/* Сравнительная таблица */}
          <div className="overflow-x-auto">
            <table className="w-full text-label-md">
              <thead>
                <tr className="border-b border-line text-left text-ink-dim">
                  <th className="px-4 py-2 font-normal">{t('tuning.colMetric')}</th>
                  <th className="px-4 py-2 text-right font-normal">{t('tuning.colBefore', { label: baseLabel })}</th>
                  <th className="px-4 py-2 text-right font-normal">{t('tuning.colAfter', { label: candLabel })}</th>
                  <th className="px-4 py-2 text-right font-normal">{t('tuning.colDelta')}</th>
                </tr>
              </thead>
              <tbody>
                {compareRows.map((r) => (
                  <tr key={r.key} className="border-b border-line/50 last:border-0">
                    <td className="px-4 py-2">
                      <div className="text-ink-soft">{r.label}</div>
                      <div className="font-body text-body-sm text-ink-dim">{r.sub}</div>
                    </td>
                    <td className="px-4 py-2 text-right text-ink-muted">
                      {r.before != null ? `${pct(r.before, 2)}%` : '—'}
                    </td>
                    <td className="px-4 py-2 text-right text-label-lg text-ink">
                      {r.after != null ? `${pct(r.after, 2)}%` : '—'}
                    </td>
                    <td className="px-4 py-2 text-right">
                      <DeltaBadge diff={r.diff} />
                    </td>
                  </tr>
                ))}
                <tr className="border-t border-line bg-plane1/60">
                  <td className="px-4 py-2 text-ink-dim">{t('tuning.rowTime')}</td>
                  <td className="px-4 py-2 text-right text-ink-muted">
                    {fmt(baseVer?.metrics?.train_ms, 0)} {units.ms} · {fmt(baseVer?.metrics?.infer_us, 1)} {units.us}
                  </td>
                  <td className="px-4 py-2 text-right text-ink-soft">
                    {fmt(candVer?.metrics?.train_ms, 0)} {units.ms} · {fmt(candVer?.metrics?.infer_us, 1)} {units.us}
                  </td>
                  <td className="px-4 py-2 text-right text-ink-dim">CV-5: {pct(candVer?.metrics?.cv_mean, 1)}%</td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Столбчатая диаграмма Было → Стало */}
          <div className="border-t border-line p-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="label-sm text-ink-muted">{t('tuning.chartTitle')}</span>
              <div className="flex items-center gap-3 label-sm text-ink-muted">
                <span className="flex items-center gap-1.5">
                  <span className="h-1.5 w-2.5 bg-[#64748B]" />{t('tuning.before')}
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-1.5 w-2.5 bg-accent" />{t('tuning.after')}
                </span>
              </div>
            </div>
            <div className="h-[250px] rounded border border-line bg-canvas px-1 py-2">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={barData} margin={{ top: 22, right: 16, bottom: 4, left: 0 }} barGap={6} barCategoryGap="24%">
                  <CartesianGrid {...gridProps} vertical={false} />
                  <XAxis dataKey="name" {...axisProps} />
                  <YAxis {...axisProps} domain={[barMin, 1]} tickFormatter={(v) => `${Math.round(v * 100)}%`} width={44} />
                  <Tooltip
                    content={<ChartTooltip formatter={(v) => `${pct(v, 2)} %`} />}
                    cursor={{ fill: 'rgba(148,163,184,0.06)' }}
                    isAnimationActive={false}
                  />
                  <Bar
                    dataKey="before"
                    name={`${t('tuning.before')} (${baseLabel})`}
                    fill="rgba(100,116,139,0.35)"
                    stroke="#64748B"
                    strokeWidth={1}
                    isAnimationActive={false}
                  >
                    <LabelList dataKey="before" position="top" formatter={(v) => pct(v, 1)} fill={COLORS.dim} fontSize={10} />
                  </Bar>
                  <Bar
                    dataKey="after"
                    name={`${t('tuning.after')} (${candLabel})`}
                    fill="rgba(37,99,235,0.4)"
                    stroke={COLORS.accent}
                    strokeWidth={1}
                    isAnimationActive={false}
                  >
                    <LabelList dataKey="after" position="top" formatter={(v) => pct(v, 1)} fill={COLORS.muted} fontSize={10} />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </Card>
      </div>

      {/* ---------- Обновлённые матрицы ошибок: Было vs Стало ---------- */}
      <Card
        id={t('tuning.cardCmBefore', { label: baseLabel.toUpperCase() })}
        className="col-span-4 md:col-span-4 xl:col-span-6"
      >
        <ConfusionMatrix cm={baseVer?.metrics?.confusion} compact />
      </Card>
      <Card
        id={t('tuning.cardCmAfter', { label: candLabel.toUpperCase() })}
        className="col-span-4 md:col-span-4 xl:col-span-6"
      >
        <ConfusionMatrix cm={candVer?.metrics?.confusion} compact />
      </Card>

      {/* ---------- История запусков ---------- */}
      <Card
        id={t('tuning.cardHistory', { model: modelUpper })}
        className="col-span-4 md:col-span-8 xl:col-span-12"
        bodyClass="p-0"
        right={<span className="label-sm text-ink-dim">{t('tuning.versionsCount', { n: versions.length })}</span>}
      >
        <div className="overflow-x-auto">
          <table className="w-full whitespace-nowrap text-label-md">
            <thead>
              <tr className="border-b border-line bg-plane1 text-left text-ink-dim">
                <th className="px-4 py-2 font-normal">{t('tuning.colVersion')}</th>
                <th className="px-4 py-2 font-normal">{t('tuning.colParams')}</th>
                <th className="px-3 py-2 text-right font-normal">ACCURACY</th>
                <th className="px-3 py-2 text-right font-normal">PRECISION</th>
                <th className="px-3 py-2 text-right font-normal">RECALL</th>
                <th className="px-3 py-2 text-right font-normal">F1</th>
                <th className="px-3 py-2 text-right font-normal">ROC-AUC</th>
                <th className="px-4 py-2 text-right font-normal">{t('tuning.colActions')}</th>
              </tr>
            </thead>
            <tbody>
              {[...versions].reverse().map((v) => {
                const isSiteActive = v.is_active && state.active_key === v.key;
                const isSlotActive = v.is_active;
                return (
                  <tr
                    key={v.id}
                    className={`border-b border-line/50 last:border-0 ${isSiteActive ? 'bg-accent/10' : ''}`}
                  >
                    <td className="px-4 py-2">
                      <div className="flex items-center gap-2">
                        <span className="text-ink">{translateVersionLabel(v)}</span>
                        {isSiteActive ? (
                          <span className="inline-flex h-5 items-center rounded-sm border border-los/40 bg-los/10 px-1.5 label-sm text-los">
                            {t('tuning.badgeActive')}
                          </span>
                        ) : isSlotActive ? (
                          <span className="inline-flex h-5 items-center rounded-sm border border-accent/40 bg-accent/10 px-1.5 label-sm text-[#B4C5FF]">
                            {t('tuning.badgeCurrent', { key: v.key.toUpperCase() })}
                          </span>
                        ) : null}
                      </div>
                      <div className="font-body text-[11px] text-ink-dim">
                        {v.created_at?.replace('T', ' ')}
                      </div>
                    </td>
                    <td className="px-4 py-2 text-ink-soft">{fmtParams(v.key, v.params)}</td>
                    <td className="px-3 py-2 text-right text-ink">{pct(v.metrics.accuracy, 2)}%</td>
                    <td className="px-3 py-2 text-right text-ink-soft">{pct(v.metrics.precision, 2)}%</td>
                    <td className="px-3 py-2 text-right text-ink-soft">{pct(v.metrics.recall, 2)}%</td>
                    <td className="px-3 py-2 text-right text-ink-soft">{pct(v.metrics.f1, 2)}%</td>
                    <td className="px-3 py-2 text-right text-ink-soft">
                      {v.metrics.roc_auc != null ? `${pct(v.metrics.roc_auc, 2)}%` : '—'}
                    </td>
                    <td className="px-4 py-2 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          className="btn-secondary !h-6 !px-2 !text-label-sm"
                          onClick={() => loadParamsToForm(v)}
                        >
                          {t('tuning.btnToForm')}
                        </button>
                        <button
                          type="button"
                          className="btn-secondary !h-6 !px-2 !text-label-sm"
                          onClick={() => setCandId(v.id)}
                        >
                          {t('tuning.btnCompare')}
                        </button>
                        <button
                          type="button"
                          disabled={activating === v.id || isSiteActive}
                          onClick={() => activate(v.id)}
                          className="btn-primary !h-6 !px-2 !text-label-sm"
                        >
                          {isSiteActive ? t('tuning.btnActiveShort') : t('tuning.btnMakeActive')}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </Grid>
  );
}
