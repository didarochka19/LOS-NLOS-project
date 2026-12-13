import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import { api, COLORS, fmt } from '../api.js';
import {
  axisProps,
  Card,
  EmptyState,
  gridProps,
  Grid,
  PageHead,
  Readout,
  Toggle,
} from '../components/ui.jsx';
import { useI18n } from '../i18n.jsx';

const selectCls =
  'h-8 rounded border border-line bg-canvas px-2.5 font-mono text-label-md text-ink focus:border-accent focus:outline-none';

function corrCellBg(r) {
  if (r === null || r === undefined || Number.isNaN(r)) return 'rgba(15, 23, 42, 0.6)';
  const a = Math.min(0.62, 0.06 + Math.abs(r) * 0.56);
  return r >= 0 ? `rgba(37, 99, 235, ${a.toFixed(3)})` : `rgba(244, 63, 94, ${a.toFixed(3)})`;
}

export default function EdaTab({ notify }) {
  const { t, features } = useI18n();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [includeUser, setIncludeUser] = useState(true);
  const [bins, setBins] = useState(30);

  const [histFeature, setHistFeature] = useState('rssi_mean');
  const [scatterX, setScatterX] = useState('rssi_mean');
  const [scatterY, setScatterY] = useState('delay_spread_ns');
  const [hoveredCell, setHoveredCell] = useState(null);

  const corrStrength = (r) => {
    if (r == null) return '—';
    const a = Math.abs(r);
    if (a >= 0.8) return t('eda.strVeryStrong');
    if (a >= 0.6) return t('eda.strStrong');
    if (a >= 0.35) return t('eda.strModerate');
    if (a >= 0.15) return t('eda.strWeak');
    return t('eda.strNone');
  };

  const getFeatMeta = useCallback(
    (name, fallback = {}) => ({
      label: features[name]?.label ?? fallback.label ?? name,
      unit: features[name]?.unit ?? fallback.unit ?? '',
    }),
    [features],
  );

  const load = useCallback(
    async (incUser = includeUser, b = bins) => {
      setLoading(true);
      setError(null);
      try {
        const res = await api.eda(incUser, b, 1500);
        setData(res);
        const cols = (res.features ?? []).map((f) => f.feature);
        if (cols.length) {
          setHistFeature((prev) => (cols.includes(prev) ? prev : cols[0]));
          setScatterX((prev) => (cols.includes(prev) ? prev : cols[0]));
          setScatterY((prev) =>
            cols.includes(prev)
              ? prev
              : cols.includes('delay_spread_ns')
                ? 'delay_spread_ns'
                : cols[Math.min(2, cols.length - 1)],
          );
        }
      } catch (e) {
        setError(e.message);
      } finally {
        setLoading(false);
      }
    },
    [includeUser, bins],
  );

  useEffect(() => {
    load(includeUser, bins);
  }, [includeUser, bins, load]);

  const featureMap = useMemo(() => {
    const m = {};
    for (const f of data?.features ?? []) m[f.feature] = f;
    return m;
  }, [data]);

  const histData = useMemo(() => {
    const raw = data?.histograms?.[histFeature] ?? [];
    return raw.map((b) => ({
      mid: b.mid,
      range: `${fmt(b.x0, 1)} … ${fmt(b.x1, 1)}`,
      LOS: b.los,
      NLOS: b.nlos,
      losPct: b.los_share != null ? Number((b.los_share * 100).toFixed(2)) : 0,
      nlosPct: b.nlos_share != null ? Number((b.nlos_share * 100).toFixed(2)) : 0,
    }));
  }, [data, histFeature]);

  const { scatterLos, scatterNlos } = useMemo(() => {
    const pts = data?.scatter ?? [];
    const los = [];
    const nlos = [];
    for (const p of pts) {
      const xv = p[scatterX];
      const yv = p[scatterY];
      if (xv === null || xv === undefined || yv === null || yv === undefined) continue;
      const item = { x: xv, y: yv, label: p.label };
      if (p.label === 0) los.push(item);
      else nlos.push(item);
    }
    return { scatterLos: los, scatterNlos: nlos };
  }, [data, scatterX, scatterY]);

  if (error) return <EmptyState>{error}</EmptyState>;
  if (!data && loading) return <EmptyState>{t('eda.loading')}</EmptyState>;
  if (!data) return null;

  const s = data.summary;
  const cb = s.class_balance;
  const corrCols = data.correlation?.columns ?? [];
  const corrMat = data.correlation?.matrix ?? [];
  const histMeta = getFeatMeta(histFeature, featureMap[histFeature]);
  const xMeta = getFeatMeta(scatterX, featureMap[scatterX]);
  const yMeta = getFeatMeta(scatterY, featureMap[scatterY]);

  const handleCorrClick = (rIdx, cIdx) => {
    const f1 = corrCols[rIdx];
    const f2 = corrCols[cIdx];
    if (f1 === 'label' || f2 === 'label' || f1 === f2) return;
    setScatterX(f1);
    setScatterY(f2);
    notify?.(t('eda.toastScatter', { x: f1, y: f2 }), 'info');
  };

  return (
    <>
      <PageHead
        code={t('eda.code')}
        title={t('eda.title')}
        desc={t('eda.desc')}
        right={
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2 rounded border border-line bg-plane1 px-3 py-1.5">
              <span className="label-sm text-ink-muted">{t('eda.includeUser', { n: s.n_user })}</span>
              <Toggle checked={includeUser} onChange={setIncludeUser} ariaLabel={t('eda.includeUserAria')} />
            </div>
            <button type="button" className="btn-secondary" disabled={loading} onClick={() => load(includeUser, bins)}>
              {loading ? t('eda.refreshing') : t('eda.refreshBtn')}
            </button>
          </div>
        }
      />

      <Grid>
        {/* ---------- 1. Сводные карточки ---------- */}
        <Card id={t('eda.cardSummary')} className="col-span-4 md:col-span-8 xl:col-span-12" bodyClass="p-0">
          <div className="grid grid-cols-2 gap-px bg-line md:grid-cols-4">
            <div className="bg-plane2 px-4 py-3.5">
              <Readout
                label={t('eda.stRows')}
                value={s.n_rows}
                unit={s.n_user > 0 ? t('eda.userUnit', { n: s.n_user }) : t('eda.recordsUnit')}
              />
            </div>
            <div className="bg-plane2 px-4 py-3.5">
              <Readout
                label={t('eda.stFeatures')}
                value={s.n_features}
                unit={t('eda.featUnit', { m: s.n_model_features, a: s.n_aux_features })}
                tone="accent"
              />
            </div>
            <div className="bg-plane2 px-4 py-3.5">
              <Readout
                label={t('eda.stMissing')}
                value={s.n_missing}
                unit={s.n_missing > 0 ? t('eda.missingRows', { n: s.n_rows_with_missing }) : t('eda.noMissing')}
                tone={s.n_missing > 0 ? 'nlos' : 'los'}
              />
            </div>
            <div className="bg-plane2 px-4 py-3.5">
              <div className="label-sm text-ink-dim">{t('eda.stBalance')}</div>
              <div className="mt-1 flex items-baseline justify-between font-mono text-label-lg tabular-nums">
                <span className="text-los">
                  LOS {cb.LOS} <span className="text-label-sm">({fmt(cb.los_pct, 1)}%)</span>
                </span>
                <span className="text-nlos">
                  NLOS {cb.NLOS} <span className="text-label-sm">({fmt(cb.nlos_pct, 1)}%)</span>
                </span>
              </div>
              <div className="mt-2 flex h-2 overflow-hidden rounded-sm border border-line bg-canvas">
                <div className="h-full bg-los" style={{ width: `${cb.los_pct}%` }} />
                <div className="h-full bg-nlos" style={{ width: `${cb.nlos_pct}%` }} />
              </div>
            </div>
          </div>
        </Card>

        {/* ---------- 2. Таблица описательной статистики ---------- */}
        <Card
          id={t('eda.cardDescribe')}
          className="col-span-4 md:col-span-8 xl:col-span-12"
          bodyClass="p-0"
          right={<span className="label-sm text-ink-dim">{t('eda.duplicates', { n: s.n_duplicates })}</span>}
        >
          <div className="overflow-x-auto">
            <table className="w-full whitespace-nowrap text-label-md">
              <thead>
                <tr className="border-b border-line bg-plane1 text-left text-ink-dim">
                  <th className="px-4 py-2 font-normal">{t('eda.colFeature')}</th>
                  <th className="px-3 py-2 text-right font-normal">NaN</th>
                  <th className="px-3 py-2 text-right font-normal">MEAN</th>
                  <th className="px-3 py-2 text-right font-normal">STD</th>
                  <th className="px-3 py-2 text-right font-normal">MIN</th>
                  <th className="px-3 py-2 text-right font-normal">25%</th>
                  <th className="px-3 py-2 text-right font-normal">{t('eda.colMedian')}</th>
                  <th className="px-3 py-2 text-right font-normal">75%</th>
                  <th className="px-3 py-2 text-right font-normal">MAX</th>
                  <th className="px-3 py-2 text-right font-normal">{t('eda.colMeanClass')}</th>
                  <th className="px-4 py-2 text-right font-normal">{t('eda.colAuc')}</th>
                </tr>
              </thead>
              <tbody>
                {data.describe.map((row) => {
                  const fm = getFeatMeta(row.feature, row);
                  return (
                    <tr key={row.feature} className="border-b border-line/50 hover:bg-plane1/60 last:border-0">
                      <td className="px-4 py-2">
                        <div className="flex items-center gap-2">
                          <span className="text-ink">{row.feature}</span>
                          <span
                            className={`inline-flex h-4 items-center rounded-sm border px-1 text-[9px] uppercase ${
                              row.group === 'model'
                                ? 'border-accent/40 bg-accent/10 text-[#B4C5FF]'
                                : 'border-line bg-canvas text-ink-dim'
                            }`}
                          >
                            {row.group === 'model' ? t('eda.grpModel') : t('eda.grpChannel')}
                          </span>
                        </div>
                        <div className="font-body text-[11px] text-ink-dim">
                          {fm.label}
                          {fm.unit ? `, ${fm.unit}` : ''}
                        </div>
                      </td>
                      <td className={`px-3 py-2 text-right ${row.missing > 0 ? 'text-nlos' : 'text-ink-dim'}`}>
                        {row.missing}
                      </td>
                      <td className="px-3 py-2 text-right text-ink">{fmt(row.mean, 2)}</td>
                      <td className="px-3 py-2 text-right text-ink-soft">{fmt(row.std, 2)}</td>
                      <td className="px-3 py-2 text-right text-ink-muted">{fmt(row.min, 2)}</td>
                      <td className="px-3 py-2 text-right text-ink-muted">{fmt(row.q25, 2)}</td>
                      <td className="px-3 py-2 text-right text-ink">{fmt(row.median, 2)}</td>
                      <td className="px-3 py-2 text-right text-ink-muted">{fmt(row.q75, 2)}</td>
                      <td className="px-3 py-2 text-right text-ink-muted">{fmt(row.max, 2)}</td>
                      <td className="px-3 py-2 text-right">
                        <span className="text-los">{fmt(row.mean_los, 1)}</span>
                        <span className="mx-1 text-ink-dim">/</span>
                        <span className="text-nlos">{fmt(row.mean_nlos, 1)}</span>
                      </td>
                      <td className="px-4 py-2 text-right">
                        {row.separability_auc != null ? (
                          <span className={row.separability_auc >= 0.85 ? 'text-los' : 'text-ink-soft'}>
                            {fmt(row.separability_auc, 3)}{' '}
                            <span className="text-label-sm text-ink-dim">{row.direction}</span>
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>

        {/* ---------- 3. Гистограммы распределений по классам ---------- */}
        <Card
          id={t('eda.cardHist')}
          className="col-span-4 md:col-span-8 xl:col-span-6"
          right={
            <div className="flex items-center gap-2">
              <span className="flex items-center gap-1 label-sm text-los">
                <span className="h-1.5 w-1.5 rounded-full bg-los" />LOS
              </span>
              <span className="flex items-center gap-1 label-sm text-nlos">
                <span className="h-1.5 w-1.5 rounded-full bg-nlos" />NLOS
              </span>
            </div>
          }
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="label-sm text-ink-dim">{t('eda.featureLabel')}</span>
              <select value={histFeature} onChange={(e) => setHistFeature(e.target.value)} className={selectCls}>
                {data.features.map((f) => {
                  const fm = getFeatMeta(f.feature, f);
                  return (
                    <option key={f.feature} value={f.feature}>
                      {f.feature} — {fm.label}
                    </option>
                  );
                })}
              </select>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="label-sm text-ink-dim">{t('eda.binsLabel')}</span>
              {[20, 30, 45].map((b) => (
                <button
                  key={b}
                  type="button"
                  onClick={() => setBins(b)}
                  className={
                    bins === b
                      ? 'btn-primary !h-7 !px-2 !text-label-sm'
                      : 'btn-secondary !h-7 !px-2 !text-label-sm'
                  }
                >
                  {b}
                </button>
              ))}
            </div>
          </div>

          <div className="h-[310px] rounded border border-line bg-canvas px-1 py-2">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={histData} margin={{ top: 10, right: 16, bottom: 20, left: 0 }}>
                <CartesianGrid {...gridProps} />
                <XAxis
                  dataKey="mid"
                  {...axisProps}
                  tickFormatter={(v) => fmt(v, 1)}
                  label={{
                    value: `${histFeature}${histMeta.unit ? `, ${histMeta.unit}` : ''}`,
                    position: 'insideBottom',
                    offset: -12,
                    fill: COLORS.dim,
                    fontSize: 10,
                  }}
                />
                <YAxis {...axisProps} width={42} allowDecimals={false} />
                <Tooltip
                  cursor={{ stroke: COLORS.overlay, strokeWidth: 1 }}
                  isAnimationActive={false}
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const d = payload[0].payload;
                    return (
                      <div className="rounded border border-overlay bg-canvas px-3 py-2 font-mono text-label-md tabular-nums">
                        <div className="mb-1 text-ink-dim">
                          {histFeature}: [{d.range}]
                        </div>
                        <div className="flex justify-between gap-4 text-los">
                          <span>LOS</span>
                          <span>
                            {d.LOS} ({d.losPct}%)
                          </span>
                        </div>
                        <div className="flex justify-between gap-4 text-nlos">
                          <span>NLOS</span>
                          <span>
                            {d.NLOS} ({d.nlosPct}%)
                          </span>
                        </div>
                      </div>
                    );
                  }}
                />
                <Area
                  type="step"
                  dataKey="LOS"
                  name="LOS"
                  stroke={COLORS.los}
                  strokeWidth={1.5}
                  fill={COLORS.los}
                  fillOpacity={0.28}
                  isAnimationActive={false}
                />
                <Area
                  type="step"
                  dataKey="NLOS"
                  name="NLOS"
                  stroke={COLORS.nlos}
                  strokeWidth={1.5}
                  fill={COLORS.nlos}
                  fillOpacity={0.28}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-2.5 text-body-sm text-ink-dim">
            {t('eda.histNote')}
            <code className="text-ink-soft">{histFeature}</code> ({histMeta.label}).
          </p>
        </Card>

        {/* ---------- 4. Диаграмма рассеяния (Scatter Plot) ---------- */}
        <Card
          id={t('eda.cardScatter')}
          className="col-span-4 md:col-span-8 xl:col-span-6"
          right={
            <span className="label-sm text-ink-dim">
              {t('eda.pointsCount', { shown: scatterLos.length + scatterNlos.length, total: data.scatter_total })}
            </span>
          }
        >
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5">
              <span className="label-sm text-ink-dim">{t('eda.axisX')}</span>
              <select value={scatterX} onChange={(e) => setScatterX(e.target.value)} className={selectCls}>
                {data.features.map((f) => (
                  <option key={f.feature} value={f.feature}>
                    {f.feature}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="label-sm text-ink-dim">{t('eda.axisY')}</span>
              <select value={scatterY} onChange={(e) => setScatterY(e.target.value)} className={selectCls}>
                {data.features.map((f) => (
                  <option key={f.feature} value={f.feature}>
                    {f.feature}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              className="btn-secondary !h-8 !px-2 !text-label-sm"
              onClick={() => {
                setScatterX(scatterY);
                setScatterY(scatterX);
              }}
            >
              X ↔ Y
            </button>
          </div>

          <div className="h-[310px] rounded border border-line bg-canvas px-1 py-2">
            <ResponsiveContainer width="100%" height="100%">
              <ScatterChart margin={{ top: 10, right: 20, bottom: 20, left: 4 }}>
                <CartesianGrid {...gridProps} />
                <XAxis
                  type="number"
                  dataKey="x"
                  name={scatterX}
                  {...axisProps}
                  domain={['auto', 'auto']}
                  tickFormatter={(v) => fmt(v, 1)}
                  label={{
                    value: `${scatterX}${xMeta.unit ? `, ${xMeta.unit}` : ''}`,
                    position: 'insideBottom',
                    offset: -12,
                    fill: COLORS.dim,
                    fontSize: 10,
                  }}
                />
                <YAxis
                  type="number"
                  dataKey="y"
                  name={scatterY}
                  {...axisProps}
                  width={46}
                  domain={['auto', 'auto']}
                  tickFormatter={(v) => fmt(v, 1)}
                  label={{
                    value: `${scatterY}${yMeta.unit ? `, ${yMeta.unit}` : ''}`,
                    angle: -90,
                    position: 'insideLeft',
                    offset: 10,
                    fill: COLORS.dim,
                    fontSize: 10,
                  }}
                />
                <ZAxis range={[12, 12]} />
                <Tooltip
                  cursor={{ stroke: COLORS.overlay, strokeWidth: 1 }}
                  isAnimationActive={false}
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const p = payload[0].payload;
                    return (
                      <div className="rounded border border-overlay bg-canvas px-3 py-2 font-mono text-label-md tabular-nums">
                        <div className={p.label === 0 ? 'text-los' : 'text-nlos'}>
                          {p.label === 0 ? 'LOS (0)' : 'NLOS (1)'}
                        </div>
                        <div className="text-ink-soft">
                          {scatterX}: {fmt(p.x, 2)} {xMeta.unit}
                        </div>
                        <div className="text-ink-soft">
                          {scatterY}: {fmt(p.y, 2)} {yMeta.unit}
                        </div>
                      </div>
                    );
                  }}
                />
                <Scatter name="LOS" data={scatterLos} fill={COLORS.los} fillOpacity={0.5} isAnimationActive={false} />
                <Scatter name="NLOS" data={scatterNlos} fill={COLORS.nlos} fillOpacity={0.5} isAnimationActive={false} />
              </ScatterChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-2.5 text-body-sm text-ink-dim">{t('eda.scatterTip')}</p>
        </Card>

        {/* ---------- 5. Тепловая карта корреляций Пирсона ---------- */}
        <Card
          id={t('eda.cardCorr')}
          className="col-span-4 md:col-span-8 xl:col-span-12"
          right={
            <div className="flex flex-wrap items-center gap-3 label-sm text-ink-dim">
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 border border-line" style={{ background: 'rgba(244, 63, 94, 0.55)' }} />
                {t('eda.corrNeg')}
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 border border-line bg-canvas" />
                0.0
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 border border-line" style={{ background: 'rgba(37, 99, 235, 0.55)' }} />
                {t('eda.corrPos')}
              </span>
            </div>
          }
        >
          {/* Интерактивная строка фокуса */}
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded border border-line bg-plane1 px-3 py-2 font-mono text-label-md">
            {hoveredCell ? (
              <>
                <span className="text-ink">
                  {hoveredCell.row} × {hoveredCell.col}
                </span>
                <span className="flex items-center gap-3">
                  <span className={hoveredCell.val >= 0 ? 'text-[#B4C5FF]' : 'text-nlos'}>
                    r = {hoveredCell.val != null ? (hoveredCell.val >= 0 ? '+' : '') + fmt(hoveredCell.val, 3) : '—'}
                  </span>
                  <span className="text-ink-dim">({corrStrength(hoveredCell.val)})</span>
                </span>
              </>
            ) : (
              <span className="text-ink-dim">{t('eda.corrHint')}</span>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-label-sm">
              <thead>
                <tr>
                  <th className="border border-line bg-plane1 px-2 py-2 text-left font-normal text-ink-dim">
                    {t('eda.colFeature')}
                  </th>
                  {corrCols.map((c) => (
                    <th
                      key={c}
                      className={`border border-line bg-plane1 px-2 py-2 text-center font-normal ${
                        hoveredCell?.col === c ? 'text-ink' : c === 'label' ? 'text-[#B4C5FF]' : 'text-ink-muted'
                      }`}
                    >
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {corrCols.map((rowName, rIdx) => (
                  <tr key={rowName}>
                    <td
                      className={`border border-line bg-plane1 px-2 py-2 font-mono ${
                        hoveredCell?.row === rowName ? 'text-ink' : rowName === 'label' ? 'text-[#B4C5FF]' : 'text-ink-muted'
                      }`}
                    >
                      {rowName}
                    </td>
                    {corrCols.map((colName, cIdx) => {
                      const val = corrMat[rIdx]?.[cIdx] ?? null;
                      const isDiag = rIdx === cIdx;
                      const clickable = rowName !== 'label' && colName !== 'label' && !isDiag;
                      const isHovered = hoveredCell?.row === rowName && hoveredCell?.col === colName;
                      return (
                        <td
                          key={colName}
                          onMouseEnter={() => setHoveredCell({ row: rowName, col: colName, val })}
                          onMouseLeave={() => setHoveredCell(null)}
                          onClick={() => handleCorrClick(rIdx, cIdx)}
                          style={{ background: isDiag ? '#0B0F17' : corrCellBg(val) }}
                          className={`border px-2 py-2 text-center font-mono tabular-nums transition-colors duration-75 ${
                            isHovered ? 'border-ink text-ink' : 'border-line text-ink-soft'
                          } ${clickable ? 'cursor-pointer' : 'cursor-default'}`}
                        >
                          {val != null ? fmt(val, 2) : '—'}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </Grid>
    </>
  );
}
