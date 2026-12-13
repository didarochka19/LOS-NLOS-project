import { useEffect, useMemo, useState } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, XAxis, YAxis } from 'recharts';
import { api, COLORS, fmt, MODEL_LABELS, pct } from '../api.js';
import { axisProps, Card, EmptyState, gridProps, Grid, PageHead, Segmented, StatusChip } from '../components/ui.jsx';
import { useI18n } from '../i18n.jsx';

const S = 46; // пикселей на метр
const PAD = { l: 36, t: 16, r: 16, b: 32 };

const MODEL_OPTIONS = [
  { value: 'rf', label: 'Random Forest' },
  { value: 'svm', label: 'SVM' },
];

export default function CoverageTab({ model, setModel, notify }) {
  const { t, units, features, verdictText, translateObstacle } = useI18n();
  const [seed, setSeed] = useState(7);
  const [data, setData] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [hoverId, setHoverId] = useState(null);

  useEffect(() => {
    let alive = true;
    api
      .coverage(seed)
      .then((d) => {
        if (!alive) return;
        setData(d);
        setSelectedId((cur) => (cur && d.points.some((p) => p.id === cur) ? cur : d.points.find((p) => p.truth === 'NLOS')?.id ?? d.points[0]?.id));
      })
      .catch((e) => notify(e.message, 'warn'));
    return () => {
      alive = false;
    };
  }, [seed, notify]);

  const stats = useMemo(() => {
    if (!data) return null;
    const pts = data.points;
    const pred = pts.map((p) => p.verdict[model].label);
    const nLos = pred.filter((l) => l === 'LOS').length;
    const correct = pts.filter((p) => p.verdict[model].label === p.truth).length;
    return { total: pts.length, nLos, nNlos: pts.length - nLos, acc: correct / pts.length, errors: pts.length - correct };
  }, [data, model]);

  if (!data) return <EmptyState>{t('map.loading')}</EmptyState>;

  const { room, ap, obstacles, points } = data;
  const W = room.width * S;
  const H = room.height * S;
  const X = (x) => PAD.l + x * S;
  const Y = (y) => PAD.t + y * S;
  const sel = points.find((p) => p.id === selectedId);
  const v = sel?.verdict[model];
  const otherKey = model === 'rf' ? 'svm' : 'rf';

  return (
    <>
      <PageHead
        code={t('map.code')}
        title={t('map.title')}
        desc={t('map.desc')}
        right={
          <>
            <Segmented value={model} onChange={setModel} options={MODEL_OPTIONS} size="sm" />
            <button type="button" className="btn-secondary" onClick={() => setSeed((s) => s + 1)}>
              {t('map.newSweep')}
            </button>
          </>
        }
      />

      <Grid>
        <Card
          id={t('map.cardMap', { room: t('map.roomName').toUpperCase(), w: room.width, h: room.height, m: units.m, seed })}
          className="col-span-4 md:col-span-8 xl:col-span-8"
          bodyClass="p-3"
          right={
            <div className="hidden items-center gap-4 md:flex">
              <span className="flex items-center gap-1.5 label-sm text-ink-muted"><span className="h-1.5 w-1.5 rounded-full bg-los" />LOS</span>
              <span className="flex items-center gap-1.5 label-sm text-ink-muted"><span className="h-1.5 w-1.5 rounded-full bg-nlos" />NLOS</span>
              <span className="flex items-center gap-1.5 label-sm text-ink-muted"><span className="h-2 w-2 rounded-full border border-dashed border-ink" />{t('map.modelError')}</span>
            </div>
          }
        >
          <div className="overflow-x-auto rounded border border-line bg-canvas">
            <svg viewBox={`0 0 ${W + PAD.l + PAD.r} ${H + PAD.t + PAD.b}`} className="block w-full min-w-[640px]" role="img" aria-label={t('map.svgAria')}>
              <defs>
                <pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                  <line x1="0" y1="0" x2="0" y2="6" stroke="#475569" strokeWidth="1" strokeOpacity="0.5" />
                </pattern>
              </defs>

              {/* Сетка 1 м и оси */}
              {Array.from({ length: room.width + 1 }, (_, i) => (
                <g key={`gx${i}`}>
                  <line x1={X(i)} y1={Y(0)} x2={X(i)} y2={Y(room.height)} stroke="#94A3B8" strokeOpacity={i % 5 === 0 ? 0.18 : 0.08} strokeWidth="1" />
                  {i % 2 === 0 && (
                    <text x={X(i)} y={Y(room.height) + 16} fill={COLORS.dim} fontSize="10" textAnchor="middle" fontFamily="JetBrains Mono">{i}</text>
                  )}
                </g>
              ))}
              {Array.from({ length: room.height + 1 }, (_, i) => (
                <g key={`gy${i}`}>
                  <line x1={X(0)} y1={Y(i)} x2={X(room.width)} y2={Y(i)} stroke="#94A3B8" strokeOpacity={i % 5 === 0 ? 0.18 : 0.08} strokeWidth="1" />
                  {i % 2 === 0 && (
                    <text x={X(0) - 8} y={Y(i) + 3} fill={COLORS.dim} fontSize="10" textAnchor="end" fontFamily="JetBrains Mono">{i}</text>
                  )}
                </g>
              ))}
              <text x={X(room.width)} y={Y(room.height) + 28} fill={COLORS.dim} fontSize="10" textAnchor="end" fontFamily="JetBrains Mono">{t('map.xAxis')}</text>

              {/* Стены аудитории */}
              <rect x={X(0)} y={Y(0)} width={W} height={H} fill="none" stroke="#475569" strokeWidth="1" />
              {/* Дверь */}
              <line x1={X(room.width)} y1={Y(4)} x2={X(room.width)} y2={Y(5.4)} stroke={COLORS.canvas} strokeWidth="3" />
              <text x={X(room.width) - 6} y={Y(4.8)} fill={COLORS.dim} fontSize="9" textAnchor="end" fontFamily="JetBrains Mono">{t('map.door')}</text>

              {/* Кольца дальности точки доступа */}
              {[5, 10, 15].map((r) => (
                <circle key={r} cx={X(ap.x)} cy={Y(ap.y)} r={r * S} fill="none" stroke={COLORS.accent} strokeOpacity="0.18" strokeDasharray="2 4" strokeWidth="1" />
              ))}

              {/* Препятствия */}
              {obstacles.map((o) => (
                <g key={o.id}>
                  <rect x={X(o.x)} y={Y(o.y)} width={o.w * S} height={o.h * S} fill={COLORS.plane2} stroke="#64748B" strokeWidth="1" />
                  <rect x={X(o.x)} y={Y(o.y)} width={o.w * S} height={o.h * S} fill="url(#hatch)" />
                  <text
                    x={X(o.x + o.w / 2)}
                    y={o.h > o.w ? Y(o.y + o.h) + 12 : Y(o.y) - 5}
                    fill={COLORS.muted}
                    fontSize="9"
                    textAnchor="middle"
                    fontFamily="JetBrains Mono"
                  >
                    {o.id} · −{o.atten} dB
                  </text>
                </g>
              ))}

              {/* Путь распространения к выбранной точке */}
              {sel && sel.truth === 'LOS' && (
                <line x1={X(ap.x)} y1={Y(ap.y)} x2={X(sel.x)} y2={Y(sel.y)} stroke={COLORS.los} strokeWidth="1" />
              )}
              {sel && sel.truth === 'NLOS' && (
                <g>
                  <line x1={X(ap.x)} y1={Y(ap.y)} x2={X(sel.x)} y2={Y(sel.y)} stroke={COLORS.nlos} strokeOpacity="0.35" strokeWidth="1" strokeDasharray="2 3" />
                  {sel.reflection && (
                    <>
                      <polyline
                        points={`${X(ap.x)},${Y(ap.y)} ${X(sel.reflection.x)},${Y(sel.reflection.y)} ${X(sel.x)},${Y(sel.y)}`}
                        fill="none"
                        stroke={COLORS.nlos}
                        strokeWidth="1"
                        strokeDasharray="5 3"
                      />
                      <rect x={X(sel.reflection.x) - 3} y={Y(sel.reflection.y) - 3} width="6" height="6" fill={COLORS.canvas} stroke={COLORS.nlos} strokeWidth="1" />
                    </>
                  )}
                </g>
              )}

              {/* Точка доступа */}
              <g>
                <rect x={X(ap.x) - 6} y={Y(ap.y) - 6} width="12" height="12" fill={COLORS.accent} />
                <text x={X(ap.x) + 10} y={Y(ap.y) - 8} fill="#B4C5FF" fontSize="10" fontFamily="JetBrains Mono">AP-01 · {ap.tx_dbm} dBm</text>
              </g>

              {/* Точки замеров */}
              {points.map((p) => {
                const label = p.verdict[model].label;
                const color = label === 'LOS' ? COLORS.los : COLORS.nlos;
                const wrong = label !== p.truth;
                const isSel = p.id === selectedId;
                const isHover = p.id === hoverId;
                return (
                  <g
                    key={p.id}
                    onClick={() => setSelectedId(p.id)}
                    onMouseEnter={() => setHoverId(p.id)}
                    onMouseLeave={() => setHoverId(null)}
                    className="cursor-pointer"
                  >
                    <circle cx={X(p.x)} cy={Y(p.y)} r="14" fill="transparent" />
                    {wrong && <circle cx={X(p.x)} cy={Y(p.y)} r="9" fill="none" stroke="#F8FAFC" strokeWidth="1" strokeDasharray="2 2" />}
                    {isSel && <circle cx={X(p.x)} cy={Y(p.y)} r="12" fill="none" stroke={COLORS.accent} strokeWidth="1" />}
                    <circle cx={X(p.x)} cy={Y(p.y)} r={isSel || isHover ? 6 : 5} fill={color} fillOpacity={isSel ? 1 : 0.85} stroke={COLORS.canvas} strokeWidth="1" />
                    {(isSel || isHover) && (
                      <text x={X(p.x)} y={Y(p.y) - 16} fill="#F8FAFC" fontSize="10" textAnchor="middle" fontFamily="JetBrains Mono">
                        {p.id} · {fmt(p.features.rssi_mean, 0)} dBm
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-px rounded border border-line bg-line md:grid-cols-5">
            {[
              [t('map.stTotal'), stats.total, '', 'text-ink'],
              [t('map.stLos'), stats.nLos, '', 'text-los'],
              [t('map.stNlos'), stats.nNlos, '', 'text-nlos'],
              [t('map.stAcc'), pct(stats.acc), '%', 'text-ink'],
              [t('map.stErr'), stats.errors, '', 'text-ink-muted'],
            ].map(([k, val, u, cls]) => (
              <div key={k} className="bg-plane2 px-3 py-2">
                <div className="label-sm text-ink-dim">{k}</div>
                <div className={`mt-0.5 font-mono text-[18px] leading-6 tabular-nums ${cls}`}>
                  {val}
                  {u && <span className="ml-1 text-label-md text-ink-dim">{u}</span>}
                </div>
              </div>
            ))}
          </div>
        </Card>

        <div className="col-span-4 flex flex-col gap-4 md:col-span-8 xl:col-span-4 xl:gap-6">
          {!sel ? (
            <Card id={t('map.cardPointEmpty')}>
              <EmptyState>{t('map.selectPoint')}</EmptyState>
            </Card>
          ) : (
            <>
              <Card
                id={`${sel.id} // X: ${fmt(sel.x, 2)} ${units.m} · Y: ${fmt(sel.y, 2)} ${units.m}`}
                right={<span className="label-sm text-ink-dim">d = {fmt(sel.distance, 2)} {units.m}</span>}
              >
                <div className="label-sm text-ink-dim">{t('map.verdictModel', { model: MODEL_LABELS[model].toUpperCase() })}</div>
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  <StatusChip label={v.label} text={verdictText(v.label)} size="lg" />
                </div>
                <div className="mt-4 grid grid-cols-2 gap-px rounded border border-line bg-line">
                  <div className="bg-plane2 px-3 py-2">
                    <div className="label-sm text-ink-dim">{t('map.confidence')}</div>
                    <div className={`font-mono text-[24px] leading-8 tabular-nums ${v.label === 'LOS' ? 'text-los' : 'text-nlos'}`}>
                      {pct(v.confidence)}<span className="ml-1 text-label-md text-ink-dim">%</span>
                    </div>
                  </div>
                  <div className="bg-plane2 px-3 py-2">
                    <div className="label-sm text-ink-dim">{MODEL_LABELS[otherKey].toUpperCase()}</div>
                    <div className="mt-1.5 flex items-center gap-2">
                      <StatusChip label={sel.verdict[otherKey].label} />
                      <span className="font-mono text-label-md tabular-nums text-ink-soft">{pct(sel.verdict[otherKey].confidence)}%</span>
                    </div>
                  </div>
                </div>

                <dl className="mt-4 text-label-md">
                  {[
                    [t('map.geometry'), <StatusChip key="t" label={sel.truth} />],
                    [t('map.match'), v.label === sel.truth ? <span key="m" className="text-los">{t('map.matchOk')}</span> : <span key="m" className="text-nlos">{t('map.matchErr')}</span>],
                    [t('map.attenuation'), `${sel.attenuation} dB`],
                    [t('map.reflection'), sel.reflection ? `(${fmt(sel.reflection.x, 1)}; ${fmt(sel.reflection.y, 1)}) ${units.m}` : '—'],
                  ].map(([k, val]) => (
                    <div key={k} className="flex items-center justify-between gap-4 border-b border-line/50 py-1.5 last:border-0">
                      <dt className="text-ink-dim">{k}</dt>
                      <dd className="text-right text-ink-soft">{val}</dd>
                    </div>
                  ))}
                </dl>
                {sel.blockers.length > 0 && (
                  <div className="mt-3 rounded border border-line bg-plane1 px-3 py-2">
                    <div className="label-sm text-ink-dim">{t('map.blockersTitle')}</div>
                    <ul className="mt-1 text-body-sm text-ink-soft">
                      {sel.blockers.map((b) => (
                        <li key={b} className="flex items-center gap-2"><span className="h-1 w-1 bg-nlos" />{translateObstacle(b)}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </Card>

              <Card id={t('map.cardPointWindow', { id: sel.id })} bodyClass="p-0">
                <div className="p-3">
                  <div className="h-[116px] rounded border border-line bg-canvas px-1 py-2">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={sel.window.map((r, i) => ({ i: i + 1, r }))} margin={{ top: 4, right: 16, bottom: 0, left: 0 }}>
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
                <table className="w-full border-t border-line text-label-md">
                  <tbody>
                    {Object.entries(features).map(([k, meta]) => (
                      <tr key={k} className="border-b border-line/50 last:border-0">
                        <td className="px-4 py-1.5 text-ink-muted">{k}</td>
                        <td className="px-4 py-1.5 text-right text-ink">{fmt(sel.features[k], 2)}</td>
                        <td className="w-14 px-4 py-1.5 text-ink-dim">{meta.unit}</td>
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
