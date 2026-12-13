import { COLORS } from '../api.js';
import { useI18n } from '../i18n.jsx';

/** Лабораторная карточка данных: техническая шапка с моноширинным идентификатором. */
export function Card({ id, title, right, className = '', bodyClass = 'p-4', plane = 2, children }) {
  const bg = plane === 1 ? 'bg-plane1 border-plane2' : 'bg-plane2 border-line';
  return (
    <section className={`flex min-w-0 flex-col rounded border ${bg} ${className}`}>
      <header className="flex h-9 shrink-0 items-center justify-between gap-3 border-b border-line px-4">
        <div className="flex min-w-0 items-center gap-2">
          <span className="h-1 w-1 shrink-0 bg-accent" />
          <span className="label-sm truncate text-ink-muted">{id}</span>
        </div>
        {right && <div className="flex shrink-0 items-center gap-2">{right}</div>}
      </header>
      {title && (
        <div className="px-4 pt-4">
          <h3 className="font-head text-headline-sm text-ink">{title}</h3>
        </div>
      )}
      <div className={`min-w-0 flex-1 ${bodyClass}`}>{children}</div>
    </section>
  );
}

/** Чип статуса LOS / NLOS: высота 20px, точка 4px, фон 10 %. */
export function StatusChip({ label, text, size = 'sm' }) {
  const { t } = useI18n();
  const isLos = label === 'LOS';
  const color = isLos ? 'text-los bg-los/10 border-los/40' : 'text-nlos bg-nlos/10 border-nlos/40';
  const dot = isLos ? 'bg-los' : 'bg-nlos';
  if (!label) {
    return (
      <span className="inline-flex h-5 items-center gap-1.5 rounded-sm border border-line px-1.5 label-sm text-ink-dim">
        <span className="h-1 w-1 rounded-full bg-ink-dim" />
        {t('common.noData')}
      </span>
    );
  }
  const big = size === 'lg';
  return (
    <span
      className={`inline-flex items-center rounded-sm border font-mono uppercase ${color} ${
        big ? 'h-9 gap-2.5 px-3 text-label-lg' : 'h-5 gap-1.5 px-1.5 text-label-sm'
      }`}
    >
      <span className={`shrink-0 rounded-full ${dot} ${big ? 'h-1.5 w-1.5' : 'h-1 w-1'}`} />
      {text ?? label}
    </span>
  );
}

export const LOS_TEXT = 'LOS (ПРЯМАЯ ВИДИМОСТЬ)';
export const NLOS_TEXT = 'NLOS (ОТРАЖЁННЫЙ СИГНАЛ)';
export const verdictText = (label) => (label === 'LOS' ? LOS_TEXT : NLOS_TEXT);

