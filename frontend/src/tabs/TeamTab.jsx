import { useState } from 'react';
import { Card, Grid, PageHead } from '../components/ui.jsx';
import { useI18n } from '../i18n.jsx';

const TEAM_MEMBERS = [
  { id: 'MEMBER-01', key: 'm1', accent: '#2563EB' },
  { id: 'MEMBER-02', key: 'm2', accent: '#10B981' },
  { id: 'MEMBER-03', key: 'm3', accent: '#F43F5E' },
];

const ARCH_BLOCKS = [
  {
    id: 'csv',
    key: 'b1',
    tab: 'csv',
    secondaryTab: 'contribute',
    owners: ['MEMBER-03'],
    step: '01',
  },
  {
    id: 'eda',
    key: 'b2',
    tab: 'eda',
    owners: ['MEMBER-03'],
    step: '02',
  },
  {
    id: 'ml',
    key: 'b3',
    tab: 'arena',
    subTab: 'overview',
    owners: ['MEMBER-01'],
    step: '03',
  },
  {
    id: 'tuning',
    key: 'b4',
    tab: 'arena',
    subTab: 'tuning',
    owners: ['MEMBER-01'],
    step: '04',
  },
  {
    id: 'live',
    key: 'b5',
    tab: 'live',
    owners: ['MEMBER-02'],
    step: '05',
  },
  {
    id: 'map',
    key: 'b6',
    tab: 'map',
    owners: ['MEMBER-02', 'MEMBER-03'],
    step: '06',
  },
];

const ENG_ROWS = [
  {
    id: 'e1',
    code: 'ENG-01',
    stack: ['pandas', 'numpy', 'CSV'],
    owners: ['MEMBER-03'],
    tab: 'contribute',
    tabCode: '06',
  },
  {
    id: 'e2',
    code: 'ENG-02',
    stack: ['scikit-learn', 'SVM', 'RF'],
    owners: ['MEMBER-01'],
    tab: 'arena',
    tabCode: '02',
  },
  {
    id: 'e3',
    code: 'ENG-03',
    stack: ['FastAPI', '1 Hz', 'Wi-Fi / RTT'],
    owners: ['MEMBER-02'],
    tab: 'live',
    tabCode: '01',
  },
  {
    id: 'e4',
    code: 'ENG-04',
    stack: ['SVG 10×10', 'Liang–Barsky', 'NLOS'],
    owners: ['MEMBER-02', 'MEMBER-03'],
    tab: 'map',
    tabCode: '03',
  },
];

const TIMELINE = [
  { version: 'v0.1', key: 't1', release: false },
  { version: 'v0.4', key: 't2', release: false },
  { version: 'v0.7', key: 't3', release: false },
  { version: 'v1.0', key: 't4', release: true },
];

