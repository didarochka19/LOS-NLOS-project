import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, XAxis, YAxis } from 'recharts';
import { api, COLORS, fmt, MODEL_LABELS, pct } from '../api.js';
import { axisProps, Card, EmptyState, gridProps, Grid, PageHead, Segmented, StatusChip } from '../components/ui.jsx';
import { useI18n } from '../i18n.jsx';
import {
  buildHeatmapCells,
  COLUMNS,
  computeShadowCone,
  DOOR,
  findReflection,
  getBlockers,
  HEATMAP_LEGEND,
  inferZoneName,
  isValidPointPosition,
  leftWallX,
  ROOM,
  ROOM_PATH,
  SCALE,
  TEACHER_DESK,
  TX,
  WHITEBOARD,
} from '../utils/classroomGeometry.js';

const MODEL_OPTIONS = [
  { value: 'rf', label: 'Random Forest' },
  { value: 'svm', label: 'SVM' },
];

const GRID_TICKS = [10, 20, 30, 40, 50, 60, 70, 80, 90];
const X_LABEL_TICKS = [20, 30, 40, 50, 60, 70, 80, 90];
const RANGE_RINGS = [20, 40, 60, 80];

/** Чекбокс строго по DESIGN.md: 14×14px, 2px radius, 1px solid #334155, активный #2563EB. */
function LayerCheck({ checked, onChange, label, accentColor }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`inline-flex cursor-pointer select-none items-center gap-2 rounded border px-2.5 py-1.5 transition-colors duration-75 ease-linear ${
        checked ? 'border-overlay bg-canvas hover:border-accent' : 'border-line bg-canvas hover:border-overlay'
      }`}
    >
      <span
        className={`flex h-[14px] w-[14px] shrink-0 items-center justify-center rounded-sm border transition-colors duration-75 ease-linear ${
          checked ? 'border-accent bg-accent' : 'border-line bg-plane1'
        }`}
      >
        {checked && (
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden>
            <path d="M2 5.2L4.2 7.4L8.2 2.8" stroke="#FFFFFF" strokeWidth="1.4" strokeLinecap="square" />
          </svg>
        )}
      </span>
      {accentColor && <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: accentColor }} />}
      <span className={`font-mono text-label-sm uppercase ${checked ? 'text-ink' : 'text-ink-muted'}`}>{label}</span>
    </button>
  );
}

function nextPointId(points) {
  let maxN = 0;
  for (const p of points) {
    const m = String(p.id || '').match(/(\d+)$/);
    if (m) maxN = Math.max(maxN, Number(m[1]));
  }
  return `PT-${String(maxN + 1).padStart(2, '0')}`;
}

