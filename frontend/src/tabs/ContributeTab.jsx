import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, fmt, pct } from '../api.js';
import {
  Card,
  EmptyState,
  Grid,
  Notice,
  PageHead,
  Readout,
  Segmented,
  StatusChip,
} from '../components/ui.jsx';
import { useI18n } from '../i18n.jsx';

const inputCls =
  'h-8 w-full rounded border border-line bg-canvas px-2.5 font-mono text-label-md text-ink focus:border-accent focus:outline-none disabled:opacity-40';

const textInputCls =
  'h-8 w-full rounded border border-line bg-canvas px-2.5 text-body-sm text-ink placeholder:text-ink-dim focus:border-accent focus:outline-none disabled:opacity-40';

function parseSeries(raw) {
  if (!raw || !raw.trim()) return [];
  return raw
    .split(/[\s,;]+/)
    .map((s) => s.replace(',', '.').trim())
    .filter(Boolean)
    .map(Number)
    .filter((n) => Number.isFinite(n));
}

function calcSeriesFeatures(arr) {
  if (arr.length < 2) return null;
  const n = arr.length;
  const mean = arr.reduce((a, b) => a + b, 0) / n;
  const variance = arr.reduce((a, b) => a + (b - mean) ** 2, 0) / n;
  return {
    rssi_curr: arr[n - 1],
    rssi_mean: mean,
    rssi_std: Math.sqrt(variance),
    rssi_min: Math.min(...arr),
    rssi_max: Math.max(...arr),
    rssi_diff: arr[n - 1] - arr[n - 2],
  };
}

