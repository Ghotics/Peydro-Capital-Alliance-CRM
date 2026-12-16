/* All the numbers of the "Métricas" page, worked out in the browser.
   The data comes from Supabase already filtered by the access rules (owners: everything; specialists: their
   departments + their leads), so these functions never decide who sees what. They only count.
   Dates are counted in Madrid time. */
import { ALL_FORMS, OPEN_STAGES, STAGES, departmentLabel, FORM_SHORT, stageLabel, INTERESTS } from './labels';
import type { FormKind, Stage, TeamMember } from './types';

/* ------------------------------------------------------------------ data in */

export interface MLead {
  id: string;
  created_at: string;
  updated_at: string | null;
  stage: Stage;
  form: FormKind;
  department: string | null;
  owner_id: string | null;
  campaign_id: string | null;
  building_id: string | null;
  interests: string[] | null;
  utm: Record<string, string> | null;
  meeting_at: string | null;
  lost_reason: string | null;
  deal_value_eur: number | string | null;
}
export interface MEvent {
  lead_id: string;
  actor_id: string | null;
  kind: string;
  from_value: string | null;
  to_value: string | null;
  created_at: string;
}
export interface MNote {
  lead_id: string;
  author_id: string;
  created_at: string;
}
export interface MTouch {
  lead_id: string;
  first_touch_at: string | null;
}
export interface MScan {
  campaign_id: string;
  scanned_at: string;
}
export interface MCampaign {
  id: string;
  name: string;
  form: FormKind;
  active: boolean;
  building_id: string | null;
}
export interface MBuilding {
  id: string;
  name: string;
  partner: { name: string } | null;
}

export interface MetricsData {
  leads: MLead[];
  events: MEvent[];
  notes: MNote[];
  touches: MTouch[];
  /** Empty for specialists (only owners can read scans). */
  scans: MScan[];
  campaigns: MCampaign[];
  buildings: MBuilding[];
}

/* ------------------------------------------------------------------ filters */

export type PeriodKey = '7d' | '30d' | '90d' | '12m' | 'all';

export const PERIODS: { key: PeriodKey; label: string; days: number | null }[] = [
  { key: '7d', label: '7 días', days: 7 },
  { key: '30d', label: '30 días', days: 30 },
  { key: '90d', label: '90 días', days: 90 },
  { key: '12m', label: '12 meses', days: 365 },
  { key: 'all', label: 'Todo', days: null },
];

export interface MetricFilters {
  period: PeriodKey;
  form: FormKind | '';
  /** '' = all, '-' = leads without department, otherwise a department key. */
  department: string;
  /** '' = everyone, 'none' = nobody assigned, otherwise a team member id. */
  owner: string;
}

export const emptyMetricFilters: MetricFilters = { period: '30d', form: '', department: '', owner: '' };

/* ------------------------------------------------------------------ colours */

/** Categorical colours, always in this order (checked for colour-blind safety on the CRM background). */
export const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
/** "Otros", "Sin asignar", "Periodo anterior": a quiet grey, never a series colour. */
export const NEUTRAL = '#b9b1a3';
/** One series alone: the PCA gold. */
export const GOLD = '#9a7636';
/** Light gold for tracks and backgrounds of bars and rings. */
export const GOLD_TRACK = '#efe6d3';
/** Ordered steps (funnel): one hue, light to dark. */
export const ORDINAL = ['#c9a663', '#b08c48', '#967438', '#7c5e29', '#634a1d', '#4b3713'];
/** Heat (heatmap, cross table): one hue, near-empty to most. */
export const HEAT = ['#f1e7d3', '#e3cfa6', '#d0b277', '#b08c48', '#8a6a33', '#5e4620'];

/** Each stage keeps its colour in every chart. */
export const STAGE_COLOR: Record<Stage, string> = {
  new: SERIES[0],
  contacted: SERIES[1],
  qualified: SERIES[2],
  meeting_booked: SERIES[3],
  proposal_sent: SERIES[4],
  won: SERIES[5],
  not_ready: SERIES[6],
  lost: SERIES[7],
};

const DEPARTMENT_ORDER = ['giza', 'planificacion-financiera', 'tecnologia', 'telecomunicaciones', 'marketing', 'consulta', 'quick', 'contact', 'meeting'];

export function departmentColor(dep: string | null): string {
  if (dep === 'meeting') return GOLD; // there are 8 series colours and this is the 9th department
  const i = DEPARTMENT_ORDER.indexOf(dep ?? '');
  return i >= 0 ? SERIES[i] : NEUTRAL;
}

export const FORM_COLOR: Record<FormKind, string> = {
  giza: SERIES[0],
  business_office: SERIES[1],
  quick: SERIES[6],
  contact: SERIES[7],
  meeting: GOLD,
};

/* ------------------------------------------------------------------ dates (Madrid) */

const DAY = 86_400_000;
const partsFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Madrid',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  hourCycle: 'h23',
  weekday: 'short',
});
const WEEKDAY: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

interface Local {
  /** YYYY-MM-DD */
  day: string;
  hour: number;
  /** 0 = Monday … 6 = Sunday */
  weekday: number;
}