function formatStamp() {
  const d = new Date();
  const pad = (v) => String(v).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

export default function CoverageTab({ model, setModel, telemetry, modelsInfo, notify }) {
  const { lang, t, units, features, verdictText, translateObstacle, translateZone, translateSurface } = useI18n();
  const [seed, setSeed] = useState(7);
  const [points, setPoints] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [hoverId, setHoverId] = useState(null);

  // Слои карты
  const [showPoints, setShowPoints] = useState(true);
  const [showRays, setShowRays] = useState(true);
  const [showShadow, setShowShadow] = useState(true);
  const [showHeatmap, setShowHeatmap] = useState(false);

  // Интерактивный режим добавления замеров кликом
  const [addMode, setAddMode] = useState(false);
  const [adding, setAdding] = useState(false);
  const [cursorPt, setCursorPt] = useState(null);
  const [importing, setImporting] = useState(false);

  const svgRef = useRef(null);
  const fileInputRef = useRef(null);

  const sourceLabels = useMemo(
    () => ({
      preset: t('map.srcPreset'),
      wifi: t('map.srcWifi'),
      sim: t('map.srcSim'),
      json: t('map.srcJson'),
    }),
    [t],
  );

  // Загрузка стартовых 15 точек аудитории
  const loadPreset = useCallback(
    async (targetSeed, showToast = false) => {
      try {
        const res = await api.coverage(targetSeed);
        setPoints(res.points);
        setSelectedId((cur) =>
          cur && res.points.some((p) => p.id === cur)
            ? cur
            : res.points.find((p) => p.truth === 'NLOS')?.id ?? res.points[0]?.id ?? null,
        );
        if (showToast) {
          notify(t('map.toastReset', { n: res.points.length }), 'info');
        }
      } catch (e) {
        notify(e.message, 'warn');
      }
    },
    [notify, t],
  );

  useEffect(() => {
    loadPreset(seed, false);
  }, [seed, loadPreset]);

  // Выход из режима добавления по Escape
  useEffect(() => {
    if (!addMode) {
      setCursorPt(null);
      return undefined;
    }
    const onKey = (e) => {
      if (e.key === 'Escape') setAddMode(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [addMode]);

  const shadowCones = useMemo(() => COLUMNS.map((col) => computeShadowCone(col, TX)), []);
  const heatmapCells = useMemo(() => (showHeatmap && points ? buildHeatmapCells(points, 2.5) : []), [showHeatmap, points]);

  const stats = useMemo(() => {
    if (!points || points.length === 0) {
      return { total: 0, custom: 0, nLos: 0, nNlos: 0, acc: 0, errors: 0 };
    }
    const pred = points.map((p) => p.verdict[model].label);
    const nLos = pred.filter((l) => l === 'LOS').length;
    const correct = points.filter((p) => p.verdict[model].label === p.truth).length;
    const custom = points.filter((p) => p.custom).length;
    return {
      total: points.length,
      custom,
      nLos,
      nNlos: points.length - nLos,
      acc: correct / points.length,
      errors: points.length - correct,
    };
  }, [points, model]);

  // Точное преобразование координат мыши в систему viewBox="0 0 100 100"
  const getSvgCoords = useCallback((evt) => {
    const svg = svgRef.current;
    if (!svg) return null;
    const ctm = svg.getScreenCTM();
    if (!ctm) return null;
    const pt = svg.createSVGPoint();
    pt.x = evt.clientX;
    pt.y = evt.clientY;
    const loc = pt.matrixTransform(ctm.inverse());
    return { x: Number(loc.x.toFixed(2)), y: Number(loc.y.toFixed(2)) };
  }, []);

  const handleSvgMouseMove = useCallback(
    (evt) => {
      if (!addMode) return;
      const coords = getSvgCoords(evt);
      if (!coords) return;
      const valid = isValidPointPosition(coords.x, coords.y);
      if (!valid) {
        setCursorPt({ ...coords, valid: false });
        return;
      }
      const blockers = getBlockers(TX.x, TX.y, coords.x, coords.y);
      const isLos = blockers.length === 0;
      const reflection = isLos ? null : findReflection(coords.x, coords.y, blockers);
      setCursorPt({
        ...coords,
        valid: true,
        isLos,
        blockers,
        hitPoint: blockers[0]?.hit ?? null,
        reflection,
        zone: inferZoneName(coords.x, coords.y, blockers.map((b) => b.column.id)),
      });
    },
    [addMode, getSvgCoords],
  );

  const handleSvgClick = useCallback(
    async (evt) => {
      if (!addMode || adding || !points) return;
      const coords = getSvgCoords(evt);
      if (!coords) return;
      if (!isValidPointPosition(coords.x, coords.y)) {
        notify(t('map.errOutside'), 'warn');
        return;
      }
      setAdding(true);
      try {
        const pid = nextPointId(points);
        const created = await api.coverageMeasure({
          x: coords.x,
          y: coords.y,
          point_id: pid,
          use_live: true,
        });
        setPoints((prev) => [...(prev ?? []), created]);
        setSelectedId(created.id);
        setShowPoints(true);
        const v = created.verdict[model];
        notify(
          t('map.toastPointAdded', {
            id: created.id,
            zone: translateZone(created.zone),
            label: v.label,
            conf: pct(v.confidence),
            rssi: fmt(created.features.rssi_mean, 1),
          }),
          v.label === 'LOS' ? 'ok' : 'info',
        );
      } catch (e) {
        notify(e.message, 'warn');
      } finally {
        setAdding(false);
      }
    },
    [addMode, adding, points, getSvgCoords, model, notify, t, translateZone],
  );

  const handleReset = useCallback(() => {
    setAddMode(false);
    setCursorPt(null);
    loadPreset(seed, true);
  }, [loadPreset, seed]);

  const handleDeletePoint = useCallback(
    (id) => {
      setPoints((prev) => {
        if (!prev) return prev;
        const next = prev.filter((p) => p.id !== id);
        if (selectedId === id) {
          setSelectedId(next[next.length - 1]?.id ?? null);
        }
        return next;
      });
      notify(t('map.toastPointDeleted', { id }), 'info');
    },
    [selectedId, notify, t],
  );

  const handleExportJson = useCallback(() => {
    if (!points?.length) {
      notify(t('map.toastNoPoints'), 'warn');
      return;
    }
    const payload = {
      schema: 'los-nlos-lab-coverage-v2',
      exported_at: new Date().toISOString(),
      active_model: model,
      room: ROOM,
      tx: TX,
      columns: COLUMNS,
      door: DOOR,
      points,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `los_nlos_coverage_${formatStamp()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify(t('map.toastExported', { n: points.length }), 'ok');
  }, [points, model, notify, t]);

  const handleImportFile = useCallback(
    async (evt) => {
      const file = evt.target.files?.[0];
      evt.target.value = '';
      if (!file) return;
      setImporting(true);
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const rawPoints = Array.isArray(parsed) ? parsed : parsed?.points;
        if (!Array.isArray(rawPoints) || rawPoints.length === 0) {
          throw new Error(t('map.errBadJson'));
        }
        const res = await api.coverageClassify(rawPoints);
        setPoints(res.points);
        setSelectedId(res.points[0]?.id ?? null);
        setShowPoints(true);
        notify(t('map.toastImported', { n: res.points.length }), 'ok');
      } catch (e) {
        notify(t('map.toastImportErr', { msg: e.message }), 'warn');
      } finally {
        setImporting(false);
      }
    },
    [notify, t],
  );

  if (!points) return <EmptyState>{t('map.loading')}</EmptyState>;

  const sel = points.find((p) => p.id === selectedId) ?? null;
  const activeRayPoint = points.find((p) => p.id === hoverId) ?? sel;
  const v = sel?.verdict?.[model] ?? null;
  const otherKey = model === 'rf' ? 'svm' : 'rf';
  const activeMeta = modelsInfo?.models?.[model];
  const activeModelName = activeMeta ? activeMeta.name : MODEL_LABELS[model];
  const liveWifiActive = telemetry?.mode === 'real' && !telemetry?.fallback;
  const unitMUpper = units.m.toUpperCase();

  return (
    <>
      <PageHead
        code={t('map.code')}
        title={t('map.title')}
        desc={t('map.desc')}
        right={
          <>
            <Segmented value={model} onChange={setModel} options={MODEL_OPTIONS} size="sm" />
            <button
              type="button"
              className={addMode ? 'btn-primary' : 'btn-secondary'}
              onClick={() => setAddMode((prev) => !prev)}
            >
              {addMode ? t('map.addModeDone') : t('map.addModeBtn')}
            </button>
            <button type="button" className="btn-secondary" onClick={handleReset}>
              {t('map.resetBtn')}
            </button>
            <button type="button" className="btn-secondary" onClick={handleExportJson}>
              {t('map.exportJson')}
            </button>
            <button
              type="button"
              className="btn-secondary"
              disabled={importing}
              onClick={() => fileInputRef.current?.click()}
            >
              {importing ? t('map.importing') : t('map.importJson')}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={handleImportFile}
            />
          </>
        }
      />

      {/* Панель переключателей слоёв */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded border border-line bg-plane1 px-3 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-1 font-mono text-label-sm uppercase text-ink-dim">{t('map.layersLabel')}</span>
          <LayerCheck checked={showPoints} onChange={setShowPoints} label={t('map.layerPoints')} accentColor={COLORS.los} />
          <LayerCheck checked={showRays} onChange={setShowRays} label={t('map.layerRays')} accentColor={COLORS.accent} />
          <LayerCheck checked={showShadow} onChange={setShowShadow} label={t('map.layerShadow')} accentColor={COLORS.nlos} />
          <LayerCheck checked={showHeatmap} onChange={setShowHeatmap} label={t('map.layerHeatmap')} />
        </div>

        <div className="flex items-center gap-3 font-mono text-label-sm">
          <span className="text-ink-dim">
            {t('map.sourceLabel')}{' '}
            <span className={liveWifiActive ? 'text-los' : 'text-ink-soft'}>
              {liveWifiActive ? t('map.sourceWifi') : t('map.sourceSim')}
            </span>
          </span>
          <button
            type="button"
            onClick={() => setSeed((s) => s + 1)}
            className="rounded border border-line px-2 py-0.5 text-label-sm uppercase text-ink-muted transition-colors duration-75 ease-linear hover:border-overlay hover:bg-plane2 hover:text-ink"
            title={t('map.sweepTip')}
          >
            {t('map.sweepBtn', { seed })}
          </button>
        </div>
      </div>

      {/* Баннер активного режима добавления замеров */}
      {addMode && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded border border-accent bg-plane1 px-3 py-2 font-mono text-label-md">
          <div className="flex items-center gap-2.5 text-ink">
            <span className="h-2 w-2 shrink-0 bg-accent" />
            <span>{t('map.addBanner', { model: activeModelName })}</span>
          </div>
          <span className="text-label-sm text-ink-dim">
            {cursorPt
              ? cursorPt.valid
                ? `X: ${fmt(cursorPt.x / SCALE, 2)} ${units.m} · Y: ${fmt(cursorPt.y / SCALE, 2)} ${units.m} · ${cursorPt.isLos ? 'LOS' : 'NLOS'}`
                : t('map.outsideZone')
              : t('map.hoverMap')}
          </span>
        </div>
      )}

      <Grid>
        {/* Левая основная панель — 2D SVG-карта аудитории */}
        <Card
          id={t('map.cardMap', { seed })}
          className="col-span-4 md:col-span-8 xl:col-span-8"
          bodyClass="p-3"
          right={
            <div className="hidden items-center gap-3 md:flex">
              <span className="flex items-center gap-1.5 font-mono text-label-sm text-ink-muted">
                <span className="h-2 w-2 bg-accent" />TX-01
              </span>
              <span className="flex items-center gap-1.5 font-mono text-label-sm text-ink-muted">
                <span className="h-1.5 w-1.5 rounded-full bg-los" />LOS
              </span>
              <span className="flex items-center gap-1.5 font-mono text-label-sm text-ink-muted">
                <span className="h-1.5 w-1.5 rounded-full bg-nlos" />NLOS
              </span>
              <span className="flex items-center gap-1.5 font-mono text-label-sm text-ink-muted">
                <span className="h-2 w-2 rounded-full border border-dashed border-ink" />{t('map.modelError')}
              </span>
            </div>
          }
        >
          <div className="rounded border border-line bg-canvas p-2">
            <div className="mx-auto w-full max-w-[620px]">
              <svg
                ref={svgRef}
                viewBox="0 0 100 100"
                className={`block aspect-square w-full select-none ${
                  addMode ? (cursorPt && !cursorPt.valid ? 'cursor-not-allowed' : 'cursor-crosshair') : 'cursor-default'
                }`}
                role="img"
                aria-label={t('map.svgAria')}
                onMouseMove={handleSvgMouseMove}
                onMouseLeave={() => setCursorPt(null)}
                onClick={handleSvgClick}
              >
                <defs>
                  <clipPath id="classroom-clip">
                    <path d={ROOM_PATH} />
                  </clipPath>
                  <pattern
                    id="pillar-hatch"
                    width="2.2"
                    height="2.2"
                    patternUnits="userSpaceOnUse"
                    patternTransform="rotate(45)"
                  >
                    <line x1="0" y1="0" x2="0" y2="2.2" stroke="#475569" strokeWidth="0.35" strokeOpacity="0.65" />
                  </pattern>
                </defs>

                {/* Подложка пола внутри точного контура аудитории */}
                <path d={ROOM_PATH} fill="#0E131E" />

                {/* Слои, обрезанные по точному контуру аудитории */}
                <g clipPath="url(#classroom-clip)">
                  {/* 1. Тепловая карта RSSI (дискретная сетка без градиентов) */}
                  {showHeatmap && (
                    <g aria-label={t('map.layerHeatmap')}>
                      {heatmapCells.map((c) => (
                        <rect key={c.key} x={c.x} y={c.y} width={c.size} height={c.size} fill={c.fill} />
                      ))}
                    </g>
                  )}

                  {/* 2. Координатная сетка (10% прозрачности, шаг 1 м = 10 ед.) */}
                  <g>
                    {GRID_TICKS.map((tick) => (
                      <g key={`grid-${tick}`}>
                        <line
                          x1={tick}
                          y1={2}
                          x2={tick}
                          y2={98}
                          stroke="#94A3B8"
                          strokeOpacity={tick === 50 ? 0.16 : 0.1}
                          strokeWidth="1"
                          vectorEffect="non-scaling-stroke"
                        />
                        <line
                          x1={2}
                          y1={tick}
                          x2={98}
                          y2={tick}
                          stroke="#94A3B8"
                          strokeOpacity={tick === 50 ? 0.16 : 0.1}
                          strokeWidth="1"
                          vectorEffect="non-scaling-stroke"
                        />
                      </g>
                    ))}
                  </g>

                  {/* 3. Конусы радиотени (NLOS) за колоннами К-01 и К-02 */}
                  {showShadow && (
                    <g aria-label={t('map.layerShadow')}>
                      {shadowCones.map((cone) => (
                        <g key={`shadow-${cone.id}`}>
                          <polygon points={cone.polygonPoints} fill="rgba(244, 63, 94, 0.08)" />
                          <line
                            x1={cone.ray1.x1}
                            y1={cone.ray1.y1}
                            x2={cone.ray1.x2}
                            y2={cone.ray1.y2}
                            stroke={COLORS.nlos}
                            strokeOpacity="0.32"
                            strokeWidth="1"
                            strokeDasharray="4 3"
                            vectorEffect="non-scaling-stroke"
                          />
                          <line
                            x1={cone.ray2.x1}
                            y1={cone.ray2.y1}
                            x2={cone.ray2.x2}
                            y2={cone.ray2.y2}
                            stroke={COLORS.nlos}
                            strokeOpacity="0.32"
                            strokeWidth="1"
                            strokeDasharray="4 3"
                            vectorEffect="non-scaling-stroke"
                          />
                        </g>
                      ))}
                      <text
                        x={24.5}
                        y={66.2}
                        fill={COLORS.nlos}
                        fillOpacity="0.65"
                        fontSize="1.45"
                        textAnchor="middle"
                        fontFamily="JetBrains Mono"
                      >
                        {t('map.shadowK1')}
                      </text>
                      <text
                        x={78.5}
                        y={66.2}
                        fill={COLORS.nlos}
                        fillOpacity="0.65"
                        fontSize="1.45"
                        textAnchor="middle"
                        fontFamily="JetBrains Mono"
                      >
                        {t('map.shadowK2')}
                      </text>
                    </g>
                  )}

                  {/* 4. Кольца дальности от передатчика TX-01 (2, 4, 6, 8 м) */}
                  <g>
                    {RANGE_RINGS.map((r) => (
                      <circle
                        key={`ring-${r}`}
                        cx={TX.x}
                        cy={TX.y}
                        r={r}
                        fill="none"
                        stroke={COLORS.accent}
                        strokeOpacity="0.14"
                        strokeWidth="1"
                        strokeDasharray="2 4"
                        vectorEffect="non-scaling-stroke"
                      />
                    ))}
                  </g>

                  {/* Подписи осей координат в метрах (10 м × 10 м) */}
                  <g className="pointer-events-none">
                    {X_LABEL_TICKS.map((tick) => (
                      <text
                        key={`xl-${tick}`}
                        x={tick}
                        y={96.8}
                        fill={COLORS.dim}
                        fontSize="1.8"
                        textAnchor="middle"
                        fontFamily="JetBrains Mono"
                      >
                        {tick / SCALE}{units.m}
                      </text>
                    ))}
                    <text
                      x={96.8}
                      y={96.8}
                      fill={COLORS.muted}
                      fontSize="1.8"
                      textAnchor="end"
                      fontFamily="JetBrains Mono"
                    >
                      {t('map.xAxis')}
                    </text>
                    {GRID_TICKS.map((tick) => (
                      <text
                        key={`yl-${tick}`}
                        x={leftWallX(tick) + 1.4}
                        y={tick + 0.6}
                        fill={COLORS.dim}
                        fontSize="1.8"
                        textAnchor="start"
                        fontFamily="JetBrains Mono"
                      >
                        {tick / SCALE}{units.m}
                      </text>
                    ))}
                    <text
                      x={4.0}
                      y={5.2}
                      fill={COLORS.muted}
                      fontSize="1.8"
                      textAnchor="start"
                      fontFamily="JetBrains Mono"
                    >
                      {t('map.yAxis')}
                    </text>
                  </g>
                </g>

                {/* Интерактивная доска */}
                <g className="pointer-events-none">
                  <rect
                    x={WHITEBOARD.x}
                    y={WHITEBOARD.y}
                    width={WHITEBOARD.width}
                    height={WHITEBOARD.height}
                    rx="0.4"
                    fill={COLORS.plane1}
                    stroke={COLORS.overlay}
                    strokeWidth="1"
                    vectorEffect="non-scaling-stroke"
                  />
                  <line
                    x1={WHITEBOARD.x + 1.5}
                    y1={WHITEBOARD.y + WHITEBOARD.height / 2}
                    x2={WHITEBOARD.x + WHITEBOARD.width - 1.5}
                    y2={WHITEBOARD.y + WHITEBOARD.height / 2}
                    stroke={COLORS.accent}
                    strokeOpacity="0.55"
                    strokeWidth="1"
                    vectorEffect="non-scaling-stroke"
                  />
                  <text
                    x={WHITEBOARD.x + WHITEBOARD.width / 2}
                    y={WHITEBOARD.y + WHITEBOARD.height + 2.5}
                    fill={COLORS.muted}
                    fontSize="1.75"
                    textAnchor="middle"
                    fontFamily="JetBrains Mono"
                  >
                    {t('map.whiteboard')}
                  </text>
                </g>

                {/* Зона стола преподавателя */}
                <g className="pointer-events-none">
                  <rect
                    x={TEACHER_DESK.x}
                    y={TEACHER_DESK.y}
                    width={TEACHER_DESK.width}
                    height={TEACHER_DESK.height}
                    rx={TEACHER_DESK.rx}
                    fill={COLORS.plane1}
                    stroke={COLORS.line}
                    strokeWidth="1"
                    vectorEffect="non-scaling-stroke"
                  />
                  <rect
                    x={TEACHER_DESK.x + 2}
                    y={TEACHER_DESK.y + 2}
                    width="5.2"
                    height="3.2"
                    rx="0.3"
                    fill={COLORS.canvas}
                    stroke={COLORS.line}
                    strokeWidth="1"
                    vectorEffect="non-scaling-stroke"
                  />
                  <text
                    x={TEACHER_DESK.x + TEACHER_DESK.width / 2}
                    y={TEACHER_DESK.y + TEACHER_DESK.height + 2.4}
                    fill={COLORS.dim}
                    fontSize="1.65"
                    textAnchor="middle"
                    fontFamily="JetBrains Mono"
                  >
                    {t('map.teacherDesk')}
                  </text>
                </g>

                {/* Входная дверь Д-01 на правой стене (x=90, y=49.5, w=8, h=4) */}
                <g className="pointer-events-none">
                  <rect
                    x={DOOR.x}
                    y={DOOR.y}
                    width={DOOR.width}
                    height={DOOR.height}
                    fill={COLORS.plane1}
                    stroke={COLORS.overlay}
                    strokeWidth="1"
                    vectorEffect="non-scaling-stroke"
                  />
                  <line
                    x1={98}
                    y1={DOOR.y + 0.3}
                    x2={98}
                    y2={DOOR.y + DOOR.height - 0.3}
                    stroke="#0E131E"
                    strokeWidth="2.5"
                    vectorEffect="non-scaling-stroke"
                  />
                  <line
                    x1={DOOR.x}
                    y1={DOOR.y + DOOR.height / 2}
                    x2={DOOR.x + DOOR.width}
                    y2={DOOR.y + DOOR.height / 2}
                    stroke={COLORS.muted}
                    strokeOpacity="0.6"
                    strokeWidth="1"
                    strokeDasharray="2 2"
                    vectorEffect="non-scaling-stroke"
                  />
                  <text
                    x={97.2}
                    y={DOOR.y - 1.3}
                    fill={COLORS.muted}
                    fontSize="1.8"
                    textAnchor="end"
                    fontFamily="JetBrains Mono"
                  >
                    {t('map.doorLabel')}
                  </text>
                </g>

                {/* Контур стен аудитории (ровные верх/право/низ и изогнутая левая стена) */}
                <path
                  d={ROOM_PATH}
                  fill="none"
                  stroke={COLORS.overlay}
                  strokeWidth="1.5"
                  vectorEffect="non-scaling-stroke"
                  className="pointer-events-none"
                />

                {/* Несущие бетонные колонны К-01 и К-02 */}
                {COLUMNS.map((col) => (
                  <g key={col.id} className="pointer-events-none">
                    <rect
                      x={col.x}
                      y={col.y}
                      width={col.width}
                      height={col.height}
                      rx={col.rx}
                      ry={col.rx}
                      fill={COLORS.plane2}
                    />
                    <rect
                      x={col.x}
                      y={col.y}
                      width={col.width}
                      height={col.height}
                      rx={col.rx}
                      ry={col.rx}
                      fill="url(#pillar-hatch)"
                      stroke={COLORS.overlay}
                      strokeWidth="1"
                      vectorEffect="non-scaling-stroke"
                    />
                    <rect
                      x={col.x + 1.1}
                      y={col.y + 2.4}
                      width={col.width - 2.2}
                      height="3.2"
                      rx="0.4"
                      fill={COLORS.canvas}
                      fillOpacity="0.92"
                      stroke={COLORS.line}
                      strokeWidth="0.7"
                      vectorEffect="non-scaling-stroke"
                    />
                    <text
                      x={col.x + col.width / 2}
                      y={col.y + col.height / 2 + 0.75}
                      fill="#E2E8F0"
                      fontSize="2.0"
                      fontWeight="600"
                      textAnchor="middle"
                      fontFamily="JetBrains Mono"
                    >
                      {lang === 'en' ? col.code : col.id}
                    </text>
                    <text
                      x={col.x + col.width / 2}
                      y={col.y - 1.1}
                      fill={COLORS.dim}
                      fontSize="1.5"
                      textAnchor="middle"
                      fontFamily="JetBrains Mono"
                    >
                      {t('map.concreteTag', { atten: col.atten })}
                    </text>
                  </g>
                ))}

                {/* Слой «Лучи TX→RX» */}
                {showRays && (
                  <g className="pointer-events-none" aria-label={t('map.layerRays')}>
                    {points.map((p) => {
                      if (activeRayPoint && p.id === activeRayPoint.id) return null;
                      if (p.truth === 'LOS') {
                        return (
                          <line
                            key={`ray-${p.id}`}
                            x1={TX.x}
                            y1={TX.y}
                            x2={p.x}
                            y2={p.y}
                            stroke={COLORS.los}
                            strokeOpacity="0.22"
                            strokeWidth="1"
                            vectorEffect="non-scaling-stroke"
                          />
                        );
                      }
                      if (p.reflection) {
                        return (
                          <polyline
                            key={`ray-${p.id}`}
                            points={`${TX.x},${TX.y} ${p.reflection.x},${p.reflection.y} ${p.x},${p.y}`}
                            fill="none"
                            stroke={COLORS.nlos}
                            strokeOpacity="0.22"
                            strokeWidth="1"
                            strokeDasharray="4 3"
                            vectorEffect="non-scaling-stroke"
                          />
                        );
                      }
                      return (
                        <line
                          key={`ray-${p.id}`}
                          x1={TX.x}
                          y1={TX.y}
                          x2={p.x}
                          y2={p.y}
                          stroke={COLORS.nlos}
                          strokeOpacity="0.22"
                          strokeWidth="1"
                          strokeDasharray="4 3"
                          vectorEffect="non-scaling-stroke"
                        />
                      );
                    })}

                    {/* Выделенный луч для активной/наведённой точки */}
                    {activeRayPoint && activeRayPoint.truth === 'LOS' && (
                      <line
                        x1={TX.x}
                        y1={TX.y}
                        x2={activeRayPoint.x}
                        y2={activeRayPoint.y}
                        stroke={COLORS.los}
                        strokeWidth="1"
                        vectorEffect="non-scaling-stroke"
                      />
                    )}

                    {activeRayPoint && activeRayPoint.truth === 'NLOS' && (
                      <g>
                        {activeRayPoint.hit_point && (
                          <>
                            <line
                              x1={TX.x}
                              y1={TX.y}
                              x2={activeRayPoint.hit_point.x}
                              y2={activeRayPoint.hit_point.y}
                              stroke={COLORS.nlos}
                              strokeOpacity="0.45"
                              strokeWidth="1"
                              strokeDasharray="2 3"
                              vectorEffect="non-scaling-stroke"
                            />
                            <line
                              x1={activeRayPoint.hit_point.x - 1.0}
                              y1={activeRayPoint.hit_point.y - 1.0}
                              x2={activeRayPoint.hit_point.x + 1.0}
                              y2={activeRayPoint.hit_point.y + 1.0}
                              stroke={COLORS.nlos}
                              strokeWidth="1"
                              vectorEffect="non-scaling-stroke"
                            />
                            <line
                              x1={activeRayPoint.hit_point.x + 1.0}
                              y1={activeRayPoint.hit_point.y - 1.0}
                              x2={activeRayPoint.hit_point.x - 1.0}
                              y2={activeRayPoint.hit_point.y + 1.0}
                              stroke={COLORS.nlos}
                              strokeWidth="1"
                              vectorEffect="non-scaling-stroke"
                            />
                          </>
                        )}
                        {activeRayPoint.reflection ? (
                          <>
                            <polyline
                              points={`${TX.x},${TX.y} ${activeRayPoint.reflection.x},${activeRayPoint.reflection.y} ${activeRayPoint.x},${activeRayPoint.y}`}
                              fill="none"
                              stroke={COLORS.nlos}
                              strokeWidth="1"
                              strokeDasharray="5 3"
                              vectorEffect="non-scaling-stroke"
                            />
                            <rect
                              x={activeRayPoint.reflection.x - 0.9}
                              y={activeRayPoint.reflection.y - 0.9}
                              width="1.8"
                              height="1.8"
                              fill={COLORS.canvas}
                              stroke={COLORS.nlos}
                              strokeWidth="1"
                              vectorEffect="non-scaling-stroke"
                            />
                          </>
                        ) : (
                          <line
                            x1={TX.x}
                            y1={TX.y}
                            x2={activeRayPoint.x}
                            y2={activeRayPoint.y}
                            stroke={COLORS.nlos}
                            strokeWidth="1"
                            strokeDasharray="5 3"
                            vectorEffect="non-scaling-stroke"
                          />
                        )}
                      </g>
                    )}
                  </g>
                )}

                {/* Интерактивный предпросмотр при наведении в режиме «Добавить замер кликом» */}
                {addMode && cursorPt && (
                  <g className="pointer-events-none">
                    {cursorPt.valid ? (
                      <>
                        {cursorPt.isLos ? (
                          <line
                            x1={TX.x}
                            y1={TX.y}
                            x2={cursorPt.x}
                            y2={cursorPt.y}
                            stroke={COLORS.los}
                            strokeOpacity="0.85"
                            strokeWidth="1"
                            vectorEffect="non-scaling-stroke"
                          />
                        ) : (
                          <>
                            {cursorPt.hitPoint && (
                              <line
                                x1={TX.x}
                                y1={TX.y}
                                x2={cursorPt.hitPoint.x}
                                y2={cursorPt.hitPoint.y}
                                stroke={COLORS.nlos}
                                strokeOpacity="0.45"
                                strokeWidth="1"
                                strokeDasharray="2 3"
                                vectorEffect="non-scaling-stroke"
                              />
                            )}
                            {cursorPt.reflection ? (
                              <polyline
                                points={`${TX.x},${TX.y} ${cursorPt.reflection.x},${cursorPt.reflection.y} ${cursorPt.x},${cursorPt.y}`}
                                fill="none"
                                stroke={COLORS.nlos}
                                strokeOpacity="0.9"
                                strokeWidth="1"
                                strokeDasharray="5 3"
                                vectorEffect="non-scaling-stroke"
                              />
                            ) : (
                              <line
                                x1={TX.x}
                                y1={TX.y}
                                x2={cursorPt.x}
                                y2={cursorPt.y}
                                stroke={COLORS.nlos}
                                strokeOpacity="0.9"
                                strokeWidth="1"
                                strokeDasharray="5 3"
                                vectorEffect="non-scaling-stroke"
                              />
                            )}
                          </>
                        )}
                        <circle
                          cx={cursorPt.x}
                          cy={cursorPt.y}
                          r="2.2"
                          fill="none"
                          stroke={cursorPt.isLos ? COLORS.los : COLORS.nlos}
                          strokeWidth="1"
                          vectorEffect="non-scaling-stroke"
                        />
                        <line
                          x1={cursorPt.x - 1.2}
                          y1={cursorPt.y}
                          x2={cursorPt.x + 1.2}
                          y2={cursorPt.y}
                          stroke={cursorPt.isLos ? COLORS.los : COLORS.nlos}
                          strokeWidth="1"
                          vectorEffect="non-scaling-stroke"
                        />
                        <line
                          x1={cursorPt.x}
                          y1={cursorPt.y - 1.2}
                          x2={cursorPt.x}
                          y2={cursorPt.y + 1.2}
                          stroke={cursorPt.isLos ? COLORS.los : COLORS.nlos}
                          strokeWidth="1"
                          vectorEffect="non-scaling-stroke"
                        />
                        {(() => {
                          const by = cursorPt.y < 16 ? cursorPt.y + 7.2 : cursorPt.y - 5.2;
                          const minX = leftWallX(by) + 15.2;
                          const bx = Math.max(minX, Math.min(82.5, cursorPt.x));
                          return (
                            <g>
                              <rect
                                x={bx - 14.2}
                                y={by - 2.3}
                                width="28.4"
                                height="3.4"
                                rx="0.5"
                                fill={COLORS.canvas}
                                stroke={cursorPt.isLos ? COLORS.los : COLORS.nlos}
                                strokeWidth="1"
                                vectorEffect="non-scaling-stroke"
                              />
                              <text
                                x={bx}
                                y={by}
                                fill="#F8FAFC"
                                fontSize="1.6"
                                textAnchor="middle"
                                fontFamily="JetBrains Mono"
                              >
                                ({fmt(cursorPt.x / SCALE, 1)}; {fmt(cursorPt.y / SCALE, 1)}) {units.m} · {cursorPt.isLos ? 'LOS' : 'NLOS'}
                              </text>
                            </g>
                          );
                        })()}
                      </>
                    ) : (
                      <g>
                        <line
                          x1={cursorPt.x - 1.4}
                          y1={cursorPt.y - 1.4}
                          x2={cursorPt.x + 1.4}
                          y2={cursorPt.y + 1.4}
                          stroke={COLORS.nlos}
                          strokeWidth="1"
                          vectorEffect="non-scaling-stroke"
                        />
                        <line
                          x1={cursorPt.x + 1.4}
                          y1={cursorPt.y - 1.4}
                          x2={cursorPt.x - 1.4}
                          y2={cursorPt.y + 1.4}
                          stroke={COLORS.nlos}
                          strokeWidth="1"
                          vectorEffect="non-scaling-stroke"
                        />
                      </g>
                    )}
                  </g>
                )}

                {/* Активный маркер точки доступа TX-01 // РОУТЕР (Wi-Fi) в (55, 18) */}
                <g className="pointer-events-none">
                  <circle
                    cx={TX.x}
                    cy={TX.y}
                    r="2.9"
                    fill="none"
                    stroke={COLORS.accent}
                    strokeWidth="1"
                    vectorEffect="non-scaling-stroke"
                  />
                  <rect
                    x={TX.x - 1.5}
                    y={TX.y - 1.5}
                    width="3"
                    height="3"
                    rx="0.4"
                    fill={COLORS.accent}
                    stroke="#F8FAFC"
                    strokeWidth="0.9"
                    vectorEffect="non-scaling-stroke"
                  />
                  <line
                    x1={TX.x + 2.9}
                    y1={TX.y}
                    x2={69.2}
                    y2={TX.y}
                    stroke={COLORS.accent}
                    strokeWidth="1"
                    vectorEffect="non-scaling-stroke"
                  />
                  <rect
                    x={69.2}
                    y={TX.y - 2.1}
                    width="26.8"
                    height="4.2"
                    rx="0.5"
                    fill={COLORS.canvas}
                    stroke={COLORS.accent}
                    strokeWidth="1"
                    vectorEffect="non-scaling-stroke"
                  />
                  <text
                    x={82.6}
                    y={TX.y + 0.65}
                    fill="#B4C5FF"
                    fontSize="1.75"
                    fontWeight="500"
                    textAnchor="middle"
                    fontFamily="JetBrains Mono"
                  >
                    {t('map.txName')}
                  </text>
                </g>

                {/* Слой «Точки замеров» */}
                {showPoints && (
                  <g aria-label={t('map.layerPoints')}>
                    {points.map((p) => {
                      const label = p.verdict[model].label;
                      const color = label === 'LOS' ? COLORS.los : COLORS.nlos;
                      const wrong = label !== p.truth;
                      const isSel = p.id === selectedId;
                      const isHover = p.id === hoverId;
                      const labelBelow = p.id === 'PT-07' || p.id === 'PT-08' || p.y < 15;

                      return (
                        <g
                          key={p.id}
                          onClick={(e) => {
                            if (addMode) return;
                            e.stopPropagation();
                            setSelectedId(p.id);
                          }}
                          onMouseEnter={() => {
                            if (!addMode) setHoverId(p.id);
                          }}
                          onMouseLeave={() => setHoverId(null)}
                          className={addMode ? 'pointer-events-none' : 'cursor-pointer'}
                        >
                          <circle cx={p.x} cy={p.y} r="3.4" fill="transparent" />
                          {wrong && (
                            <circle
                              cx={p.x}
                              cy={p.y}
                              r="2.4"
                              fill="none"
                              stroke="#F8FAFC"
                              strokeWidth="1"
                              strokeDasharray="2 2"
                              vectorEffect="non-scaling-stroke"
                            />
                          )}
                          {isSel && (
                            <circle
                              cx={p.x}
                              cy={p.y}
                              r="2.8"
                              fill="none"
                              stroke={COLORS.accent}
                              strokeWidth="1.2"
                              vectorEffect="non-scaling-stroke"
                            />
                          )}
                          {p.custom && !isSel && (
                            <rect
                              x={p.x - 1.9}
                              y={p.y - 1.9}
                              width="3.8"
                              height="3.8"
                              rx="0.4"
                              fill="none"
                              stroke={COLORS.accent}
                              strokeOpacity="0.7"
                              strokeWidth="1"
                              vectorEffect="non-scaling-stroke"
                            />
                          )}
                          <circle
                            cx={p.x}
                            cy={p.y}
                            r={isSel || isHover ? 1.55 : 1.2}
                            fill={color}
                            stroke={COLORS.canvas}
                            strokeWidth="1"
                            vectorEffect="non-scaling-stroke"
                          />
                          <text
                            x={p.x}
                            y={labelBelow ? p.y + 3.8 : p.y - 2.3}
                            fill={isSel || isHover ? '#F8FAFC' : COLORS.muted}
                            fontSize="1.7"
                            fontWeight={isSel ? '600' : '400'}
                            textAnchor="middle"
                            fontFamily="JetBrains Mono"
                          >
                            {p.id}
                          </text>
                        </g>
                      );
                    })}

                    {/* Подсказка Plane 3 поверх всех точек для выбранной или наведённой точки */}
                    {activeRayPoint && !addMode && (() => {
                      const p = activeRayPoint;
                      const lbl = p.verdict[model].label;
                      const boxW = 27;
                      const halfW = boxW / 2;
                      const placeAbove = p.y > 80 || p.id === 'PT-04';
                      const by = placeAbove ? p.y - 5.8 : p.y + 5.8;
                      const minX = leftWallX(by) + halfW + 4.8;
                      const maxX = 97 - halfW;
                      const desiredX = p.id === 'PT-10' ? 32.8 : p.x;
                      const bx = Math.max(minX, Math.min(maxX, desiredX));
                      return (
                        <g className="pointer-events-none">
                          <rect
                            x={bx - halfW}
                            y={by - 2.15}
                            width={boxW}
                            height="3.4"
                            rx="0.5"
                            fill={COLORS.canvas}
                            stroke={lbl === 'LOS' ? COLORS.los : COLORS.nlos}
                            strokeWidth="1"
                            vectorEffect="non-scaling-stroke"
                          />
                          <text
                            x={bx}
                            y={by + 0.1}
                            fill="#F8FAFC"
                            fontSize="1.5"
                            textAnchor="middle"
                            fontFamily="JetBrains Mono"
                          >
                            {p.id} · {fmt(p.features.rssi_mean, 1)} dBm · {lbl}
                          </text>
                        </g>
                      );
                    })()}
                  </g>
                )}
              </svg>
            </div>

            {/* Дискретная шкала тепловой карты (видна при включённом слое Heatmap) */}
            {showHeatmap && (
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2 font-mono text-label-sm">
                <span className="text-ink-dim">{t('map.heatmapScale')}</span>
                <div className="flex flex-wrap items-center gap-2">
                  {HEATMAP_LEGEND.map((b) => (
                    <span key={b.label} className="inline-flex items-center gap-1.5 text-ink-soft">
                      <span className="h-2.5 w-3.5 border border-line" style={{ background: b.swatch }} />
                      {b.label}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Сводка по карте */}
          <div className="mt-3 grid grid-cols-2 gap-px rounded border border-line bg-line md:grid-cols-5">
            {[
              [t('map.stTotal'), stats.total, stats.custom ? `(+${stats.custom})` : '', 'text-ink'],
              [t('map.stLos'), stats.nLos, '', 'text-los'],
              [t('map.stNlos'), stats.nNlos, '', 'text-nlos'],
              [t('map.stAcc'), pct(stats.acc), '%', 'text-ink'],
              [t('map.stErr'), stats.errors, '', stats.errors > 0 ? 'text-nlos' : 'text-ink-muted'],
            ].map(([k, val, u, cls]) => (
              <div key={k} className="bg-plane2 px-3 py-2">
                <div className="label-sm text-ink-dim">{k}</div>
                <div className={`mt-0.5 font-mono text-[18px] leading-6 tabular-nums ${cls}`}>
                  {val}
                  {u && <span className="ml-1 text-label-sm text-ink-dim">{u}</span>}
                </div>
              </div>
            ))}
          </div>
        </Card>

        {/* Правая панель инспектора выбранной точки */}
        <div className="col-span-4 flex flex-col gap-4 md:col-span-8 xl:col-span-4 xl:gap-6">
          {!sel || !v ? (
            <Card id={t('map.cardPointEmpty')}>
              <EmptyState>{t('map.selectPoint')}</EmptyState>
            </Card>
          ) : (
            <>
              <Card
                id={`${sel.id} // (${fmt(sel.x_m ?? sel.x / SCALE, 2)}; ${fmt(sel.y_m ?? sel.y / SCALE, 2)}) ${unitMUpper}`}
                right={
                  <div className="flex items-center gap-2">
                    <span className="rounded-sm border border-line bg-canvas px-1.5 py-0.5 font-mono text-label-sm text-ink-muted">
                      {sourceLabels[sel.source] ?? String(sel.source || '').toUpperCase()}
                    </span>
                    <span className="font-mono text-label-sm text-ink-dim">
                      d = {fmt(sel.distance_m ?? sel.distance, 2)} {units.m}
                    </span>
                  </div>
                }
              >
                {/* ID и название зоны */}
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="label-sm text-ink-dim">{t('map.zoneHeading')}</div>
                    <div className="mt-0.5 flex flex-wrap items-baseline gap-2 font-mono">
                      <span className="rounded-sm border border-accent/50 bg-accent/10 px-1.5 py-0.5 text-label-sm text-[#B4C5FF]">
                        {sel.id}
                      </span>
                      <span className="text-label-lg text-ink">{translateZone(sel.zone)}</span>
                    </div>
                  </div>
                  {sel.custom && (
                    <button
                      type="button"
                      onClick={() => handleDeletePoint(sel.id)}
                      className="rounded border border-nlos/50 px-2 py-0.5 font-mono text-label-sm uppercase text-nlos transition-colors duration-75 ease-linear hover:bg-nlos/10"
                    >
                      {t('map.deleteBtn')}
                    </button>
                  )}
                </div>

                {/* Вердикт активной модели */}
                <div className="mt-4 label-sm text-ink-dim">
                  {t('map.verdictModel', { model: activeModelName.toUpperCase() })}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                  <StatusChip label={v.label} text={verdictText(v.label)} size="lg" />
                </div>

                {/* Уверенность и сравнение со второй моделью */}
                <div className="mt-3 grid grid-cols-2 gap-px rounded border border-line bg-line">
                  <div className="bg-plane1 px-3 py-2">
                    <div className="label-sm text-ink-dim">{t('map.confidence')}</div>
                    <div className={`font-mono text-[22px] leading-7 tabular-nums ${v.label === 'LOS' ? 'text-los' : 'text-nlos'}`}>
                      {pct(v.confidence)}
                      <span className="ml-1 text-label-md text-ink-dim">%</span>
                    </div>
                  </div>
                  <div className="bg-plane1 px-3 py-2">
                    <div className="label-sm text-ink-dim">{MODEL_LABELS[otherKey].toUpperCase()}</div>
                    <div className="mt-1 flex items-center gap-2">
                      <StatusChip label={sel.verdict[otherKey].label} />
                      <span className="font-mono text-label-md tabular-nums text-ink-soft">
                        {pct(sel.verdict[otherKey].confidence)}%
                      </span>
                    </div>
                  </div>
                </div>

                {/* 4 ключевых радиометрических параметра */}
                <div className="mt-3 grid grid-cols-2 gap-px rounded border border-line bg-line">
                  <div className="bg-canvas px-3 py-2">
                    <div className="label-sm text-ink-dim">rssi_mean</div>
                    <div className="mt-0.5 font-mono text-[16px] leading-6 tabular-nums text-ink">
                      {fmt(sel.features.rssi_mean, 2)}
                      <span className="ml-1 text-label-sm text-ink-dim">dBm</span>
                    </div>
                  </div>
                  <div className="bg-canvas px-3 py-2">
                    <div className="label-sm text-ink-dim">rssi_std</div>
                    <div className="mt-0.5 font-mono text-[16px] leading-6 tabular-nums text-ink">
                      {fmt(sel.features.rssi_std, 2)}
                      <span className="ml-1 text-label-sm text-ink-dim">dB</span>
                    </div>
                  </div>
                  <div className="bg-canvas px-3 py-2">
                    <div className="label-sm text-ink-dim">snr_db</div>
                    <div className="mt-0.5 font-mono text-[16px] leading-6 tabular-nums text-ink">
                      {fmt(sel.snr_db ?? sel.features.snr_db, 1)}
                      <span className="ml-1 text-label-sm text-ink-dim">dB</span>
                    </div>
                  </div>
                  <div className="bg-canvas px-3 py-2">
                    <div className="label-sm text-ink-dim">delay_spread_ns</div>
                    <div className="mt-0.5 font-mono text-[16px] leading-6 tabular-nums text-ink">
                      {fmt(sel.delay_spread_ns ?? sel.features.delay_spread_ns, 1)}
                      <span className="ml-1 text-label-sm text-ink-dim">{units.ns}</span>
                    </div>
                  </div>
                </div>

                {/* Детали геометрии луча */}
                <dl className="mt-3 font-mono text-label-md">
                  {[
                    [
                      t('map.coordsLabel'),
                      `X = ${fmt(sel.x_m ?? sel.x / SCALE, 2)} ${units.m} · Y = ${fmt(sel.y_m ?? sel.y / SCALE, 2)} ${units.m}`,
                    ],
                    [t('map.geometry'), <StatusChip key="g" label={sel.truth} />],
                    [
                      t('map.match'),
                      v.label === sel.truth ? (
                        <span key="m" className="text-los">{t('map.matchOk')}</span>
                      ) : (
                        <span key="m" className="text-nlos">{t('map.matchErr')}</span>
                      ),
                    ],
                    [t('map.attenuation'), sel.attenuation ? `−${sel.attenuation} dB` : '0 dB'],
                    [
                      t('map.reflection'),
                      sel.reflection
                        ? `(${fmt(sel.reflection.x_m ?? sel.reflection.x / SCALE, 1)}; ${fmt(sel.reflection.y_m ?? sel.reflection.y / SCALE, 1)}) ${units.m} · ${translateSurface(sel.reflection.surface)}`
                        : t('map.directRay'),
                    ],
                  ].map(([k, val]) => (
                    <div key={k} className="flex items-center justify-between gap-3 border-b border-line/50 py-1.5 last:border-0">
                      <dt className="text-label-sm text-ink-dim">{k}</dt>
                      <dd className="text-right text-label-sm text-ink-soft">{val}</dd>
                    </div>
                  ))}
                </dl>

                {sel.blockers?.length > 0 && (
                  <div className="mt-3 rounded border border-line bg-plane1 px-3 py-2">
                    <div className="label-sm text-ink-dim">{t('map.blockersTitle', { id: sel.id })}</div>
                    <ul className="mt-1 space-y-0.5 font-mono text-label-sm text-ink-soft">
                      {sel.blockers.map((b) => (
                        <li key={b} className="flex items-center gap-2">
                          <span className="h-1.5 w-1.5 shrink-0 bg-nlos" />
                          {translateObstacle(b)}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </Card>

              {/* График окна RSSI и полная таблица признаков */}
              <Card id={t('map.cardPointWindow', { id: sel.id, n: sel.window?.length ?? 10 })} bodyClass="p-0">
                <div className="p-3">
                  <div className="h-[112px] rounded border border-line bg-canvas px-1 py-2">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart
                        data={(sel.window ?? []).map((r, i) => ({ i: i + 1, r }))}
                        margin={{ top: 4, right: 16, bottom: 0, left: 0 }}
                      >
                        <CartesianGrid {...gridProps} />
                        <XAxis dataKey="i" {...axisProps} />
                        <YAxis {...axisProps} width={40} domain={['dataMin - 2', 'dataMax + 2']} allowDecimals={false} />
                        <Line
                          dataKey="r"
                          type="linear"
                          stroke={v.label === 'LOS' ? COLORS.los : COLORS.nlos}
                          strokeDasharray={v.label === 'LOS' ? undefined : '4 3'}
                          strokeWidth={1}
                          dot={{ r: 1.5, strokeWidth: 0, fill: v.label === 'LOS' ? COLORS.los : COLORS.nlos }}
                          isAnimationActive={false}
                        />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <table className="w-full border-t border-line font-mono text-label-md">
                  <tbody>
                    {Object.entries(features).map(([k, meta]) => (
                      <tr key={k} className="border-b border-line/50 last:border-0">
                        <td className="px-4 py-1.5 text-ink-muted">{k}</td>
                        <td className="px-4 py-1.5 text-right tabular-nums text-ink">{fmt(sel.features[k], 2)}</td>
                        <td className="w-16 px-4 py-1.5 text-ink-dim">{meta.unit}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            </>
          )}
        </div>
      </Grid>
    </>
  );
}