export default function ContributeTab({ telemetry, notify, onRetrained }) {
  const { t, units, features } = useI18n();

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [retraining, setRetraining] = useState(false);

  // Ручное внесение
  const [entryMode, setEntryMode] = useState('features'); // 'features' | 'series'
  const [label, setLabel] = useState('LOS');
  const [fields, setFields] = useState({
    rssi_curr: '-52',
    rssi_mean: '-52.4',
    rssi_std: '1.2',
    rssi_min: '-55',
    rssi_max: '-50',
    rssi_diff: '0.5',
  });
  const [seriesText, setSeriesText] = useState('-52, -53, -51, -52, -54, -52, -51, -53, -52, -52');
  const [sourceTag, setSourceTag] = useState('manual');
  const [author, setAuthor] = useState('');
  const [location, setLocation] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formErr, setFormErr] = useState(null);
  const [lastAdded, setLastAdded] = useState(null);

  // Пакетный CSV вклад
  const [csvFile, setCsvFile] = useState(null);
  const [csvAuthor, setCsvAuthor] = useState('');
  const [csvLocation, setCsvLocation] = useState('');
  const [csvBusy, setCsvBusy] = useState(false);
  const [csvErr, setCsvErr] = useState(null);
  const [drag, setDrag] = useState(false);
  const csvInputRef = useRef(null);

  // Очистка
  const [confirmClear, setConfirmClear] = useState(false);
  const [deletingId, setDeletingId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.contributions(100);
      setData(res);
    } catch (e) {
      notify(e.message, 'warn');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    load();
  }, [load]);

  const seriesValues = useMemo(() => parseSeries(seriesText), [seriesText]);
  const seriesPreview = useMemo(() => calcSeriesFeatures(seriesValues), [seriesValues]);

  const fillFromLive = () => {
    const f = telemetry?.current?.features;
    const samples = telemetry?.samples ?? [];
    if (!f && samples.length < 2) {
      notify(t('contribute.errNoLive'), 'warn');
      return;
    }
    if (f) {
      setFields({
        rssi_curr: String(fmt(f.rssi_curr, 1)),
        rssi_mean: String(fmt(f.rssi_mean, 2)),
        rssi_std: String(fmt(f.rssi_std, 2)),
        rssi_min: String(fmt(f.rssi_min, 1)),
        rssi_max: String(fmt(f.rssi_max, 1)),
        rssi_diff: String(fmt(f.rssi_diff, 1)),
      });
    }
    if (samples.length >= 2) {
      const tail = samples.slice(-10).map((p) => Number(p.rssi).toFixed(1));
      setSeriesText(tail.join(', '));
    }
    setSourceTag('live_window');
    notify(t('contribute.filledLive'), 'info');
  };

  const handleFieldChange = (k, v) => {
    setFields((prev) => ({ ...prev, [k]: v }));
    setSourceTag('manual');
  };

  const submitManual = async (e) => {
    e.preventDefault();
    setFormErr(null);

    let payload;
    if (entryMode === 'series') {
      if (seriesValues.length < 2 || seriesValues.length > 60) {
        setFormErr(t('contribute.errSeriesLen'));
        return;
      }
      if (seriesValues.some((v) => v < -120 || v > 0)) {
        setFormErr(t('contribute.errRssiRange'));
        return;
      }
      payload = {
        label,
        rssi_series: seriesValues,
        source: sourceTag,
        author: author.trim(),
        location: location.trim(),
        note: note.trim(),
      };
    } else {
      const nums = {};
      for (const k of Object.keys(fields)) {
        const val = Number(fields[k]);
        if (!Number.isFinite(val)) {
          setFormErr(t('contribute.errNumber', { field: k }));
          return;
        }
        nums[k] = val;
      }
      if (nums.rssi_min > nums.rssi_max) {
        setFormErr(t('contribute.errMinMax'));
        return;
      }
      payload = {
        label,
        ...nums,
        source: sourceTag,
        author: author.trim(),
        location: location.trim(),
        note: note.trim(),
      };
    }

    setSubmitting(true);
    try {
      const res = await api.addManualContribution(payload);
      setLastAdded(res);
      setNote('');
      notify(t('contribute.toastAdded', { label: res.label, total: res.total }), 'ok');
      await load();
    } catch (err) {
      setFormErr(err.message);
      notify(err.message, 'warn');
    } finally {
      setSubmitting(false);
    }
  };

  const pickCsv = (f) => {
    if (!f) return;
    if (!f.name.toLowerCase().endsWith('.csv')) {
      setCsvErr(t('csv.errExt'));
      return;
    }
    setCsvErr(null);
    setCsvFile(f);
  };

  const submitCsv = async () => {
    if (!csvFile) return;
    setCsvBusy(true);
    setCsvErr(null);
    try {
      const res = await api.addCsvContribution(csvFile, {
        author: csvAuthor.trim(),
        location: csvLocation.trim(),
      });
      setCsvFile(null);
      if (csvInputRef.current) csvInputRef.current.value = '';
      notify(
        t('contribute.toastCsvAdded', { added: res.added, los: res.n_los, nlos: res.n_nlos, total: res.total }),
        'ok',
      );
      await load();
    } catch (err) {
      setCsvErr(err.message);
      notify(err.message, 'warn');
    } finally {
      setCsvBusy(false);
    }
  };

  const handleDelete = async (id) => {
    setDeletingId(id);
    try {
      await api.deleteContribution(id);
      notify(t('contribute.toastDeleted'), 'info');
      await load();
    } catch (err) {
      notify(err.message, 'warn');
    } finally {
      setDeletingId(null);
    }
  };

  const handleClearAll = async () => {
    if (!confirmClear) {
      setConfirmClear(true);
      setTimeout(() => setConfirmClear(false), 5000);
      return;
    }
    setConfirmClear(false);
    try {
      await api.clearContributions();
      setLastAdded(null);
      notify(t('contribute.toastCleared'), 'info');
      await load();
    } catch (err) {
      notify(err.message, 'warn');
    }
  };

  const handleRetrain = async () => {
    setRetraining(true);
    try {
      const r = await api.retrain();
      notify(t('toast.retrained', { total: r.dataset.n_total, user: r.dataset.n_user }), 'ok');
      onRetrained?.();
      await load();
    } catch (err) {
      notify(err.message, 'warn');
    } finally {
      setRetraining(false);
    }
  };

  const formatSource = (src) => {
    if (src === 'manual') return t('contribute.srcManual');
    if (src === 'csv') return t('contribute.srcCsv');
    if (src === 'live_window') return t('contribute.srcLiveWin');
    if (src === 'wifi' || src?.startsWith('real')) return t('contribute.srcRealWifi');
    if (src?.startsWith('sim') || src === 'fallback') return t('contribute.srcSim');
    return src || '—';
  };

  const formatBytes = (b) =>
    b < 1024
      ? `${b} ${units.b}`
      : b < 1048576
        ? `${(b / 1024).toFixed(1)} ${units.kb}`
        : `${(b / 1048576).toFixed(2)} ${units.mb}`;

  const featureKeys = ['rssi_curr', 'rssi_mean', 'rssi_std', 'rssi_min', 'rssi_max', 'rssi_diff'];

  return (
    <>
      <PageHead
        code={t('contribute.code')}
        title={t('contribute.title')}
        desc={t('contribute.desc')}
        right={
          <button
            type="button"
            className="btn-primary"
            disabled={retraining}
            onClick={handleRetrain}
          >
            {retraining ? t('arena.training') : t('contribute.retrainBtn')}
          </button>
        }
      />

      <Grid>
        {/* ---------- CT-01: Статистика вклада ---------- */}
        <Card
          id={t('contribute.cardStats')}
          className="col-span-4 md:col-span-8 xl:col-span-12"
          bodyClass="p-0"
          right={
            data?.n_pending > 0 ? (
              <span className="inline-flex h-5 items-center rounded-sm border border-accent/40 bg-accent/10 px-2 label-sm text-[#B4C5FF]">
                {t('contribute.pendingBadge', { n: data.n_pending })}
              </span>
            ) : (
              <span className="label-sm text-ink-dim">{t('contribute.syncedBadge')}</span>
            )
          }
        >
          <div className="grid grid-cols-2 gap-px bg-line md:grid-cols-4">
            <div className="bg-plane2 px-4 py-3.5">
              <Readout label={t('contribute.stTotal')} value={data?.total ?? 0} unit={units.smpl} />
            </div>
            <div className="bg-plane2 px-4 py-3.5">
              <Readout label={t('contribute.stLos')} value={data?.n_los ?? 0} unit={units.smpl} tone="los" />
            </div>
            <div className="bg-plane2 px-4 py-3.5">
              <Readout label={t('contribute.stNlos')} value={data?.n_nlos ?? 0} unit={units.smpl} tone="nlos" />
            </div>
            <div className="bg-plane2 px-4 py-3.5">
              <Readout
                label={t('contribute.stPending')}
                value={data?.n_pending ?? 0}
                unit={t('contribute.trainedUnit', { n: data?.n_trained ?? 0 })}
                tone={data?.n_pending > 0 ? 'accent' : 'muted'}
              />
            </div>
          </div>
        </Card>

        {/* ---------- CT-02: Добавить замер вручную ---------- */}
        <Card
          id={t('contribute.cardManual')}
          className="col-span-4 md:col-span-8 xl:col-span-7"
          right={
            <button type="button" className="btn-secondary !h-6 !px-2 !text-label-sm" onClick={fillFromLive}>
              {t('contribute.fillLiveBtn')}
            </button>
          }
        >
          <form onSubmit={submitManual} className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="label-sm text-ink-dim">{t('contribute.entryModeLabel')}</span>
              <Segmented
                size="sm"
                value={entryMode}
                onChange={(v) => {
                  setEntryMode(v);
                  setFormErr(null);
                }}
                options={[
                  { value: 'features', label: t('contribute.modeFeatures') },
                  { value: 'series', label: t('contribute.modeSeries') },
                ]}
              />
            </div>

            {entryMode === 'features' ? (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {featureKeys.map((k) => (
                  <div key={k}>
                    <label className="mb-1 flex items-center justify-between label-sm text-ink-dim">
                      <span>{k}</span>
                      <span className="text-ink-muted">{features[k]?.unit ?? ''}</span>
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      value={fields[k]}
                      onChange={(e) => handleFieldChange(k, e.target.value)}
                      className={inputCls}
                    />
                    <div className="mt-0.5 truncate text-[11px] text-ink-dim">{features[k]?.label}</div>
                  </div>
                ))}
              </div>
            ) : (
              <div>
                <label className="mb-1 flex items-center justify-between label-sm text-ink-dim">
                  <span>{t('contribute.seriesLabel')}</span>
                  <span className="text-ink-muted">{t('contribute.seriesCount', { n: seriesValues.length })}</span>
                </label>
                <textarea
                  rows={3}
                  value={seriesText}
                  onChange={(e) => {
                    setSeriesText(e.target.value);
                    setSourceTag('manual');
                  }}
                  placeholder="-52, -53, -51, -52, -54, -52, -51, -53, -52, -52"
                  className="w-full rounded border border-line bg-canvas p-2.5 font-mono text-label-md text-ink placeholder:text-ink-dim focus:border-accent focus:outline-none"
                />
                {seriesPreview && (
                  <div className="mt-2 grid grid-cols-3 gap-px rounded border border-line bg-line sm:grid-cols-6">
                    {featureKeys.map((k) => (
                      <div key={k} className="bg-plane1 px-2 py-1.5 text-center">
                        <div className="text-[9px] font-mono text-ink-dim">{k.replace('rssi_', '')}</div>
                        <div className="font-mono text-label-md tabular-nums text-ink">{fmt(seriesPreview[k], 1)}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Выбор истинного класса */}
            <div>
              <div className="mb-1.5 label-sm text-ink-dim">{t('contribute.trueClassLabel')}</div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setLabel('LOS')}
                  className={
                    label === 'LOS'
                      ? 'btn h-9 border border-los bg-los/15 text-los'
                      : 'btn-los h-9'
                  }
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-los" />
                  {t('common.losFull')}
                </button>
                <button
                  type="button"
                  onClick={() => setLabel('NLOS')}
                  className={
                    label === 'NLOS'
                      ? 'btn h-9 border border-nlos bg-nlos/15 text-nlos'
                      : 'btn-nlos h-9'
                  }
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-nlos" />
                  {t('common.nlosFull')}
                </button>
              </div>
            </div>

            {/* Метаданные вклада */}
            <div className="grid grid-cols-1 gap-3 border-t border-line pt-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block label-sm text-ink-dim">{t('contribute.authorLabel')}</label>
                <input
                  type="text"
                  maxLength={80}
                  value={author}
                  onChange={(e) => setAuthor(e.target.value)}
                  placeholder={t('contribute.authorPh')}
                  className={textInputCls}
                />
              </div>
              <div>
                <label className="mb-1 block label-sm text-ink-dim">{t('contribute.locationLabel')}</label>
                <input
                  type="text"
                  maxLength={80}
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder={t('contribute.locationPh')}
                  className={textInputCls}
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block label-sm text-ink-dim">{t('contribute.noteLabel')}</label>
                <input
                  type="text"
                  maxLength={200}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder={t('contribute.notePh')}
                  className={textInputCls}
                />
              </div>
            </div>

            {formErr && <Notice tone="warn">{formErr}</Notice>}

            <button type="submit" className="btn-primary w-full" disabled={submitting}>
              {submitting ? t('contribute.submitting') : t('contribute.submitBtn')}
            </button>

            {lastAdded?.verdict && (
              <div className="rounded border border-line bg-plane1 px-3 py-2.5 text-body-sm">
                <div className="label-sm text-ink-dim">{t('contribute.verdictTitle')}</div>
                <div className="mt-1.5 flex flex-wrap items-center gap-4 font-mono text-label-md">
                  <span className="flex items-center gap-1.5 text-ink-muted">
                    RF: <StatusChip label={lastAdded.verdict.rf.label} /> ({pct(lastAdded.verdict.rf.confidence, 1)}%)
                  </span>
                  <span className="flex items-center gap-1.5 text-ink-muted">
                    SVM: <StatusChip label={lastAdded.verdict.svm.label} /> ({pct(lastAdded.verdict.svm.confidence, 1)}%)
                  </span>
                </div>
              </div>
            )}
          </form>
        </Card>

        {/* ---------- CT-03: Загрузка размеченного CSV в обучающий датасет ---------- */}
        <Card id={t('contribute.cardCsv')} className="col-span-4 md:col-span-8 xl:col-span-5">
          <div
            role="button"
            tabIndex={0}
            onClick={() => csvInputRef.current?.click()}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && csvInputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDrag(true);
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDrag(false);
              pickCsv(e.dataTransfer.files?.[0]);
            }}
            className={`flex cursor-pointer flex-col items-center justify-center rounded border border-dashed px-4 py-7 text-center transition-colors duration-75 ease-linear ${
              drag ? 'border-accent bg-accent/10' : 'border-line bg-canvas hover:border-overlay'
            }`}
          >
            <input
              ref={csvInputRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => pickCsv(e.target.files?.[0])}
            />
            <div className="font-mono text-label-lg text-ink">
              {csvFile ? csvFile.name : t('contribute.csvDropTitle')}
            </div>
            <div className="mt-1 text-body-sm text-ink-dim">
              {csvFile ? <span className="font-mono">{formatBytes(csvFile.size)}</span> : t('contribute.csvDropSub')}
            </div>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block label-sm text-ink-dim">{t('contribute.authorLabel')}</label>
              <input
                type="text"
                maxLength={80}
                value={csvAuthor}
                onChange={(e) => setCsvAuthor(e.target.value)}
                placeholder={t('contribute.authorPh')}
                className={textInputCls}
              />
            </div>
            <div>
              <label className="mb-1 block label-sm text-ink-dim">{t('contribute.locationLabel')}</label>
              <input
                type="text"
                maxLength={80}
                value={csvLocation}
                onChange={(e) => setCsvLocation(e.target.value)}
                placeholder={t('contribute.locationPh')}
                className={textInputCls}
              />
            </div>
          </div>

          {csvErr && (
            <div className="mt-3">
              <Notice tone="warn">{csvErr}</Notice>
            </div>
          )}

          <div className="mt-4 flex flex-col gap-2">
            <button
              type="button"
              className="btn-primary w-full"
              disabled={!csvFile || csvBusy}
              onClick={submitCsv}
            >
              {csvBusy ? t('csv.processing') : t('contribute.csvSubmitBtn')}
            </button>
            <a className="btn-secondary w-full" href={api.csvTemplateUrl(true, 20)} download="contribute_template_20.csv">
              {t('contribute.csvTemplateBtn')}
            </a>
          </div>

          <div className="mt-4 rounded border border-line bg-plane1 px-3 py-2.5 text-body-sm text-ink-muted">
            <div className="label-sm text-ink-soft">{t('contribute.csvHintTitle')}</div>
            <p className="mt-1">{t('contribute.csvHintBody')}</p>
          </div>
        </Card>

        {/* ---------- CT-04: Журнал внесённых замеров ---------- */}
        <Card
          id={t('contribute.cardLog', { shown: data?.items?.length ?? 0, total: data?.total ?? 0 })}
          className="col-span-4 md:col-span-8 xl:col-span-12"
          bodyClass="p-0"
          right={
            data?.total > 0 && (
              <button
                type="button"
                className={confirmClear ? 'btn-nlos !h-6 !px-2 !text-label-sm bg-nlos/15' : 'btn-secondary !h-6 !px-2 !text-label-sm'}
                onClick={handleClearAll}
              >
                {confirmClear ? t('contribute.confirmClearBtn') : t('contribute.clearAllBtn')}
              </button>
            )
          }
        >
          {loading && !data ? (
            <div className="p-4">
              <EmptyState>{t('contribute.loading')}</EmptyState>
            </div>
          ) : !data?.items?.length ? (
            <div className="p-4">
              <EmptyState>{t('contribute.emptyLog')}</EmptyState>
            </div>
          ) : (
            <div className="max-h-[420px] overflow-auto">
              <table className="w-full whitespace-nowrap text-label-md">
                <thead className="sticky top-0 bg-plane1">
                  <tr className="border-b border-line text-left text-ink-dim">
                    <th className="px-3 py-2 font-normal">#</th>
                    <th className="px-3 py-2 font-normal">{t('contribute.colTime')}</th>
                    <th className="px-3 py-2 font-normal">{t('contribute.colSource')}</th>
                    <th className="px-3 py-2 font-normal">{t('contribute.colClass')}</th>
                    <th className="px-3 py-2 text-right font-normal">MEAN, dBm</th>
                    <th className="px-3 py-2 text-right font-normal">σ, dB</th>
                    <th className="px-3 py-2 text-right font-normal">MIN / MAX</th>
                    <th className="px-3 py-2 font-normal">{t('contribute.colAuthorLoc')}</th>
                    <th className="px-3 py-2 font-normal">{t('contribute.colNote')}</th>
                    <th className="px-3 py-2 text-right font-normal">{t('contribute.colAction')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((item) => (
                    <tr key={item.id} className="border-b border-line/50 hover:bg-plane1/60 last:border-0">
                      <td className="px-3 py-1.5 text-ink-dim">{item.id + 1}</td>
                      <td className="px-3 py-1.5 text-ink-muted">{item.timestamp?.replace('T', ' ') || '—'}</td>
                      <td className="px-3 py-1.5 text-ink-soft">{formatSource(item.source)}</td>
                      <td className="px-3 py-1.5">
                        <StatusChip label={item.label} />
                      </td>
                      <td className="px-3 py-1.5 text-right text-ink">{fmt(item.rssi_mean, 1)}</td>
                      <td className="px-3 py-1.5 text-right text-ink-soft">{fmt(item.rssi_std, 2)}</td>
                      <td className="px-3 py-1.5 text-right text-ink-muted">
                        {fmt(item.rssi_min, 0)} / {fmt(item.rssi_max, 0)}
                      </td>
                      <td className="max-w-[200px] truncate px-3 py-1.5 font-body text-body-sm text-ink-soft">
                        {[item.author, item.location].filter(Boolean).join(' · ') || '—'}
                      </td>
                      <td className="max-w-[220px] truncate px-3 py-1.5 font-body text-body-sm text-ink-muted">
                        {item.note || '—'}
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        <button
                          type="button"
                          disabled={deletingId === item.id}
                          onClick={() => handleDelete(item.id)}
                          className="btn-secondary !h-6 !px-2 !text-label-sm hover:border-nlos hover:text-nlos"
                        >
                          {t('contribute.deleteBtn')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </Grid>
    </>
  );
}
