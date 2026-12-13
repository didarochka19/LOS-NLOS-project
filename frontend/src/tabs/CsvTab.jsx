import { useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api, COLORS, fmt, MODEL_LABELS, pct } from '../api.js';
import {
  axisProps,
  Card,
  ChartTooltip,
  ConfusionMatrix,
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

export default function CsvTab({ model, setModel, modelsInfo, notify }) {
  const { t, units, translateCsvFormat, translateVersionLabel } = useI18n();
  const [file, setFile] = useState(null);
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [onlyErrors, setOnlyErrors] = useState(false);
  const inputRef = useRef(null);

  const formatBytes = (b) =>
    b < 1024
      ? `${b} ${units.b}`
      : b < 1048576
        ? `${(b / 1024).toFixed(1)} ${units.kb}`
        : `${(b / 1048576).toFixed(2)} ${units.mb}`;

  const rfMeta = modelsInfo?.models?.rf;
  const svmMeta = modelsInfo?.models?.svm;
  const modelOptions = [
    { value: 'rf', label: `Random Forest${rfMeta?.version > 0 ? ` v${rfMeta.version}` : ''}` },
    { value: 'svm', label: `SVM${svmMeta?.version > 0 ? ` v${svmMeta.version}` : ''}` },
  ];

  const pick = (f) => {
    if (!f) return;
    if (!f.name.toLowerCase().endsWith('.csv')) {
      setError(t('csv.errExt'));
      return;
    }
    setError(null);
    setFile(f);
  };

  const run = async () => {
    if (!file) return;
    setBusy(true);
    setError(null);
    setOnlyErrors(false);
    try {
      const r = await api.predictCsv(file, model);
      setResult(r);
      const msg =
        r.mode === 'labeled'
          ? t('csv.toastLabeled', {
              valid: r.valid,
              acc: pct(r.metrics.accuracy, 1),
              errors: r.metrics.n_errors,
            })
          : t('csv.toastUnlabeled', {
              valid: r.valid,
              los: fmt(r.pct_los, 1),
              nlos: fmt(r.pct_nlos, 1),
            });
      notify(msg, 'ok');
    } catch (e) {
      setError(e.message);
      setResult(null);
    } finally {
      setBusy(false);
    }
  };

  const losShare = result && result.valid ? result.n_los / result.valid : 0;
  const numericCols = new Set([
    'rssi',
    'rssi_curr',
    'rssi_mean',
    'rssi_std',
    'rssi_min',
    'rssi_max',
    'rssi_diff',
    'p_nlos',
    'confidence',
  ]);

  const rowsToShow = result ? (onlyErrors ? result.error_rows : result.preview) : [];
  const confBars = (result?.confidence_hist ?? []).map((b) => ({
    bin: `${Math.round(b.x0 * 100)}–${Math.round(b.x1 * 100)}%`,
    count: b.count,
  }));

  return (
    <>
      <PageHead code={t('csv.code')} title={t('csv.title')} desc={t('csv.desc')} />

      <Grid>
        {/* ---------- Левая колонка: загрузка и шаблоны ---------- */}
        <Card id={t('csv.cardUpload')} className="col-span-4 md:col-span-8 xl:col-span-5">
          <div
            role="button"
            tabIndex={0}
            onClick={() => inputRef.current?.click()}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && inputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDrag(true);
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDrag(false);
              pick(e.dataTransfer.files?.[0]);
            }}
            className={`flex cursor-pointer flex-col items-center justify-center rounded border border-dashed px-6 py-9 text-center transition-colors duration-75 ease-linear ${
              drag ? 'border-accent bg-accent/10' : 'border-line bg-canvas hover:border-accent'
            }`}
          >
            <svg width="40" height="40" viewBox="0 0 40 40" aria-hidden>
              <rect x="8.5" y="4.5" width="23" height="31" rx="2" fill="none" stroke="#475569" />
              <path d="M14 14 h12 M14 19 h12 M14 24 h8" stroke="#475569" />
              <path d="M28 26 v10 M24 30 l4 -4 l4 4" stroke="#2563EB" fill="none" />
            </svg>
            <div className="mt-3 font-head text-headline-sm text-ink">
              {file ? file.name : t('csv.dropTitle')}
            </div>
            <div className="mt-1 text-body-sm text-ink-dim">
              {file ? <span className="font-mono">{formatBytes(file.size)}</span> : t('csv.dropSub')}
            </div>
            <input
              ref={inputRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => {
                pick(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <span className="label-sm text-ink-dim">{t('csv.model')}</span>
            <Segmented value={model} onChange={setModel} options={modelOptions} size="sm" />
          </div>

          <button type="button" className="btn-primary mt-4 w-full" disabled={!file || busy} onClick={run}>
            {busy ? t('csv.processing') : t('csv.classify')}
          </button>

          {/* Шаблоны для быстрой проверки на защите */}
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <a className="btn-secondary text-center" href={api.csvTemplateUrl(false, 60)} download="unseen_unlabeled_60.csv">
              {t('csv.tplUnlabeled')}
            </a>
            <a className="btn-secondary text-center" href={api.csvTemplateUrl(true, 60)} download="unseen_labeled_60.csv">
              {t('csv.tplLabeled')}
            </a>
          </div>

          {error && (
            <div className="mt-4">
              <Notice tone="warn">{error}</Notice>
            </div>
          )}

          <div className="mt-5 border-t border-line pt-4">
            <div className="label-sm text-ink-dim">{t('csv.modesTitle')}</div>
            <div className="mt-2 space-y-3 text-body-sm text-ink-muted">
              <div className="rounded border border-line bg-plane1 px-3 py-2">
                <div className="label-sm text-[#B4C5FF]">{t('csv.mode1Title')}</div>
                <p className="mt-1">{t('csv.mode1Desc')}</p>
              </div>
              <div className="rounded border border-line bg-plane1 px-3 py-2">
                <div className="label-sm text-los">{t('csv.mode2Title')}</div>
                <p className="mt-1">{t('csv.mode2Desc')}</p>
              </div>
              <div>
                <div className="mb-1 text-ink-soft">{t('csv.expectedCols')}</div>
                <pre className="overflow-x-auto rounded border border-line bg-canvas p-2 font-mono text-label-sm text-ink-soft">
{`sample_id,rssi_curr,rssi_mean,rssi_std,rssi_min,rssi_max,rssi_diff
U-0001,-48.0,-47.3,1.10,-49.0,-46.0,-1.0
U-0002,-79.0,-74.8,5.62,-86.0,-68.0,-6.0`}
                </pre>
              </div>
            </div>
          </div>
        </Card>

        {/* ---------- Правая колонка: результаты ---------- */}
        <div className="col-span-4 flex flex-col gap-4 md:col-span-8 xl:col-span-7 xl:gap-6">
          <Card
            id={t('csv.cardResult')}
            right={
              result && (
                <div className="flex items-center gap-2">
                  <span
                    className={`inline-flex h-5 items-center rounded-sm border px-1.5 label-sm ${
                      result.mode === 'labeled'
                        ? 'border-los/40 bg-los/10 text-los'
                        : 'border-accent/40 bg-accent/10 text-[#B4C5FF]'
                    }`}
                  >
                    {result.mode === 'labeled' ? t('csv.badgeMode2') : t('csv.badgeMode1')}
                  </span>
                  <span className="hidden label-sm text-ink-dim sm:inline">
                    {result.model_name?.toUpperCase() ?? MODEL_LABELS[result.model].toUpperCase()}
                    {result.model_version > 0 ? ` · V${result.model_version}` : ''}
                  </span>
                </div>
              )
            }
          >
            {!result ? (
              <EmptyState>{t('csv.emptyResult')}</EmptyState>
            ) : (
              <>
                {result.warning && (
                  <div className="mb-4">
                    <Notice tone="warn">{result.warning}</Notice>
                  </div>
                )}

                {/* Основные счётчики */}
                <div className="grid grid-cols-2 gap-px rounded border border-line bg-line md:grid-cols-4">
                  <div className="bg-plane2 px-3 py-3">
                    <Readout label={t('csv.stTotal')} value={result.valid} unit={result.skipped ? `/ ${result.total}` : ''} small />
                  </div>
                  <div className="bg-plane2 px-3 py-3">
                    <Readout label={t('csv.stLos')} value={fmt(result.pct_los, 1)} unit={`% (${result.n_los})`} tone="los" small />
                  </div>
                  <div className="bg-plane2 px-3 py-3">
                    <Readout label={t('csv.stNlos')} value={fmt(result.pct_nlos, 1)} unit={`% (${result.n_nlos})`} tone="nlos" small />
                  </div>
                  <div className="bg-plane2 px-3 py-3">
                    <Readout
                      label={t('csv.stConf')}
                      value={result.mean_confidence != null ? pct(result.mean_confidence, 1) : '—'}
                      unit="%"
                      tone="accent"
                      small
                    />
                  </div>
                </div>

                {/* Полоса баланса предсказаний */}
                <div className="mt-4">
                  <div className="mb-1 flex justify-between label-sm">
                    <span className="text-los">LOS {fmt(result.pct_los, 1)}%</span>
                    <span className="text-nlos">NLOS {fmt(result.pct_nlos, 1)}%</span>
                  </div>
                  <div className="flex h-2 overflow-hidden rounded-sm border border-line bg-canvas">
                    <div className="h-full bg-los" style={{ width: `${losShare * 100}%` }} />
                    <div className="h-full bg-nlos" style={{ width: `${(1 - losShare) * 100}%` }} />
                  </div>
                </div>

                {/* Проверка признаков */}
                {result.feature_check?.length > 0 && (
                  <div className="mt-4 flex flex-wrap items-center gap-1.5">
                    <span className="label-sm mr-1 text-ink-dim">{t('csv.featuresLabel')}</span>
                    {result.feature_check.map((fc) => (
                      <span
                        key={fc.feature}
                        className="inline-flex h-5 items-center gap-1 rounded-sm border border-line bg-plane1 px-1.5 label-sm text-ink-soft"
                      >
                        <span className="h-1 w-1 rounded-full bg-los" />
                        {fc.feature}
                      </span>
                    ))}
                  </div>
                )}

                {/* Распределение уверенности модели на новых данных */}
                {confBars.length > 0 && (
                  <div className="mt-4">
                    <div className="mb-1.5 flex items-center justify-between label-sm text-ink-dim">
                      <span>{t('csv.confHistTitle')}</span>
                      <span>{t('csv.lowConf', { n: result.low_confidence })}</span>
                    </div>
                    <div className="h-[110px] rounded border border-line bg-canvas px-1 py-1.5">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={confBars} margin={{ top: 6, right: 8, bottom: 0, left: 0 }}>
                          <CartesianGrid {...gridProps} vertical={false} />
                          <XAxis dataKey="bin" {...axisProps} interval={1} />
                          <YAxis {...axisProps} width={30} allowDecimals={false} />
                          <Tooltip
                            content={<ChartTooltip formatter={(v) => `${v} ${units.rows}`} />}
                            cursor={{ fill: 'rgba(148,163,184,0.06)' }}
                            isAnimationActive={false}
                          />
                          <Bar
                            dataKey="count"
                            name={t('csv.rowsSeries')}
                            fill="rgba(37,99,235,0.4)"
                            stroke={COLORS.accent}
                            strokeWidth={1}
                            isAnimationActive={false}
                          />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                )}

                <dl className="mt-4 text-label-md">
                  {[
                    [t('csv.rowFile'), result.filename],
                    [t('csv.rowFormat'), translateCsvFormat(result.input_format)],
                    [t('csv.rowModel'), `${result.model_name} (${translateVersionLabel(result.model_version_label)})`],
                    [t('csv.rowSkipped'), result.skipped],
                  ].map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-4 border-b border-line/50 py-1.5 last:border-0">
                      <dt className="text-ink-dim">{k}</dt>
                      <dd className="truncate text-right text-ink-soft">{v}</dd>
                    </div>
                  ))}
                </dl>

                <a className="btn-primary mt-4 w-full" href={api.downloadUrl(result.id)} download={`classified_${result.filename}`}>
                  {t('csv.downloadBtn')}
                </a>
              </>
            )}
          </Card>

          {/* ---------- Режим 2: честные метрики и Матрица ошибок по файлу ---------- */}
          {result?.mode === 'labeled' && result.metrics && (
            <Card
              id={t('csv.cardEval', { col: result.truth_column })}
              right={
                <span className="label-sm text-ink-dim">
                  {t('csv.evalRight', { ok: result.metrics.n_correct, err: result.metrics.n_errors })}
                </span>
              }
            >
              <div className="grid grid-cols-1 gap-6 md:grid-cols-12">
                <div className="md:col-span-6">
                  <div className="grid grid-cols-2 gap-px rounded border border-line bg-line">
                    <div className="bg-plane1 px-3 py-2.5">
                      <Readout
                        label="TEST ACCURACY"
                        value={pct(result.metrics.accuracy, 2)}
                        unit="%"
                        tone={result.metrics.accuracy >= 0.85 ? 'los' : 'nlos'}
                        small
                      />
                    </div>
                    <div className="bg-plane1 px-3 py-2.5">
                      <Readout label="F1-SCORE" value={pct(result.metrics.f1, 2)} unit="%" tone="accent" small />
                    </div>
                    <div className="bg-plane1 px-3 py-2.5">
                      <Readout label="PRECISION (NLOS)" value={pct(result.metrics.precision, 2)} unit="%" small />
                    </div>
                    <div className="bg-plane1 px-3 py-2.5">
                      <Readout label="RECALL (NLOS)" value={pct(result.metrics.recall, 2)} unit="%" small />
                    </div>
                  </div>
                  <dl className="mt-3 text-label-md">
                    <div className="flex justify-between border-b border-line/50 py-1.5">
                      <dt className="text-ink-dim">ROC-AUC</dt>
                      <dd className="text-ink">
                        {result.metrics.roc_auc != null ? `${pct(result.metrics.roc_auc, 2)} %` : '—'}
                      </dd>
                    </div>
                    <div className="flex justify-between border-b border-line/50 py-1.5">
                      <dt className="text-ink-dim">{t('csv.trueBalance')}</dt>
                      <dd className="text-ink-soft">
                        {result.metrics.true_los} / {result.metrics.true_nlos}
                      </dd>
                    </div>
                    <div className="flex justify-between py-1.5">
                      <dt className="text-ink-dim">{t('csv.errRowsLabel')}</dt>
                      <dd className={result.metrics.n_errors > 0 ? 'text-nlos' : 'text-los'}>
                        {t('csv.errRowsVal', { err: result.metrics.n_errors, total: result.metrics.n_labeled })}
                      </dd>
                    </div>
                  </dl>
                </div>

                <div className="md:col-span-6">
                  <ConfusionMatrix cm={result.metrics.confusion} compact />
                </div>
              </div>
            </Card>
          )}
        </div>

        {/* ---------- Таблица результатов (на всю ширину) ---------- */}
        {result && (
          <Card
            id={t('csv.cardTable', {
              shown: rowsToShow.length,
              total: onlyErrors ? result.metrics?.n_errors ?? 0 : result.total,
            })}
            className="col-span-4 md:col-span-8 xl:col-span-12"
            bodyClass="p-0"
            right={
              result.mode === 'labeled' && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setOnlyErrors(false)}
                    className={!onlyErrors ? 'btn-primary !h-6 !px-2 !text-label-sm' : 'btn-secondary !h-6 !px-2 !text-label-sm'}
                  >
                    {t('csv.btnAllRows', { n: Math.min(result.preview_limit, result.total) })}
                  </button>
                  <button
                    type="button"
                    onClick={() => setOnlyErrors(true)}
                    disabled={!result.metrics?.n_errors}
                    className={onlyErrors ? 'btn-nlos !h-6 !px-2 !text-label-sm bg-nlos/15' : 'btn-nlos !h-6 !px-2 !text-label-sm'}
                  >
                    {t('csv.btnOnlyErrors', { n: result.metrics?.n_errors ?? 0 })}
                  </button>
                </div>
              )
            }
          >
            {rowsToShow.length === 0 ? (
              <div className="p-4">
                <EmptyState>{t('csv.noErrorsEmpty')}</EmptyState>
              </div>
            ) : (
              <div className="max-h-[440px] overflow-auto">
                <table className="w-full whitespace-nowrap text-label-md">
                  <thead className="sticky top-0 bg-plane1">
                    <tr className="border-b border-line text-left text-ink-dim">
                      <th className="px-3 py-2 font-normal">#</th>
                      {result.columns.map((c) => (
                        <th
                          key={c}
                          className={`px-3 py-2 font-normal ${numericCols.has(c.toLowerCase()) ? 'text-right' : ''}`}
                        >
                          {c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rowsToShow.map((row) => {
                      const isErr = Boolean(row._error);
                      return (
                        <tr
                          key={row._row}
                          className={`border-b border-line/50 ${
                            isErr ? 'bg-nlos/15 hover:bg-nlos/20' : 'hover:bg-plane1'
                          }`}
                        >
                          <td className="px-3 py-1.5 text-ink-dim">{row._row}</td>
                          {result.columns.map((c) => {
                            const val = row[c];
                            if (c === 'prediction') {
                              return (
                                <td key={c} className="px-3 py-1.5">
                                  {val ? <StatusChip label={val} /> : <span className="text-ink-dim">—</span>}
                                </td>
                              );
                            }
                            if (c === 'correct') {
                              return (
                                <td key={c} className="px-3 py-1.5">
                                  {val === true ? (
                                    <span className="inline-flex h-5 items-center rounded-sm border border-los/40 bg-los/10 px-1.5 label-sm text-los">
                                      {t('common.correct')}
                                    </span>
                                  ) : val === false ? (
                                    <span className="inline-flex h-5 items-center rounded-sm border border-nlos/40 bg-nlos/10 px-1.5 label-sm text-nlos">
                                      {t('common.error')}
                                    </span>
                                  ) : (
                                    <span className="text-ink-dim">—</span>
                                  )}
                                </td>
                              );
                            }
                            const isNum = typeof val === 'number';
                            return (
                              <td
                                key={c}
                                className={`px-3 py-1.5 ${
                                  isNum ? 'text-right text-ink' : isErr && c === result.truth_column ? 'text-nlos' : 'text-ink-soft'
                                }`}
                              >
                                {val === null || val === undefined
                                  ? '—'
                                  : isNum
                                    ? fmt(val, c === 'p_nlos' || c === 'confidence' ? 3 : 2)
                                    : String(val)}
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        )}
      </Grid>
    </>
  );
}