export function madrid(ms: number): Local {
  const p: Record<string, string> = {};
  for (const part of partsFormat.formatToParts(new Date(ms))) p[part.type] = part.value;
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24, weekday: WEEKDAY[p.weekday] ?? 0 };
}

export type Grain = 'day' | 'week' | 'month';

function mondayOf(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

function bucketOf(ms: number, grain: Grain): string {
  const day = madrid(ms).day;
  if (grain === 'day') return day;
  if (grain === 'week') return mondayOf(day);
  return day.slice(0, 7);
}

const labelDay = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const labelMonth = new Intl.DateTimeFormat('es-ES', { month: 'short', timeZone: 'UTC' });
const labelMonthLong = new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** Months: "oct", "nov"…, and the year on January ("ene 2026") so the axis never reads like a day. */
function bucketLabel(key: string, grain: Grain): string {
  if (grain === 'month') {
    const month = labelMonth.format(new Date(`${key}-01T00:00:00Z`));
    return key.endsWith('-01') ? `${month} ${key.slice(0, 4)}` : month;
  }
  return labelDay.format(new Date(`${key}T00:00:00Z`));
}

function bucketTitle(key: string, grain: Grain): string {
  if (grain === 'month') return labelMonthLong.format(new Date(`${key}-01T00:00:00Z`));
  if (grain === 'week') return `Semana del ${labelDay.format(new Date(`${key}T00:00:00Z`))}`;
  return new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(
    new Date(`${key}T00:00:00Z`),
  );
}

/* ------------------------------------------------------------------ small helpers */

const t = (iso: string) => Date.parse(iso);

function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function average(values: number[]): number | null {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
}

function money(l: MLead): number {
  const n = Number(l.deal_value_eur ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function count<T>(items: T[], key: (item: T) => string): Map<string, number> {
  const out = new Map<string, number>();
  for (const item of items) {
    const k = key(item);
    out.set(k, (out.get(k) ?? 0) + 1);
  }
  return out;
}

function ratio(part: number, whole: number): number | null {
  return whole ? part / whole : null;
}

/** How far along the sales path a stage is. Not ready / lost are not on the path. */
const STAGE_STEP: Partial<Record<Stage, number>> = {
  new: 0,
  contacted: 1,
  qualified: 2,
  meeting_booked: 3,
  proposal_sent: 4,
  won: 5,
};

export const FUNNEL_STEPS = ['Recibidos', 'Contactados', 'Cualificados', 'Con reunión', 'Con propuesta', 'Ganados'];

/** One-word source of a lead, for the "Fuente" chart. */
export function sourceOf(l: MLead): string {
  const s = l.utm?.utm_source?.trim().toLowerCase();
  if (s) {
    if (/^(ig|instagram)/.test(s)) return 'Instagram';
    if (/^(fb|facebook|meta)/.test(s)) return 'Facebook';
    if (/^(google|adwords|gads)/.test(s)) return 'Google';
    if (/^(li|linkedin)/.test(s)) return 'LinkedIn';
    if (/^(wa|whatsapp)/.test(s)) return 'WhatsApp';
    if (/^(tiktok|tt)/.test(s)) return 'TikTok';
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  if (l.campaign_id) return 'QR / enlace de campaña';
  return 'Web directa';
}

/** "visita fallida" and "Visita fallida." count as the same reason. */
function reasonKey(text: string): string {
  return text.trim().replace(/\s+/g, ' ').replace(/[.]+$/, '').toLowerCase();
}

/** How a reason is shown: as it was first written, with a capital letter. */
function reasonLabel(text: string): string {
  const clean = text.trim().replace(/\s+/g, ' ').replace(/[.]+$/, '');
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

/** Stable colours for lists that change with the data (sources, partners, owners): decided from ALL the data,
    by how often each value appears, so filtering never repaints a value. */
export function stableColors(keys: string[], fixedNeutral: string[] = []): Map<string, string> {
  const byCount = [...count(keys, (k) => k).entries()]
    .filter(([k]) => !fixedNeutral.includes(k))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'es'));
  const out = new Map<string, string>();
  byCount.forEach(([k], i) => out.set(k, i < 7 ? SERIES[i] : NEUTRAL));
  fixedNeutral.forEach((k) => out.set(k, NEUTRAL));
  return out;
}

/* ------------------------------------------------------------------ results */

export interface Slice {
  key: string;
  label: string;
  value: number;
  color: string;
}

export interface Series {
  key: string;
  label: string;
  color: string;
  values: number[];
  kind: 'bar' | 'line';
}

export interface TimeAxis {
  grain: Grain;
  keys: string[];
  labels: string[];
  titles: string[];
}

export interface Kpi {
  value: number | null;
  prev: number | null;
}

export interface TeamRow {
  id: string;
  name: string;
  color: string;
  assigned: number;
  open: number;
  won: number;
  wonValue: number;
  medianResponseHours: number | null;
  notes: number;
  stageChanges: number;
}

export interface CampaignRow {
  id: string;
  name: string;
  scans: number;
  leads: number;
  won: number;
}

export interface Metrics {
  range: { start: number; end: number; hasPrev: boolean; label: string };
  totals: {
    leads: Kpi;
    won: Kpi;
    conversion: Kpi;
    wonValue: Kpi;
    avgTicket: Kpi;
    medianResponseHours: Kpi;
    medianCycleDays: Kpi;
    lossRate: Kpi;
    scans: Kpi;
    scanToLead: number | null;
    openCount: number;
    openValue: number;
    untouched48h: number;
    meetingsNext7: number;
    unassignedOpen: number;
  };
  axis: TimeAxis;
  sparkLeads: number[];
  sparkWon: number[];
  sparkValue: number[];
  evolution: Series[];
  byFormOverTime: Series[];
  byDepartmentOverTime: Series[];
  cumulativeValue: Series[];
  activity: Series[];
  outcome: Slice[];
  openByStage: Slice[];
  funnel: { label: string; value: number }[];
  stageDays: { key: Stage; label: string; days: number; samples: number }[];
  lostReasons: { label: string; value: number }[];
  lostAt: Slice[];
  byForm: Slice[];
  byDepartment: Slice[];
  departmentConversion: { key: string; label: string; leads: number; won: number; rate: number | null; color: string }[];
  valueByDepartment: { key: string; label: string; value: number; color: string }[];
  openValueByStage: { key: string; label: string; value: number; color: string }[];
  sources: Slice[];
  interests: { label: string; value: number; of: number }[];
  campaigns: CampaignRow[];
  buildings: { label: string; value: number }[];
  partners: Slice[];
  workload: Slice[];
  gauges: { label: string; value: number | null; detail: string }[];
  team: TeamRow[];
  responseBuckets: { label: string; value: number; neutral?: boolean }[];
  speedConversion: { label: string; leads: number; won: number; rate: number | null }[];
  heatmap: { values: number[][]; max: number };
  aging: { categories: string[]; series: Series[] };
}

/* ------------------------------------------------------------------ the calculation */

export function computeMetrics(data: MetricsData, f: MetricFilters, team: TeamMember[], nowMs = Date.now()): Metrics {
  /* 1. Who / what is in the picture (everything except the period). */
  const scoped = data.leads.filter(
    (l) =>
      (!f.form || l.form === f.form) &&
      (!f.department || (l.department ?? '-') === f.department) &&
      (!f.owner || (f.owner === 'none' ? !l.owner_id : l.owner_id === f.owner)),
  );
  const scopedIds = new Set(scoped.map((l) => l.id));

  /* 2. The period and the one before it (same length). */
  const period = PERIODS.find((p) => p.key === f.period) ?? PERIODS[1];
  const end = nowMs;
  const earliest = scoped.length ? Math.min(...scoped.map((l) => t(l.created_at))) : nowMs - 30 * DAY;
  const start = period.days ? end - period.days * DAY : Math.min(earliest, end - 7 * DAY);
  const span = end - start;
  const hasPrev = period.days !== null;
  const prevStart = start - span;
  const inRange = (ms: number) => ms >= start && ms <= end;
  const inPrevRange = (ms: number) => hasPrev && ms >= prevStart && ms < start;

  const cohort = scoped.filter((l) => inRange(t(l.created_at)));
  const prevCohort = scoped.filter((l) => inPrevRange(t(l.created_at)));

  /* 3. History per lead (stage changes, oldest first). */
  const stageEvents = new Map<string, MEvent[]>();
  for (const e of data.events) {
    if (e.kind !== 'stage' || !scopedIds.has(e.lead_id)) continue;
    const list = stageEvents.get(e.lead_id) ?? [];
    list.push(e);
    stageEvents.set(e.lead_id, list);
  }
  stageEvents.forEach((list) => list.sort((a, b) => t(a.created_at) - t(b.created_at)));

  const touchAt = new Map<string, number>();
  for (const r of data.touches) if (r.first_touch_at) touchAt.set(r.lead_id, t(r.first_touch_at));
  const responseHours = (l: MLead): number | null => {
    const at = touchAt.get(l.id);
    return at === undefined ? null : Math.max(0, (at - t(l.created_at)) / 3_600_000);
  };

  /** When the lead was won (last move to "won"); for old leads without history, the last update. */
  const wonAt = (l: MLead): number | null => {
    if (l.stage !== 'won') return null;
    const ev = [...(stageEvents.get(l.id) ?? [])].reverse().find((e) => e.to_value === 'won');
    if (ev) return t(ev.created_at);
    return t(l.updated_at ?? l.created_at);
  };

  /** Furthest step reached: current stage, or the furthest stage in its history (for lost / not ready leads). */
  const furthest = (l: MLead): number => {
    let step = STAGE_STEP[l.stage] ?? 0;
    for (const e of stageEvents.get(l.id) ?? []) {
      const s = STAGE_STEP[e.to_value as Stage];
      if (s !== undefined && s > step) step = s;
    }
    return step;
  };

  const wonInRange = scoped.filter((l) => {
    const w = wonAt(l);
    return w !== null && inRange(w);
  });
  const wonInPrev = scoped.filter((l) => {
    const w = wonAt(l);
    return w !== null && inPrevRange(w);
  });

  /* 4. Headline numbers. */
  const sum = (ls: MLead[]) => ls.reduce((n, l) => n + money(l), 0);
  const withValue = (ls: MLead[]) => ls.filter((l) => money(l) > 0);
  const responseMedian = (ls: MLead[]) =>
    median(ls.map(responseHours).filter((h): h is number => h !== null));
  const cycleMedian = (ls: MLead[]) =>
    median(ls.map((l) => ((wonAt(l) ?? 0) - t(l.created_at)) / DAY).filter((d) => d >= 0));
  const lossRate = (ls: MLead[]) => {
    const lost = ls.filter((l) => l.stage === 'lost').length;
    const won = ls.filter((l) => l.stage === 'won').length;
    return ratio(lost, lost + won);
  };
  const avgTicket = (ls: MLead[]) => average(withValue(ls).map(money));

  const formOk = (campaignId: string) => {
    if (!f.form) return true;
    return data.campaigns.find((c) => c.id === campaignId)?.form === f.form;
  };
  const scansIn = data.scans.filter((s) => inRange(t(s.scanned_at)) && formOk(s.campaign_id));
  const scansPrev = data.scans.filter((s) => inPrevRange(t(s.scanned_at)) && formOk(s.campaign_id));
  const campaignLeadsIn = cohort.filter((l) => l.campaign_id).length;

  const open = scoped.filter((l) => OPEN_STAGES.includes(l.stage));

  const totals: Metrics['totals'] = {
    leads: { value: cohort.length, prev: hasPrev ? prevCohort.length : null },
    won: { value: wonInRange.length, prev: hasPrev ? wonInPrev.length : null },
    conversion: {
      value: ratio(cohort.filter((l) => l.stage === 'won').length, cohort.length),
      prev: hasPrev ? ratio(prevCohort.filter((l) => l.stage === 'won').length, prevCohort.length) : null,
    },
    wonValue: { value: sum(wonInRange), prev: hasPrev ? sum(wonInPrev) : null },
    avgTicket: { value: avgTicket(wonInRange), prev: hasPrev ? avgTicket(wonInPrev) : null },
    medianResponseHours: { value: responseMedian(cohort), prev: hasPrev ? responseMedian(prevCohort) : null },
    medianCycleDays: { value: cycleMedian(wonInRange), prev: hasPrev ? cycleMedian(wonInPrev) : null },
    lossRate: { value: lossRate(cohort), prev: hasPrev ? lossRate(prevCohort) : null },
    scans: { value: scansIn.length, prev: hasPrev ? scansPrev.length : null },
    scanToLead: ratio(campaignLeadsIn, scansIn.length),
    openCount: open.length,
    openValue: sum(open),
    untouched48h: scoped.filter(
      (l) => l.stage === 'new' && !touchAt.has(l.id) && nowMs - t(l.created_at) > 2 * DAY,
    ).length,
    meetingsNext7: scoped.filter((l) => l.meeting_at && t(l.meeting_at) >= nowMs && t(l.meeting_at) <= nowMs + 7 * DAY)
      .length,
    unassignedOpen: open.filter((l) => !l.owner_id).length,
  };

  /* 5. Time axis: days for short periods, weeks up to ~4 months, months after that. */
  const spanDays = span / DAY;
  const grain: Grain = spanDays <= 31 ? 'day' : spanDays <= 120 ? 'week' : 'month';
  const keys: string[] = [];
  for (let ms = start; ms <= end + DAY; ms += DAY) {
    const k = bucketOf(Math.min(ms, end), grain);
    if (keys[keys.length - 1] !== k && !keys.includes(k)) keys.push(k);
  }
  const index = new Map(keys.map((k, i) => [k, i]));
  const axis: TimeAxis = {
    grain,
    keys,
    labels: keys.map((k) => bucketLabel(k, grain)),
    titles: keys.map((k) => bucketTitle(k, grain)),
  };
  const zeros = () => keys.map(() => 0);
  const put = (arr: number[], ms: number, amount = 1) => {
    const i = index.get(bucketOf(ms, grain));
    if (i !== undefined) arr[i] += amount;
  };

  const leadsPer = zeros();
  cohort.forEach((l) => put(leadsPer, t(l.created_at)));
  const wonPer = zeros();
  const valuePer = zeros();
  wonInRange.forEach((l) => {
    const w = wonAt(l)!;
    put(wonPer, w);
    put(valuePer, w, money(l));
  });
  /* The previous period, moved forward onto this period's dates. */
  const prevPer = zeros();
  if (hasPrev) prevCohort.forEach((l) => put(prevPer, t(l.created_at) + span));

  const evolution: Series[] = [
    { key: 'leads', label: 'Leads recibidos', color: GOLD, values: leadsPer, kind: 'bar' },
    { key: 'won', label: 'Ganados', color: SERIES[5], values: wonPer, kind: 'line' },
  ];
  if (hasPrev) evolution.push({ key: 'prev', label: 'Leads · periodo anterior', color: NEUTRAL, values: prevPer, kind: 'line' });

  const byFormOverTime: Series[] = ALL_FORMS
    .filter((form) => !f.form || f.form === form)
    .map((form) => {
      const values = zeros();
      cohort.filter((l) => l.form === form).forEach((l) => put(values, t(l.created_at)));
      return { key: form, label: FORM_SHORT[form], color: FORM_COLOR[form], values, kind: 'bar' as const };
    })
    .filter((s) => s.values.some((v) => v > 0));

  const depKeys = [...new Set(cohort.map((l) => l.department ?? '-'))].sort(
    (a, b) => DEPARTMENT_ORDER.indexOf(a) - DEPARTMENT_ORDER.indexOf(b),
  );
  const byDepartmentOverTime: Series[] = depKeys.map((dep) => {
    const values = zeros();
    cohort.filter((l) => (l.department ?? '-') === dep).forEach((l) => put(values, t(l.created_at)));
    const real = dep === '-' ? null : dep;
    return { key: dep, label: departmentLabel(real), color: departmentColor(real), values, kind: 'bar' as const };
  });

  let running = 0;
  const cumulativeValue: Series[] = [
    {
      key: 'value',
      label: 'Valor ganado acumulado',
      color: GOLD,
      values: valuePer.map((v) => (running += v)),
      kind: 'line',
    },
  ];

  const changesPer = zeros();
  const notesPer = zeros();
  data.events.forEach((e) => {
    if (e.kind === 'stage' && e.actor_id && scopedIds.has(e.lead_id) && inRange(t(e.created_at))) put(changesPer, t(e.created_at));
  });
  data.notes.forEach((n) => {
    if (scopedIds.has(n.lead_id) && inRange(t(n.created_at))) put(notesPer, t(n.created_at));
  });
  const activity: Series[] = [
    { key: 'changes', label: 'Cambios de etapa', color: SERIES[0], values: changesPer, kind: 'bar' },
    { key: 'notes', label: 'Notas escritas', color: SERIES[1], values: notesPer, kind: 'bar' },
  ];

  /* 6. Funnel and stages. */
  const outcomeCount = (pred: (l: MLead) => boolean) => cohort.filter(pred).length;
  const outcome: Slice[] = [
    { key: 'open', label: 'En curso', value: outcomeCount((l) => OPEN_STAGES.includes(l.stage)), color: SERIES[0] },
    { key: 'won', label: 'Ganados', value: outcomeCount((l) => l.stage === 'won'), color: STAGE_COLOR.won },
    { key: 'not_ready', label: 'Aún no está listo', value: outcomeCount((l) => l.stage === 'not_ready'), color: STAGE_COLOR.not_ready },
    { key: 'lost', label: 'Perdidos', value: outcomeCount((l) => l.stage === 'lost'), color: STAGE_COLOR.lost },
  ];

  const openByStage: Slice[] = OPEN_STAGES.map((s) => ({
    key: s,
    label: stageLabel(s),
    value: open.filter((l) => l.stage === s).length,
    color: STAGE_COLOR[s],
  }));

  const steps = cohort.map(furthest);
  const funnel = FUNNEL_STEPS.map((label, i) => ({ label, value: steps.filter((s) => s >= i).length }));

  /* Time spent in each stage: every stretch that ENDED inside the period. */
  const stretches = new Map<Stage, number[]>();
  for (const l of scoped) {
    const evs = stageEvents.get(l.id) ?? [];
    let from = t(l.created_at);
    let stage: Stage = ((evs[0]?.from_value as Stage | null) ?? 'new') as Stage;
    for (const e of evs) {
      const at = t(e.created_at);
      if (inRange(at) && OPEN_STAGES.includes(stage)) {
        const list = stretches.get(stage) ?? [];
        list.push((at - from) / DAY);
        stretches.set(stage, list);
      }
      from = at;
      stage = (e.to_value ?? stage) as Stage;
    }
  }
  const stageDays = OPEN_STAGES.map((s) => {
    const list = stretches.get(s) ?? [];
    return { key: s, label: stageLabel(s), days: average(list) ?? 0, samples: list.length };
  });

  const reasons = count(
    cohort.filter((l) => (l.stage === 'lost' || l.stage === 'not_ready') && l.lost_reason?.trim()),
    (l) => reasonKey(l.lost_reason!),
  );
  const noReason = cohort.filter((l) => (l.stage === 'lost' || l.stage === 'not_ready') && !l.lost_reason?.trim()).length;
  const reasonNames = new Map<string, string>();
  for (const l of cohort) {
    if (l.lost_reason?.trim() && !reasonNames.has(reasonKey(l.lost_reason))) {
      reasonNames.set(reasonKey(l.lost_reason), reasonLabel(l.lost_reason));
    }
  }
  const reasonRows = [...reasons.entries()].sort((a, b) => b[1] - a[1]);
  const lostReasons = reasonRows.slice(0, 6).map(([key, value]) => ({ label: reasonNames.get(key) ?? key, value }));
  const otherReasons = reasonRows.slice(6).reduce((n, [, v]) => n + v, 0);
  if (otherReasons) lostReasons.push({ label: 'Otros motivos', value: otherReasons });
  if (noReason) lostReasons.push({ label: 'Sin motivo escrito', value: noReason });

  /* The stage a lost lead was in when it was lost (no history = lost straight from "Nuevo"). */
  const lostFrom = cohort
    .filter((l) => l.stage === 'lost')
    .map((l) => {
      const ev = [...(stageEvents.get(l.id) ?? [])].reverse().find((e) => e.to_value === 'lost');
      const from = (ev?.from_value ?? 'new') as Stage;
      return OPEN_STAGES.includes(from) ? from : 'new';
    });
  const lostAt: Slice[] = OPEN_STAGES.map((s) => ({
    key: s,
    label: stageLabel(s),
    value: lostFrom.filter((x) => x === s).length,
    color: STAGE_COLOR[s],
  }));

  /* 7. Where leads come from. */
  const byForm: Slice[] = ALL_FORMS.map((form) => ({
    key: form,
    label: FORM_SHORT[form],
    value: cohort.filter((l) => l.form === form).length,
    color: FORM_COLOR[form],
  }));

  const byDepartment: Slice[] = depKeys.map((dep) => {
    const real = dep === '-' ? null : dep;
    return {
      key: dep,
      label: departmentLabel(real),
      value: cohort.filter((l) => (l.department ?? '-') === dep).length,
      color: departmentColor(real),
    };
  });

  const departmentConversion = depKeys
    .map((dep) => {
      const real = dep === '-' ? null : dep;
      const ls = cohort.filter((l) => (l.department ?? '-') === dep);
      const won = ls.filter((l) => l.stage === 'won').length;
      return { key: dep, label: departmentLabel(real), leads: ls.length, won, rate: ratio(won, ls.length), color: departmentColor(real) };
    })
    .sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1));

  const valueByDepartment = depKeys
    .map((dep) => {
      const real = dep === '-' ? null : dep;
      return {
        key: dep,
        label: departmentLabel(real),
        value: sum(wonInRange.filter((l) => (l.department ?? '-') === dep)),
        color: departmentColor(real),
      };
    })
    .filter((r) => r.value > 0)
    .sort((a, b) => b.value - a.value);

  const openValueByStage = OPEN_STAGES.map((s) => ({
    key: s,
    label: stageLabel(s),
    value: sum(open.filter((l) => l.stage === s)),
    color: STAGE_COLOR[s],
  }));

  /* Sources: colours decided from all leads, so they stay put when filtering. */
  const sourceColors = stableColors(data.leads.map(sourceOf));
  const sourceCounts = [...count(cohort, sourceOf).entries()].sort((a, b) => b[1] - a[1]);
  const sources: Slice[] = sourceCounts
    .filter(([k]) => sourceColors.get(k) !== NEUTRAL)
    .slice(0, 6)
    .map(([k, v]) => ({ key: k, label: k, value: v, color: sourceColors.get(k)! }));
  const shown = new Set(sources.map((s) => s.key));
  const otherSources = sourceCounts.filter(([k]) => !shown.has(k)).reduce((n, [, v]) => n + v, 0);
  if (otherSources) sources.push({ key: 'otros', label: 'Otras fuentes', value: otherSources, color: NEUTRAL });

  const giza = cohort.filter((l) => l.form === 'giza');
  const interests = Object.entries(INTERESTS)
    .map(([key, label]) => ({ label, value: giza.filter((l) => l.interests?.includes(key)).length, of: giza.length }))
    .sort((a, b) => b.value - a.value);

  const campaignName = new Map(data.campaigns.map((c) => [c.id, c.name]));
  const campaignRows = new Map<string, CampaignRow>();
  const row = (id: string) => {
    let r = campaignRows.get(id);
    if (!r) {
      r = { id, name: campaignName.get(id) ?? 'Campaña borrada', scans: 0, leads: 0, won: 0 };
      campaignRows.set(id, r);
    }
    return r;
  };
  scansIn.forEach((s) => row(s.campaign_id).scans++);
  cohort.forEach((l) => {
    if (!l.campaign_id) return;
    const r = row(l.campaign_id);
    r.leads++;
    if (l.stage === 'won') r.won++;
  });
  const campaigns = [...campaignRows.values()]
    .filter((r) => r.scans || r.leads)
    .sort((a, b) => b.leads - a.leads || b.scans - a.scans)
    .slice(0, 10);

  const buildingById = new Map(data.buildings.map((b) => [b.id, b]));
  const buildingName = (id: string) => {
    const b = buildingById.get(id);
    if (!b) return 'Edificio borrado';
    return [b.partner?.name, b.name].filter(Boolean).join(' · ');
  };
  const buildings = [...count(cohort.filter((l) => l.building_id), (l) => buildingName(l.building_id!)).entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([label, value]) => ({ label, value }));

  const partnerOf = (l: MLead) => (l.building_id ? buildingById.get(l.building_id)?.partner?.name ?? 'Sin socio' : null);
  const partnerColors = stableColors(
    data.leads.map(partnerOf).filter((p): p is string => p !== null),
    ['Sin socio'],
  );
  const partners: Slice[] = [...count(cohort.filter((l) => partnerOf(l) !== null), (l) => partnerOf(l)!).entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => ({ key: k, label: k, value: v, color: partnerColors.get(k) ?? NEUTRAL }));

  /* 8. Team. Colours follow the team list (always the same order), so a filter never repaints a person. */
  const ownerColor = new Map(team.map((m, i) => [m.id, i < SERIES.length ? SERIES[i] : NEUTRAL]));
  const nameOf = new Map(team.map((m) => [m.id, m.name]));
  const workload: Slice[] = [...count(open, (l) => l.owner_id ?? 'none').entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([id, value]) => ({
      key: id,
      label: id === 'none' ? 'Sin asignar' : nameOf.get(id) ?? 'Antiguo miembro',
      value,
      color: id === 'none' ? NEUTRAL : ownerColor.get(id) ?? NEUTRAL,
    }));

  const touched24 = cohort.filter((l) => {
    const h = responseHours(l);
    return h !== null && h <= 24;
  }).length;
  const assigned = cohort.filter((l) => l.owner_id).length;
  const reachedMeeting = steps.filter((s) => s >= 3).length;
  const cohortWon = cohort.filter((l) => l.stage === 'won').length;
  const gauges = [
    { label: 'Respondidos en menos de 24 h', value: ratio(touched24, cohort.length), detail: `${touched24} de ${cohort.length}` },
    { label: 'Con persona asignada', value: ratio(assigned, cohort.length), detail: `${assigned} de ${cohort.length}` },
    { label: 'Llegan a reunión', value: ratio(reachedMeeting, cohort.length), detail: `${reachedMeeting} de ${cohort.length}` },
    { label: 'Acaban en venta', value: ratio(cohortWon, cohort.length), detail: `${cohortWon} de ${cohort.length}` },
  ];

  const teamRows: TeamRow[] = team.map((m) => {
    const mine = cohort.filter((l) => l.owner_id === m.id);
    const won = wonInRange.filter((l) => l.owner_id === m.id);
    return {
      id: m.id,
      name: m.name,
      color: ownerColor.get(m.id) ?? NEUTRAL,
      assigned: mine.length,
      open: open.filter((l) => l.owner_id === m.id).length,
      won: won.length,
      wonValue: sum(won),
      medianResponseHours: responseMedian(mine),
      notes: data.notes.filter((n) => n.author_id === m.id && scopedIds.has(n.lead_id) && inRange(t(n.created_at))).length,
      stageChanges: data.events.filter(
        (e) => e.kind === 'stage' && e.actor_id === m.id && scopedIds.has(e.lead_id) && inRange(t(e.created_at)),
      ).length,
    };
  });
  const team_ = teamRows.filter((r) => r.assigned || r.open || r.won || r.notes || r.stageChanges);

  /* 9. Speed. */
  const RESPONSE_BUCKETS: { label: string; max: number }[] = [
    { label: '< 1 h', max: 1 },
    { label: '1–4 h', max: 4 },
    { label: '4–24 h', max: 24 },
    { label: '1–3 días', max: 72 },
    { label: '> 3 días', max: Infinity },
  ];
  const hoursList = cohort.map(responseHours);
  const responseBuckets: Metrics['responseBuckets'] = RESPONSE_BUCKETS.map((b, i) => ({
    label: b.label,
    value: hoursList.filter((h) => h !== null && h <= b.max && (i === 0 || h > RESPONSE_BUCKETS[i - 1].max)).length,
  }));
  responseBuckets.push({ label: 'Sin respuesta', value: hoursList.filter((h) => h === null).length, neutral: true });

  const SPEED: { label: string; test: (h: number | null) => boolean }[] = [
    { label: 'Respondidos en < 1 h', test: (h) => h !== null && h <= 1 },
    { label: 'Entre 1 y 24 h', test: (h) => h !== null && h > 1 && h <= 24 },
    { label: 'Más de 24 h', test: (h) => h !== null && h > 24 },
    { label: 'Sin respuesta', test: (h) => h === null },
  ];
  const speedConversion = SPEED.map((s) => {
    const ls = cohort.filter((l) => s.test(responseHours(l)));
    const won = ls.filter((l) => l.stage === 'won').length;
    return { label: s.label, leads: ls.length, won, rate: ratio(won, ls.length) };
  });

  /* Weekday × 2-hour block. */
  const heat = Array.from({ length: 7 }, () => Array.from({ length: 12 }, () => 0));
  cohort.forEach((l) => {
    const p = madrid(t(l.created_at));
    heat[p.weekday][Math.floor(p.hour / 2)]++;
  });

  /* How old the open leads are, by stage. */
  const AGES: { label: string; max: number }[] = [
    { label: '0–7 días', max: 7 },
    { label: '8–30 días', max: 30 },
    { label: '31–90 días', max: 90 },
    { label: 'Más de 90 días', max: Infinity },
  ];
  const ageIndex = (l: MLead) => {
    const d = (nowMs - t(l.created_at)) / DAY;
    return AGES.findIndex((a) => d <= a.max);
  };
  const aging = {
    categories: AGES.map((a) => a.label),
    series: OPEN_STAGES.map((s) => {
      const values = AGES.map(() => 0);
      open.filter((l) => l.stage === s).forEach((l) => values[ageIndex(l)]++);
      return { key: s, label: stageLabel(s), color: STAGE_COLOR[s], values, kind: 'bar' as const };
    }),
  };

  return {
    range: { start, end, hasPrev, label: period.key === 'all' ? 'todo el historial' : `últimos ${period.label}` },
    totals,
    axis,
    sparkLeads: leadsPer,
    sparkWon: wonPer,
    sparkValue: valuePer,
    evolution,
    byFormOverTime,
    byDepartmentOverTime,
    cumulativeValue,
    activity,
    outcome,
    openByStage,
    funnel,
    stageDays,
    lostReasons,
    lostAt,
    byForm,
    byDepartment,
    departmentConversion,
    valueByDepartment,
    openValueByStage,
    sources,
    interests,
    campaigns,
    buildings,
    partners,
    workload,
    gauges,
    team: team_,
    responseBuckets,
    speedConversion,
    heatmap: { values: heat, max: Math.max(0, ...heat.flat()) },
    aging,
  };
}

/* ------------------------------------------------------------------ cross table */

export type CrossRowsBy = 'department' | 'form' | 'owner' | 'campaign' | 'source';

export const CROSS_ROWS: { key: CrossRowsBy; label: string }[] = [
  { key: 'department', label: 'Departamento' },
  { key: 'form', label: 'Formulario' },
  { key: 'owner', label: 'Responsable' },
  { key: 'campaign', label: 'Campaña' },
  { key: 'source', label: 'Fuente' },
];

export interface CrossTable {
  rows: { label: string; cells: number[]; total: number; wonRate: number | null }[];
  columns: { key: Stage; label: string }[];
  totals: number[];
  wonRate: number | null;
  max: number;
}

/** Leads of the period: one row per department / form / … and one column per stage. */
export function crossTable(data: MetricsData, f: MetricFilters, team: TeamMember[], by: CrossRowsBy, nowMs = Date.now()): CrossTable {
  const period = PERIODS.find((p) => p.key === f.period) ?? PERIODS[1];
  const start = period.days ? nowMs - period.days * DAY : -Infinity;
  const leads = data.leads.filter(
    (l) =>
      t(l.created_at) >= start &&
      (!f.form || l.form === f.form) &&
      (!f.department || (l.department ?? '-') === f.department) &&
      (!f.owner || (f.owner === 'none' ? !l.owner_id : l.owner_id === f.owner)),
  );
  const names = new Map(team.map((m) => [m.id, m.name]));
  const campaigns = new Map(data.campaigns.map((c) => [c.id, c.name]));
  const rowOf: Record<CrossRowsBy, (l: MLead) => string> = {
    department: (l) => departmentLabel(l.department),
    form: (l) => FORM_SHORT[l.form],
    owner: (l) => (l.owner_id ? names.get(l.owner_id) ?? 'Antiguo miembro' : 'Sin asignar'),
    campaign: (l) => (l.campaign_id ? campaigns.get(l.campaign_id) ?? 'Campaña borrada' : 'Sin campaña'),
    source: sourceOf,
  };
  const keyOf = rowOf[by];
  const columns = STAGES.map((s) => ({ key: s.value, label: s.label }));
  const groups = new Map<string, MLead[]>();
  leads.forEach((l) => {
    const k = keyOf(l);
    groups.set(k, [...(groups.get(k) ?? []), l]);
  });
  const rows = [...groups.entries()]
    .map(([label, ls]) => {
      const cells = columns.map((c) => ls.filter((l) => l.stage === c.key).length);
      const won = cells[columns.findIndex((c) => c.key === 'won')];
      return { label, cells, total: ls.length, wonRate: ratio(won, ls.length) };
    })
    .sort((a, b) => b.total - a.total);
  const totals = columns.map((_, i) => rows.reduce((n, r) => n + r.cells[i], 0));
  const wonTotal = totals[columns.findIndex((c) => c.key === 'won')];
  return { rows, columns, totals, wonRate: ratio(wonTotal, leads.length), max: Math.max(0, ...rows.flatMap((r) => r.cells)) };
}

/* ------------------------------------------------------------------ formatting */

const int = new Intl.NumberFormat('es-ES');
const eur0 = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const eurCompact = new Intl.NumberFormat('es-ES', {
  style: 'currency',
  currency: 'EUR',
  notation: 'compact',
  maximumFractionDigits: 1,
});

export const fmt = {
  int: (n: number | null) => (n === null ? '—' : int.format(Math.round(n))),
  eur: (n: number | null) => (n === null ? '—' : eur0.format(n)),
  eurShort: (n: number | null) => (n === null ? '—' : Math.abs(n) >= 10_000 ? eurCompact.format(n) : eur0.format(n)),
  pct: (n: number | null) => (n === null ? '—' : `${Math.round(n * 100)} %`),
  hours: (h: number | null) => {
    if (h === null) return '—';
    if (h < 1) return `${Math.max(1, Math.round(h * 60))} min`;
    if (h < 48) return `${h.toFixed(1).replace('.', ',')} h`;
    return `${(h / 24).toFixed(1).replace('.', ',')} días`;
  },
  days: (d: number | null) => (d === null ? '—' : `${d < 10 ? d.toFixed(1).replace('.', ',') : Math.round(d)} días`),
};