export default function TeamTab({ onNavigate }) {
  const { t } = useI18n();
  const [selectedMemberId, setSelectedMemberId] = useState(null);

  const selectedMember = TEAM_MEMBERS.find((m) => m.id === selectedMemberId) ?? null;

  const toggleMember = (id) => {
    setSelectedMemberId((cur) => (cur === id ? null : id));
  };

  const kpis = [
    {
      code: 'KPI-01 // MOD',
      label: t('team.kpiModulesLabel'),
      value: t('team.kpiModulesVal'),
      unit: t('team.kpiModulesUnit'),
      sub: t('team.kpiModulesSub'),
      tone: 'text-[#B4C5FF]',
      dot: 'bg-accent',
    },
    {
      code: 'KPI-02 // DATA',
      label: t('team.kpiDatasetLabel'),
      value: t('team.kpiDatasetVal'),
      unit: t('team.kpiDatasetUnit'),
      sub: t('team.kpiDatasetSub'),
      tone: 'text-los',
      dot: 'bg-los',
    },
    {
      code: 'KPI-03 // ML',
      label: t('team.kpiMlLabel'),
      value: t('team.kpiMlVal'),
      unit: t('team.kpiMlUnit'),
      sub: t('team.kpiMlSub'),
      tone: 'text-ink',
      dot: 'bg-accent',
    },
    {
      code: 'KPI-04 // RF',
      label: t('team.kpiPracticeLabel'),
      value: t('team.kpiPracticeVal'),
      unit: t('team.kpiPracticeUnit'),
      sub: t('team.kpiPracticeSub'),
      tone: 'text-nlos',
      dot: 'bg-nlos',
    },
  ];

  return (
    <>
      <PageHead
        code={t('team.code')}
        title={t('team.title')}
        desc={t('team.desc')}
        right={
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex h-7 items-center gap-2 rounded border border-line bg-plane1 px-2.5 font-mono text-label-sm text-ink-soft">
              <span className="h-1.5 w-1.5 bg-accent" />
              {t('team.groupBadge')}
            </span>
            <span className="inline-flex h-7 items-center gap-2 rounded border border-los/40 bg-los/10 px-2.5 font-mono text-label-sm text-los">
              <span className="h-1.5 w-1.5 rounded-full bg-los" />
              {t('team.rosterBadge')}
            </span>
          </div>
        }
      />

      <Grid>
        {/* ---------- 1. Верхняя панель сводки (4 карточки) ---------- */}
        <div className="col-span-4 grid grid-cols-1 gap-4 md:col-span-8 md:grid-cols-2 xl:col-span-12 xl:grid-cols-4 xl:gap-6">
          {kpis.map((item) => (
            <section
              key={item.code}
              className="flex min-w-0 flex-col rounded border border-line bg-plane2"
            >
              <header className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-line px-3.5">
                <div className="flex items-center gap-2">
                  <span className={`h-1.5 w-1.5 shrink-0 ${item.dot}`} />
                  <span className="label-sm text-ink-dim">{item.code}</span>
                </div>
                <span className="label-sm text-ink-muted">{item.label}</span>
              </header>
              <div className="flex flex-1 flex-col justify-between p-4">
                <div className="flex items-baseline gap-2 font-mono tabular-nums">
                  <span className={`text-[28px] font-medium leading-9 ${item.tone}`}>{item.value}</span>
                  <span className="text-label-sm uppercase text-ink-dim">{item.unit}</span>
                </div>
                <p className="mt-2.5 text-body-sm text-ink-muted">{item.sub}</p>
              </div>
            </section>
          ))}
        </div>

        {/* ---------- 2. Интерактивная матрица ответственности (Слева: команда) ---------- */}
        <Card
          id={t('team.cardRoster')}
          className="col-span-4 md:col-span-8 xl:col-span-5"
          right={
            <button
              type="button"
              onClick={() => setSelectedMemberId(null)}
              className={
                selectedMemberId === null
                  ? 'btn-primary !h-6 !px-2 !text-label-sm'
                  : 'btn-secondary !h-6 !px-2 !text-label-sm'
              }
            >
              {t('team.showAll')}
            </button>
          }
        >
          <p className="mb-3 text-body-sm text-ink-dim">{t('team.rosterHint')}</p>

          <div className="flex flex-col gap-3">
            {TEAM_MEMBERS.map((member) => {
              const isSelected = selectedMemberId === member.id;
              const isDimmed = selectedMemberId !== null && !isSelected;
              return (
                <button
                  key={member.id}
                  type="button"
                  onClick={() => toggleMember(member.id)}
                  aria-pressed={isSelected}
                  className={`w-full rounded border p-3.5 text-left transition-colors duration-75 ease-linear ${
                    isSelected
                      ? 'border-accent bg-accent/10'
                      : isDimmed
                        ? 'border-line bg-plane1 opacity-60 hover:border-overlay hover:opacity-100'
                        : 'border-line bg-plane1 hover:border-overlay hover:bg-canvas/70'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={`inline-flex h-5 items-center rounded-sm border px-1.5 font-mono text-label-sm ${
                          isSelected
                            ? 'border-accent bg-accent text-white'
                            : 'border-line bg-canvas text-[#B4C5FF]'
                        }`}
                      >
                        {member.id}
                      </span>
                      <span className="font-head text-[15px] font-medium text-ink">
                        {t(`team.${member.key}Name`)}
                      </span>
                    </div>
                    <span className="font-mono text-label-sm text-ink-dim">
                      {t('team.modulesCount', {
                        n: ARCH_BLOCKS.filter((b) => b.owners.includes(member.id)).length,
                      })}
                    </span>
                  </div>

                  <div className="mt-1.5 font-mono text-label-sm uppercase text-los">
                    {t(`team.${member.key}Role`)}
                  </div>

                  <p className="mt-1.5 text-body-sm text-ink-muted">
                    {t(`team.${member.key}Desc`)}
                  </p>
                </button>
              );
            })}
          </div>
        </Card>

        {/* ---------- 2b. Интерактивная схема архитектуры проекта (6 блоков) ---------- */}
        <Card
          id={t('team.cardArch')}
          className="col-span-4 md:col-span-8 xl:col-span-7"
          right={
            <span className="font-mono text-label-sm text-ink-dim">
              {selectedMember
                ? t('team.filterActive', { id: selectedMember.id })
                : t('team.showAll').toUpperCase()}
            </span>
          }
        >
          {/* Компактная полоса потока данных (6 связанных узлов) */}
          <div className="mb-4 rounded border border-line bg-canvas px-3 py-2.5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="label-sm text-ink-dim">{t('team.archFlowLabel')}</span>
              {selectedMember && (
                <span className="inline-flex h-5 items-center gap-1.5 rounded-sm border border-accent bg-accent/15 px-1.5 font-mono text-label-sm text-[#B4C5FF]">
                  <span className="h-1.5 w-1.5 bg-accent" />
                  {selectedMember.id} · {t(`team.${selectedMember.key}Name`)}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
              {ARCH_BLOCKS.map((block, idx) => {
                const owned = selectedMember ? block.owners.includes(selectedMember.id) : false;
                return (
                  <div key={block.id} className="flex shrink-0 items-center gap-1">
                    <span
                      className={`inline-flex h-6 items-center gap-1 rounded-sm border px-2 font-mono text-label-sm ${
                        owned
                          ? 'border-accent bg-accent text-white'
                          : selectedMember
                            ? 'border-line bg-plane1 text-ink-dim'
                            : 'border-line bg-plane1 text-ink-soft'
                      }`}
                    >
                      <span>{block.step}</span>
                    </span>
                    {idx < ARCH_BLOCKS.length - 1 && (
                      <span className="font-mono text-label-sm text-ink-dim">→</span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* 6 связанных архитектурных блоков */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {ARCH_BLOCKS.map((block) => {
              const isOwned = selectedMember ? block.owners.includes(selectedMember.id) : false;
              const isDimmed = selectedMember !== null && !isOwned;

              return (
                <div
                  key={block.id}
                  className={`flex flex-col justify-between rounded border p-3.5 transition-colors duration-75 ease-linear ${
                    isOwned
                      ? 'border-accent bg-accent/10'
                      : isDimmed
                        ? 'border-line bg-canvas/60 opacity-45'
                        : 'border-line bg-plane1'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`font-mono text-label-sm ${
                          isOwned ? 'text-[#B4C5FF]' : 'text-ink-dim'
                        }`}
                      >
                        {t(`team.${block.key}Code`)}
                      </span>
                      {isOwned && (
                        <span className="inline-flex h-5 items-center gap-1 rounded-sm border border-accent bg-accent px-1.5 font-mono text-label-sm text-white">
                          {t('team.badgeAuthor')}
                        </span>
                      )}
                    </div>

                    <h3 className="mt-1.5 font-head text-[15px] font-medium leading-5 text-ink">
                      {t(`team.${block.key}Title`)}
                    </h3>

                    <p className="mt-1.5 text-body-sm text-ink-muted">
                      {t(`team.${block.key}Desc`)}
                    </p>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line/60 pt-2.5">
                    <div className="flex flex-wrap items-center gap-1">
                      {block.owners.map((oid) => {
                        const activeOwner = selectedMemberId === oid;
                        return (
                          <button
                            key={oid}
                            type="button"
                            onClick={() => toggleMember(oid)}
                            className={`rounded-sm border px-1.5 py-0.5 font-mono text-[10px] leading-3.5 transition-colors duration-75 ease-linear ${
                              activeOwner
                                ? 'border-accent bg-accent/20 text-[#B4C5FF]'
                                : 'border-line bg-canvas text-ink-dim hover:border-overlay hover:text-ink-soft'
                            }`}
                          >
                            {oid}
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex items-center gap-1.5">
                      {block.secondaryTab && (
                        <button
                          type="button"
                          onClick={() => onNavigate?.(block.secondaryTab)}
                          className="btn-secondary !h-6 !px-2 !text-label-sm"
                        >
                          {t('team.openContrib')}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onNavigate?.(block.tab, block.subTab)}
                        className={
                          isOwned
                            ? 'btn-primary !h-6 !px-2 !text-label-sm'
                            : 'btn-secondary !h-6 !px-2 !text-label-sm'
                        }
                      >
                        {t('team.openTab')}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>

        {/* ---------- 3. Таблица «Наш конкретный инженерный вклад» ---------- */}
        <Card
          id={t('team.cardEng')}
          className="col-span-4 md:col-span-8 xl:col-span-12"
          bodyClass="p-0"
          right={<span className="label-sm text-ink-dim">{t('team.engRight')}</span>}
        >
          <div className="overflow-x-auto">
            <table className="w-full text-label-md">
              <thead>
                <tr className="border-b border-line bg-plane1 text-left text-ink-dim">
                  <th className="w-56 px-4 py-2.5 font-normal">{t('team.colDirection')}</th>
                  <th className="px-4 py-2.5 font-normal">{t('team.colContribution')}</th>
                  <th className="w-52 px-4 py-2.5 font-normal">{t('team.colStack')}</th>
                  <th className="w-40 px-4 py-2.5 font-normal">{t('team.colOwners')}</th>
                  <th className="w-28 px-4 py-2.5 text-right font-normal">{t('team.colLink')}</th>
                </tr>
              </thead>
              <tbody>
                {ENG_ROWS.map((row) => {
                  const highlighted = selectedMember ? row.owners.includes(selectedMember.id) : false;
                  const dimmed = selectedMember !== null && !highlighted;
                  return (
                    <tr
                      key={row.id}
                      className={`border-b border-line/50 last:border-0 transition-colors duration-75 ${
                        highlighted
                          ? 'bg-accent/10'
                          : dimmed
                            ? 'opacity-50'
                            : 'hover:bg-plane1/60'
                      }`}
                    >
                      <td
                        className={`px-4 py-3 align-top ${
                          highlighted ? 'border-l-2 border-l-accent' : ''
                        }`}
                      >
                        <div className="font-mono text-label-sm text-[#B4C5FF]">{row.code}</div>
                        <div className="mt-0.5 font-head text-[14px] font-medium text-ink">
                          {t(`team.${row.id}Title`)}
                        </div>
                      </td>
                      <td className="px-4 py-3 align-top font-body text-body-sm text-ink-soft">
                        {t(`team.${row.id}Desc`)}
                      </td>
                      <td className="px-4 py-3 align-top">
                        <div className="flex flex-wrap gap-1">
                          {row.stack.map((tag) => (
                            <span
                              key={tag}
                              className="inline-flex h-5 items-center rounded-sm border border-line bg-canvas px-1.5 font-mono text-label-sm text-ink-muted"
                            >
                              {tag}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="px-4 py-3 align-top">
                        <div className="flex flex-wrap gap-1">
                          {row.owners.map((oid) => (
                            <button
                              key={oid}
                              type="button"
                              onClick={() => toggleMember(oid)}
                              className={`inline-flex h-5 items-center rounded-sm border px-1.5 font-mono text-label-sm ${
                                selectedMemberId === oid
                                  ? 'border-accent bg-accent text-white'
                                  : 'border-line bg-plane1 text-ink-soft hover:border-overlay'
                              }`}
                            >
                              {oid}
                            </button>
                          ))}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right align-top">
                        <button
                          type="button"
                          onClick={() => onNavigate?.(row.tab)}
                          className="btn-secondary !h-6 whitespace-nowrap !px-2 !text-label-sm"
                        >
                          {row.tabCode} · {t('team.openTab')}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>

        {/* ---------- 4. Таймлайн разработки (v0.1 → v1.0) ---------- */}
        <Card
          id={t('team.cardTimeline')}
          className="col-span-4 md:col-span-8 xl:col-span-12"
          right={<span className="label-sm text-ink-dim">{t('team.timelineRight')}</span>}
        >
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
            {TIMELINE.map((stage, idx) => (
              <div key={stage.version} className="relative flex flex-col">
                {/* Верхняя линия прогресса + узел версии */}
                <div className="mb-3 flex items-center gap-2">
                  <span
                    className={`inline-flex h-6 items-center gap-1.5 rounded-sm border px-2 font-mono text-label-sm ${
                      stage.release
                        ? 'border-los bg-los/15 text-los'
                        : 'border-accent/60 bg-accent/10 text-[#B4C5FF]'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 ${stage.release ? 'rounded-full bg-los' : 'bg-accent'}`}
                    />
                    {stage.version}
                  </span>
                  <span
                    className={`font-mono text-label-sm ${
                      stage.release ? 'text-los' : 'text-ink-dim'
                    }`}
                  >
                    {stage.release ? t('team.stageRelease') : t('team.stageDone')}
                  </span>
                  {idx < TIMELINE.length - 1 && (
                    <span className="hidden h-px flex-1 bg-line xl:block" />
                  )}
                </div>

                <div
                  className={`flex-1 rounded border p-3.5 ${
                    stage.release
                      ? 'border-los/50 bg-plane1'
                      : 'border-line bg-plane1'
                  }`}
                >
                  <div className="font-head text-[14px] font-medium text-ink">
                    {t(`team.${stage.key}Title`)}
                  </div>
                  <p className="mt-1.5 text-body-sm text-ink-muted">
                    {t(`team.${stage.key}Desc`)}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </Card>
      </Grid>
    </>
  );
}