/** Тумблер 28×14 с квадратным бегунком 10×10, без «пружины». */
export function Toggle({ checked, onChange, disabled, ariaLabel }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-[14px] w-[28px] shrink-0 rounded-sm border transition-colors duration-75 ease-linear disabled:opacity-40 ${
        checked ? 'border-accent bg-accent' : 'border-line bg-canvas'
      }`}
    >
      <span
        className={`absolute top-[1px] h-[10px] w-[10px] ${checked ? 'left-[15px] bg-white' : 'left-[1px] bg-ink-muted'}`}
      />
    </button>
  );
}

/** Сегментный переключатель (например, активная модель). */
export function Segmented({ value, onChange, options, size = 'md' }) {
  return (
    <div className="inline-flex rounded border border-line bg-canvas p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={`rounded-sm px-2.5 font-mono uppercase transition-colors duration-75 ease-linear ${
            size === 'sm' ? 'h-6 text-label-sm' : 'h-7 text-label-md'
          } ${value === o.value ? 'bg-accent text-white' : 'text-ink-muted hover:bg-plane2 hover:text-ink'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Крупное числовое показание с единицей измерения. */
export function Readout({ label, value, unit, tone = 'ink', small }) {
  const toneCls = { ink: 'text-ink', los: 'text-los', nlos: 'text-nlos', accent: 'text-[#B4C5FF]', muted: 'text-ink-muted' }[tone];
  return (
    <div className="min-w-0">
      <div className="label-sm truncate text-ink-dim">{label}</div>
      <div className="mt-1 flex items-baseline gap-1.5 font-mono tabular-nums">
        <span className={`${small ? 'text-[18px] leading-6' : 'text-[24px] leading-8'} font-medium ${toneCls}`}>{value}</span>
        {unit && <span className="text-label-md text-ink-dim">{unit}</span>}
      </div>
    </div>
  );
}

/** Подсказка для графиков Recharts в стиле Plane 3. */
export function ChartTooltip({ active, payload, label, labelPrefix = '', formatter }) {
  if (!active || !payload?.length) return null;
  const seen = new Set();
  const rows = payload.filter((p) => {
    if (p.value === null || p.value === undefined) return false;
    const key = p.name;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return (
    <div className="rounded border border-overlay bg-canvas px-3 py-2 font-mono text-label-md tabular-nums">
      {label !== undefined && <div className="mb-1 text-ink-dim">{labelPrefix}{label}</div>}
      {rows.map((p) => (
        <div key={p.dataKey + p.name} className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-ink-muted">
            <span className="h-1 w-2" style={{ background: p.color || p.stroke || COLORS.accent }} />
            {p.name}
          </span>
          <span className="text-ink">{formatter ? formatter(p.value, p) : p.value}</span>
        </div>
      ))}
    </div>
  );
}

/** Общие настройки осей и сетки графиков. */
export const axisProps = {
  stroke: COLORS.line,
  tick: { fill: COLORS.dim, fontSize: 10 },
  tickLine: { stroke: COLORS.line },
  axisLine: { stroke: COLORS.line },
};
export const gridProps = { stroke: COLORS.grid, strokeWidth: 1, vertical: true };

/** Заголовок раздела. */
export function PageHead({ code, title, desc, right }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="max-w-3xl">
        <div className="label-sm text-ink-dim">{code}</div>
        <h1 className="mt-1 font-head text-[24px] font-medium leading-8 tracking-tight text-ink xl:text-headline-lg">
          {title}
        </h1>
        {desc && <p className="mt-2 text-body-md text-ink-muted">{desc}</p>}
      </div>
      {right && <div className="flex flex-wrap items-center gap-3">{right}</div>}
    </div>
  );
}

/** Сетка 4 / 8 / 12 колонок по DESIGN.md. */
export function Grid({ children, className = '' }) {
  return <div className={`grid grid-cols-4 gap-4 md:grid-cols-8 xl:grid-cols-12 xl:gap-6 ${className}`}>{children}</div>;
}

export function EmptyState({ children }) {
  return (
    <div className="flex h-full min-h-[120px] items-center justify-center rounded border border-dashed border-line p-6 text-center text-body-sm text-ink-dim">
      {children}
    </div>
  );
}

export function Notice({ tone = 'info', children }) {
  const cls = {
    info: 'border-accent/50 text-ink-soft',
    warn: 'border-nlos/50 text-ink-soft',
    ok: 'border-los/50 text-ink-soft',
  }[tone];
  const bar = { info: 'bg-accent', warn: 'bg-nlos', ok: 'bg-los' }[tone];
  return (
    <div className={`flex items-stretch gap-3 rounded border bg-plane1 px-3 py-2 text-body-sm ${cls}`}>
      <span className={`w-[2px] shrink-0 ${bar}`} />
      <div className="min-w-0 py-0.5">{children}</div>
    </div>
  );
}

/** Матрица ошибок 2×2 (LOS / NLOS) в стиле DESIGN.md. */
export function ConfusionMatrix({ cm, compact = false }) {
  const { t } = useI18n();
  if (!cm || cm.length !== 2) return null;
  const max = Math.max(1, ...cm.flat());
  const names = ['LOS', 'NLOS'];
  const captions = [
    [t('arena.cmTn'), t('arena.cmFp')],
    [t('arena.cmFn'), t('arena.cmTp')],
  ];
  return (
    <div className="grid grid-cols-[auto_1fr] gap-2">
      <div />
      <div className="text-center label-sm text-ink-dim">{t('arena.cmPred')}</div>
      <div className="flex items-center justify-center">
        <span className="label-sm text-ink-dim [writing-mode:vertical-rl] rotate-180">{t('arena.cmTrue')}</span>
      </div>
      <div className="grid grid-cols-[44px_1fr_1fr] gap-px">
        <div />
        {names.map((n) => (
          <div key={n} className="pb-1 text-center label-sm text-ink-muted">{n}</div>
        ))}
        {cm.map((row, i) => {
          const rowSum = row.reduce((a, b) => a + b, 0) || 1;
          return [
            <div key={`h${i}`} className="flex items-center label-sm text-ink-muted">{names[i]}</div>,
            ...row.map((v, j) => {
              const correct = i === j;
              const alpha = 0.06 + 0.5 * (v / max);
              const rgb = correct ? '16, 185, 129' : '244, 63, 94';
              return (
                <div
                  key={`${i}${j}`}
                  className={`flex flex-col items-center justify-center border border-line ${compact ? 'py-3 px-2' : 'aspect-[4/3]'}`}
                  style={{ background: `rgba(${rgb}, ${alpha})` }}
                >
                  <span className={`font-mono font-medium tabular-nums text-ink ${compact ? 'text-[18px] leading-6' : 'text-[24px] leading-8'}`}>{v}</span>
                  <span className="font-mono text-label-sm tabular-nums text-ink-soft">
                    {((v / rowSum) * 100).toFixed(1)}%
                  </span>
                  <span className="mt-0.5 text-center text-[10px] leading-3.5 text-ink-muted">{captions[i][j]}</span>
                </div>
              );
            }),
          ];
        })}
      </div>
    </div>
  );
}
