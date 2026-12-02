/* "Métricas": a big dashboard with every number we can get out of the CRM.
   Loads the raw rows once (already limited by the access rules: owners see everything, specialists their
   departments and their leads) and counts everything in the browser, so changing a filter is instant.
   Nothing here writes to the database. */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';
import { CAMPAIGN_TABS, FORM_SHORT, departmentLabel, errorMessage } from '../lib/labels';
import type { FormKind, TeamMember } from '../lib/types';
import {
  CROSS_ROWS,
  FUNNEL_STEPS,
  GOLD,
  NEUTRAL,
  PERIODS,
  computeMetrics,
  crossTable,
  emptyMetricFilters,
  fmt,
  type CrossRowsBy,
  type Kpi,
  type MetricFilters,
  type MetricsData,
  type Series,
  type Slice,
} from '../lib/metrics';
import {
  Bullets,
  ChartCard,
  Columns,
  Donut,
  Funnel,
  Gauge,
  HBars,
  Heatmap,
  ShowTables,
  Stat,
  heatColor,
  heatInk,
  type Delta,
  type TableData,
} from '../lib/charts';

interface Props {
  me: TeamMember;
  team: TeamMember[];
}

/* ------------------------------------------------------------------ loading */

const PAGE = 1000;
/** Safety limit: 20 pages of 1000 rows per table. */
const MAX_PAGES = 20;

type Page = PromiseLike<{ data: unknown; error: { message: string } | null }>;

/** Supabase sends at most 1000 rows per request: ask page by page until everything is here. */
async function allRows<T>(query: (from: number, to: number) => Page): Promise<T[]> {
  const out: T[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const { data, error } = await query(page * PAGE, page * PAGE + PAGE - 1);
    if (error) throw error;
    const rows = Array.isArray(data) ? (data as T[]) : [];
    out.push(...rows);
    if (rows.length < PAGE) break;
  }
  return out;
}

async function loadData(isOwner: boolean): Promise<MetricsData> {
  const [leads, events, notes, touches, scans, campaigns, buildings] = await Promise.all([
    allRows<MetricsData['leads'][number]>((a, b) =>
      supabase
        .from('leads')
        .select(
          'id, created_at, updated_at, stage, form, department, owner_id, campaign_id, building_id, interests, utm, meeting_at, lost_reason, deal_value_eur',
        )
        .order('id')
        .range(a, b),
    ),
    allRows<MetricsData['events'][number]>((a, b) =>
      supabase
        .from('lead_events')
        .select('lead_id, actor_id, kind, from_value, to_value, created_at')
        .eq('kind', 'stage')
        .order('id')
        .range(a, b),
    ),
    allRows<MetricsData['notes'][number]>((a, b) =>
      supabase.from('lead_notes').select('lead_id, author_id, created_at').order('id').range(a, b),
    ),
    allRows<MetricsData['touches'][number]>((a, b) =>
      supabase.from('lead_response_times').select('lead_id, first_touch_at').order('lead_id').range(a, b),
    ),
    /* Only owners can read scans. */
    isOwner
      ? allRows<MetricsData['scans'][number]>((a, b) =>
          supabase.from('scans').select('campaign_id, scanned_at').order('id').range(a, b),
        )
      : Promise.resolve([]),
    allRows<MetricsData['campaigns'][number]>((a, b) =>
      supabase.from('campaigns').select('id, name, form, active, building_id').order('id').range(a, b),
    ),
    allRows<MetricsData['buildings'][number]>((a, b) =>
      supabase.from('buildings').select('id, name, partner:partners(name)').order('id').range(a, b),
    ),
  ]);
  return { leads, events, notes, touches, scans, campaigns, buildings };
}

/* ------------------------------------------------------------------ "vs periodo anterior" */

type Kind = 'count' | 'rate' | 'money' | 'time';

function delta(k: Kpi, kind: Kind, upIsGood: boolean): Delta | undefined {
  if (k.prev === null || k.value === null) return undefined;
  const diff = k.value - k.prev;
  const dir: Delta['dir'] = Math.abs(diff) < 1e-9 ? 'flat' : diff > 0 ? 'up' : 'down';
  const good = dir === 'flat' ? null : (dir === 'up') === upIsGood;
  if (kind === 'rate') {
    const pts = Math.round(diff * 100);
    return { text: `${pts > 0 ? '+' : ''}${pts} pts`, dir: pts === 0 ? 'flat' : dir, good: pts === 0 ? null : good };
  }
  if (k.prev === 0) {
    if (dir === 'flat') return { text: 'igual', dir, good: null };
    return { text: `antes ${kind === 'money' ? fmt.eur(0) : '0'}`, dir, good };
  }
  const pct = Math.round((diff / Math.abs(k.prev)) * 100);
  return { text: `${pct > 0 ? '+' : ''}${pct} %`, dir: pct === 0 ? 'flat' : dir, good: pct === 0 ? null : good };
}

/* ------------------------------------------------------------------ table helpers */

function seriesTable(first: string, labels: string[], series: Series[], format = fmt.int): TableData {
  return {
    head: [first, ...series.map((s) => s.label)],
    rows: labels.map((l, i) => [l, ...series.map((s) => format(s.values[i]))]),
  };
}

function slicesTable(first: string, slices: Slice[], format = fmt.int): TableData {
  const total = slices.reduce((n, s) => n + s.value, 0);
  return {
    head: [first, 'Total', '%'],
    rows: slices.map((s) => [s.label, format(s.value), total ? fmt.pct(s.value / total) : '—']),
  };
}

const noData = (n: number, text = 'No hay leads en este periodo con estos filtros.') => (n === 0 ? text : false);

const WEEKDAYS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const HOUR_BLOCKS = Array.from({ length: 12 }, (_, i) => `${i * 2}h`);

/* ------------------------------------------------------------------ page */

export default function Metrics({ me, team }: Props) {
  const isOwner = me.role === 'owner';
  const [data, setData] = useState<MetricsData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [filters, setFilters] = useState<MetricFilters>(emptyMetricFilters);
  const [tables, setTables] = useState(false);
  const [crossBy, setCrossBy] = useState<CrossRowsBy>('department');
  const [overTime, setOverTime] = useState<'form' | 'department'>('form');
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);

  const load = useCallback(() => {
    let alive = true;
    setLoading(true);
    loadData(isOwner)
      .then((d) => {
        if (!alive) return;
        setData(d);
        setError(null);
        setLoadedAt(new Date());
      })
      .catch((err) => alive && setError(errorMessage(err)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [isOwner]);

  useEffect(() => load(), [load]);

  const m = useMemo(() => (data ? computeMetrics(data, filters, team) : null), [data, filters, team]);
  const cross = useMemo(() => (data ? crossTable(data, filters, team, crossBy) : null), [data, filters, team, crossBy]);

  /* Filter choices come from the leads this person can see. */
  const departments = useMemo(
    () =>
      [...new Set((data?.leads ?? []).map((l) => l.department ?? '-'))].sort((a, b) =>
        departmentLabel(a === '-' ? null : a).localeCompare(departmentLabel(b === '-' ? null : b), 'es'),
      ),
    [data],
  );

  const set = (patch: Partial<MetricFilters>) => setFilters({ ...filters, ...patch });
  const hasFilters = filters.form || filters.department || filters.owner;

  if (error && !data) {
    return (
      <section className="stack">
        <h1>Métricas</h1>
        <p className="error">{error}</p>
        <button className="btn small" onClick={load}>
          Reintentar
        </button>
      </section>
    );
  }
  if (!data || !m || !cross) return <p className="muted">Cargando métricas…</p>;

  const T = m.totals;
  const n = T.leads.value ?? 0;
  const ownerName = new Map(team.map((t) => [t.id, t.name]));
  const scansNote =
    isOwner && (filters.department || filters.owner)
      ? 'Los escaneos no se pueden separar por departamento ni por responsable: se cuentan todos los de las campañas.'
      : null;
  const timeSeries = overTime === 'form' ? m.byFormOverTime : m.byDepartmentOverTime;
  const outcomeTotal = m.outcome.reduce((s, o) => s + o.value, 0);
  const openTotal = m.openByStage.reduce((s, o) => s + o.value, 0);

  return (
    <ShowTables.Provider value={tables}>
      <section className={`stack metrics ${loading ? 'refreshing' : ''}`}>
        <div className="page-head">
          <div>
            <h1>Métricas</h1>
            <span className="muted">
              {isOwner ? 'Toda la empresa' : 'Tus departamentos y los leads asignados a ti'} · {m.range.label}
              {loadedAt && ` · datos de las ${loadedAt.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}`}
            </span>
          </div>
          <div className="row">
            <label className="check small">
              <input type="checkbox" checked={tables} onChange={(e) => setTables(e.target.checked)} />
              Ver como tablas
            </label>
            <button className="btn small" onClick={load} disabled={loading}>
              {loading ? 'Actualizando…' : 'Actualizar'}
            </button>
          </div>
        </div>

        {/* One row of filters: everything below follows it. */}
        <div className="metric-filters">
          <div className="segmented" role="group" aria-label="Periodo">
            {PERIODS.map((p) => (
              <button
                key={p.key}
                className={filters.period === p.key ? 'on' : ''}
                aria-pressed={filters.period === p.key}
                onClick={() => set({ period: p.key })}
              >
                {p.label}
              </button>
            ))}
          </div>
          <select value={filters.form} onChange={(e) => set({ form: e.target.value as FormKind | '' })} aria-label="Formulario">
            <option value="">Todos los formularios</option>
            {CAMPAIGN_TABS.map((f) => (
              <option key={f} value={f}>
                {FORM_SHORT[f]}
              </option>
            ))}
          </select>
          <select value={filters.department} onChange={(e) => set({ department: e.target.value })} aria-label="Departamento">
            <option value="">Todos los departamentos</option>
            {departments.map((d) => (
              <option key={d} value={d}>
                {departmentLabel(d === '-' ? null : d)}
              </option>
            ))}
          </select>
          {isOwner && (
            <select value={filters.owner} onChange={(e) => set({ owner: e.target.value })} aria-label="Responsable">
              <option value="">Todo el equipo</option>
              <option value="none">Sin asignar</option>
              {team.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                  {t.active ? '' : ' (inactivo)'}
                </option>
              ))}
            </select>
          )}
          {hasFilters && (
            <button className="link-btn small" onClick={() => setFilters({ ...emptyMetricFilters, period: filters.period })}>
              Quitar filtros
            </button>
          )}
        </div>
        {error && <p className="error small">{error}</p>}

        {/* ------------------------------------------------ headline numbers */}
        <div className="stats">
          <Stat
            label="Leads recibidos"
            value={fmt.int(T.leads.value)}
            delta={delta(T.leads, 'count', true)}
            spark={m.sparkLeads}
          />
          <Stat
            label="Ganados"
            value={fmt.int(T.won.value)}
            delta={delta(T.won, 'count', true)}
            spark={m.sparkWon}
            sub="Por fecha en que se ganaron"
          />
          <Stat
            label="Conversión"
            value={fmt.pct(T.conversion.value)}
            delta={delta(T.conversion, 'rate', true)}
            sub="Leads del periodo que ya son ganados"
          />
          <Stat
            label="Valor ganado"
            value={fmt.eurShort(T.wonValue.value)}
            delta={delta(T.wonValue, 'money', true)}
            spark={m.sparkValue}
          />
          <Stat label="Ticket medio" value={fmt.eur(T.avgTicket.value)} delta={delta(T.avgTicket, 'money', true)} sub="Ventas con valor" />
          <Stat label="Pipeline abierto" value={fmt.eurShort(T.openValue)} sub={`Ahora · ${fmt.int(T.openCount)} leads abiertos`} />
          <Stat
            label="Primera respuesta"
            value={fmt.hours(T.medianResponseHours.value)}
            delta={delta(T.medianResponseHours, 'time', false)}
            sub="Mediana, desde que llega el lead"
          />
          <Stat
            label="Ciclo de venta"
            value={fmt.days(T.medianCycleDays.value)}
            delta={delta(T.medianCycleDays, 'time', false)}
            sub="Mediana, de lead a ganado"
          />
          <Stat
            label="Tasa de pérdida"
            value={fmt.pct(T.lossRate.value)}
            delta={delta(T.lossRate, 'rate', false)}
            sub="Perdidos de cada (ganados + perdidos)"
          />
          {isOwner && (
            <Stat
              label="Escaneos QR / visitas"
              value={fmt.int(T.scans.value)}
              delta={delta(T.scans, 'count', true)}
              sub={T.scanToLead === null ? 'Sin escaneos en el periodo' : `${fmt.pct(T.scanToLead)} acaban en lead`}
            />
          )}
          <Stat
            label="Sin tocar más de 48 h"
            value={fmt.int(T.untouched48h)}
            alert={T.untouched48h > 0}
            sub="Ahora · nuevos sin ninguna acción"
          />
          <Stat label="Reuniones próximos 7 días" value={fmt.int(T.meetingsNext7)} sub="Ahora · con fecha agendada" />
          {isOwner && (
            <Stat
              label="Abiertos sin asignar"
              value={fmt.int(T.unassignedOpen)}
              alert={T.unassignedOpen > 0}
              sub="Ahora · nadie a cargo"
            />
          )}
        </div>

        {/* ------------------------------------------------ over time */}
        <h2 className="metric-section">Evolución</h2>
        <div className="viz-grid">
          <ChartCard
            size="full"
            title="Leads y ventas"
            note={
              m.range.hasPrev
                ? `Barras: leads recibidos. Líneas: ganados y los leads del periodo anterior, puestos encima para comparar.`
                : 'Barras: leads recibidos. Línea: ganados.'
            }
            table={seriesTable(m.axis.grain === 'month' ? 'Mes' : m.axis.grain === 'week' ? 'Semana del' : 'Día', m.axis.titles, m.evolution)}
          >
            <Columns label="Leads y ganados en el tiempo" labels={m.axis.labels} titles={m.axis.titles} series={m.evolution} height={250} />
          </ChartCard>

          <ChartCard
            size="half"
            title={overTime === 'form' ? 'Leads por formulario' : 'Leads por departamento'}
            note={
              <span className="row small-gap">
                Ver por
                <span className="segmented mini">
                  <button className={overTime === 'form' ? 'on' : ''} onClick={() => setOverTime('form')}>
                    Formulario
                  </button>
                  <button className={overTime === 'department' ? 'on' : ''} onClick={() => setOverTime('department')}>
                    Departamento
                  </button>
                </span>
              </span>
            }
            table={seriesTable('Fecha', m.axis.titles, timeSeries)}
            empty={noData(n)}
          >
            <Columns label="Leads por origen en el tiempo" labels={m.axis.labels} titles={m.axis.titles} series={timeSeries} />
          </ChartCard>

          <ChartCard
            title="Valor ganado acumulado"
            note="Suma de las ventas ganadas desde el inicio del periodo."
            table={seriesTable('Fecha', m.axis.titles, m.cumulativeValue, fmt.eur)}
            empty={noData(T.wonValue.value ?? 0, 'Todavía no hay ventas con valor en este periodo.')}
          >
            <Columns
              label="Valor ganado acumulado"
              labels={m.axis.labels}
              titles={m.axis.titles}
              series={m.cumulativeValue}
              format={fmt.eurShort}
              area
            />
          </ChartCard>

          <ChartCard
            size="half"
            title="Actividad del equipo"
            note="Cambios de etapa hechos por una persona y notas escritas."
            table={seriesTable('Fecha', m.axis.titles, m.activity)}
            empty={noData(m.activity.reduce((s, a) => s + a.values.reduce((x, y) => x + y, 0), 0), 'Sin actividad en este periodo.')}
          >
            <Columns label="Actividad del equipo" labels={m.axis.labels} titles={m.axis.titles} series={m.activity} stacked={false} />
          </ChartCard>

          <ChartCard
            title="Cuándo llegan los leads"
            note="Día de la semana y hora (Madrid)."
            table={{
              head: ['Día', ...HOUR_BLOCKS],
              rows: WEEKDAYS.map((d, i) => [d, ...m.heatmap.values[i]]),
            }}
            empty={noData(n)}
          >
            <Heatmap rows={WEEKDAYS} cols={HOUR_BLOCKS} values={m.heatmap.values} max={m.heatmap.max} unit={['lead', 'leads']} />
          </ChartCard>
        </div>

        {/* ------------------------------------------------ funnel and stages */}
        <h2 className="metric-section">Embudo y etapas</h2>
        <div className="viz-grid">
          <ChartCard
            size="half"
            title="Embudo de venta"
            note="Leads del periodo según la etapa más avanzada a la que han llegado (aunque luego se perdieran)."
            table={{
              head: ['Paso', 'Leads', '% del total'],
              rows: m.funnel.map((s) => [s.label, s.value, fmt.pct(m.funnel[0].value ? s.value / m.funnel[0].value : null)]),
            }}
            empty={noData(n)}
          >
            <Funnel steps={m.funnel} />
          </ChartCard>

          <ChartCard
            title="Cómo acaban los leads"
            note="Leads del periodo, según su etapa de hoy."
            table={slicesTable('Situación', m.outcome)}
            empty={noData(outcomeTotal)}
          >
            <Donut label="Cómo acaban los leads" slices={m.outcome} caption="leads" />
          </ChartCard>

          <ChartCard
            title="Abiertos ahora, por etapa"
            note="Todos los leads en curso, de cualquier fecha."
            table={slicesTable('Etapa', m.openByStage)}
            empty={noData(openTotal, 'No hay leads abiertos.')}
          >
            <Donut label="Abiertos por etapa" slices={m.openByStage} caption="abiertos" />
          </ChartCard>

          <ChartCard
            title="Pipeline abierto por etapa"
            note="Valor (€) de los leads en curso. Solo cuenta los que tienen valor puesto."
            table={{ head: ['Etapa', 'Valor'], rows: m.openValueByStage.map((r) => [r.label, fmt.eur(r.value)]) }}
            empty={noData(T.openValue, 'Ningún lead abierto tiene valor todavía.')}
          >
            <HBars rows={m.openValueByStage} format={fmt.eurShort} />
          </ChartCard>

          <ChartCard
            title="Días en cada etapa"
            note="Media de días que un lead pasa en cada etapa antes de moverse (movimientos del periodo)."
            table={{ head: ['Etapa', 'Días de media', 'Movimientos'], rows: m.stageDays.map((s) => [s.label, fmt.days(s.days), s.samples]) }}
            empty={noData(m.stageDays.reduce((s, d) => s + d.samples, 0), 'Todavía no hay movimientos de etapa en este periodo.')}
          >
            <HBars
              rows={m.stageDays.map((s) => ({
                key: s.key,
                label: s.label,
                value: s.days,
                text: s.samples ? `${fmt.days(s.days)} · ${s.samples}` : '—',
              }))}
            />
          </ChartCard>

          <ChartCard
            size="half"
            title="Motivos de pérdida"
            note="Perdidos y «Aún no está listo» del periodo, por el motivo escrito."
            table={{ head: ['Motivo', 'Leads'], rows: m.lostReasons.map((r) => [r.label, r.value]) }}
            empty={noData(m.lostReasons.length, 'No hay leads perdidos en este periodo.')}
          >
            <HBars
              rows={m.lostReasons.map((r) => ({ ...r, color: r.label === 'Sin motivo escrito' ? NEUTRAL : undefined }))}
            />
          </ChartCard>

          <ChartCard
            title="¿En qué etapa se pierden?"
            note="Leads perdidos del periodo, según la etapa en la que estaban."
            table={slicesTable('Etapa', m.lostAt)}
            empty={noData(m.lostAt.reduce((x, y) => x + y.value, 0), 'No hay leads perdidos en este periodo.')}
          >
            <Donut label="Etapa en la que se pierden los leads" slices={m.lostAt} caption="perdidos" />
          </ChartCard>
        </div>

        {/* ------------------------------------------------ where they come from */}
        <h2 className="metric-section">Origen</h2>
        <div className="viz-grid">
          <ChartCard title="Por formulario" table={slicesTable('Formulario', m.byForm)} empty={noData(n)}>
            <Donut label="Leads por formulario" slices={m.byForm} caption="leads" />
          </ChartCard>

          <ChartCard title="Por departamento" table={slicesTable('Departamento', m.byDepartment)} empty={noData(n)}>
            <Donut label="Leads por departamento" slices={m.byDepartment} caption="leads" />
          </ChartCard>

          <ChartCard
            title="Por fuente"
            note="Según el enlace (utm_source). Sin enlace: QR / campaña o web directa."
            table={slicesTable('Fuente', m.sources)}
            empty={noData(n)}
          >
            <Donut label="Leads por fuente" slices={m.sources} caption="leads" />
          </ChartCard>

          <ChartCard
            title="Conversión por departamento"
            note="Ganados de cada 100 leads del periodo."
            table={{
              head: ['Departamento', 'Leads', 'Ganados', 'Conversión'],
              rows: m.departmentConversion.map((d) => [d.label, d.leads, d.won, fmt.pct(d.rate)]),
            }}
            empty={noData(n)}
          >
            <HBars
              max={1}
              rows={m.departmentConversion.map((d) => ({
                key: d.key,
                label: d.label,
                value: d.rate ?? 0,
                text: `${fmt.pct(d.rate)} · ${d.won}/${d.leads}`,
              }))}
            />
          </ChartCard>

          <ChartCard
            title="Valor ganado por departamento"
            table={{ head: ['Departamento', 'Valor ganado'], rows: m.valueByDepartment.map((d) => [d.label, fmt.eur(d.value)]) }}
            empty={noData(m.valueByDepartment.length, 'Todavía no hay ventas con valor en este periodo.')}
          >
            <HBars rows={m.valueByDepartment.map((d) => ({ key: d.key, label: d.label, value: d.value }))} format={fmt.eurShort} />
          </ChartCard>

          <ChartCard
            title="Intereses (Giza)"
            note="Cuántos leads de Giza marcan cada interés. Pueden marcar varios."
            table={{ head: ['Interés', 'Leads', 'De'], rows: m.interests.map((i) => [i.label, i.value, i.of]) }}
            empty={noData(m.interests[0]?.of ?? 0, 'No hay leads de Giza en este periodo.')}
          >
            <HBars
              max={m.interests[0]?.of || 1}
              rows={m.interests.map((i) => ({ label: i.label, value: i.value, text: `${i.value} · ${fmt.pct(i.of ? i.value / i.of : null)}` }))}
            />
          </ChartCard>

          <ChartCard
            size="full"
            title="Campañas: de escaneo a venta"
            note={
              scansNote ??
              (isOwner
                ? 'Las 10 campañas con más leads. Barra clara: escaneos del QR o visitas del enlace; dorada: leads; oscura: ganados.'
                : 'Las 10 campañas con más leads tuyos. Dorada: leads; oscura: ganados.')
            }
            table={{
              head: isOwner ? ['Campaña', 'Escaneos', 'Leads', 'Conversión', 'Ganados'] : ['Campaña', 'Leads', 'Ganados'],
              rows: m.campaigns.map((c) =>
                isOwner ? [c.name, c.scans, c.leads, c.scans ? fmt.pct(c.leads / c.scans) : '—', c.won] : [c.name, c.leads, c.won],
              ),
            }}
            empty={noData(m.campaigns.length, 'Ninguna campaña tiene escaneos ni leads en este periodo.')}
          >
            <Bullets rows={m.campaigns} withScans={isOwner} />
          </ChartCard>

          <ChartCard
            size="half"
            title="Por edificio"
            note="Leads del periodo que llegan desde un edificio (los 8 primeros)."
            table={{ head: ['Edificio', 'Leads'], rows: m.buildings.map((b) => [b.label, b.value]) }}
            empty={noData(m.buildings.length, 'No hay leads de edificios en este periodo.')}
          >
            <HBars rows={m.buildings} />
          </ChartCard>

          <ChartCard
            title="Por socio"
            note="Leads de edificios, según el socio dueño del edificio."
            table={slicesTable('Socio', m.partners)}
            empty={noData(m.partners.length, 'No hay leads de edificios en este periodo.')}
          >
            <Donut label="Leads por socio" slices={m.partners} caption="leads" />
          </ChartCard>
        </div>

        {/* ------------------------------------------------ team */}
        <h2 className="metric-section">Equipo</h2>
        <div className="viz-grid">
          <ChartCard
            size="half"
            title="Calidad del seguimiento"
            note="Leads del periodo."
            table={{ head: ['Indicador', '%', 'Detalle'], rows: m.gauges.map((g) => [g.label, fmt.pct(g.value), g.detail]) }}
            empty={noData(n)}
          >
            <div className="gauges">
              {m.gauges.map((g) => (
                <Gauge key={g.label} {...g} />
              ))}
            </div>
          </ChartCard>

          <ChartCard
            title="Carga de trabajo ahora"
            note="Leads abiertos por persona."
            table={slicesTable('Persona', m.workload)}
            empty={noData(m.workload.length, 'No hay leads abiertos.')}
          >
            <Donut label="Leads abiertos por persona" slices={m.workload} caption="abiertos" />
          </ChartCard>

          <ChartCard
            size="full"
            title="Resultados por persona"
            note="Asignados y 1ª respuesta: leads que llegaron en el periodo. Ganados y valor: ventas cerradas en el periodo. Abiertos: ahora. Notas y cambios: hechos en el periodo."
            table={{
              head: ['Persona', 'Asignados', 'Abiertos', 'Ganados', 'Valor ganado', 'Primera respuesta', 'Notas', 'Cambios de etapa'],
              rows: m.team.map((r) => [
                r.name,
                r.assigned,
                r.open,
                r.won,
                fmt.eur(r.wonValue),
                fmt.hours(r.medianResponseHours),
                r.notes,
                r.stageChanges,
              ]),
            }}
            empty={noData(m.team.length, 'Nadie tiene leads ni actividad en este periodo.')}
          >
            <TeamTable rows={m.team} />
          </ChartCard>
        </div>

        {/* ------------------------------------------------ speed */}
        <h2 className="metric-section">Tiempos</h2>
        <div className="viz-grid">
          <ChartCard
            title="Tiempo hasta la primera respuesta"
            note="Leads del periodo. Respuesta = primer cambio o nota de alguien del equipo."
            table={{ head: ['Tiempo', 'Leads'], rows: m.responseBuckets.map((b) => [b.label, b.value]) }}
            empty={noData(n)}
          >
            <Columns
              categories
              label="Leads por tiempo de primera respuesta"
              labels={m.responseBuckets.map((b) => b.label)}
              series={[
                {
                  key: 'answered',
                  label: 'Respondidos',
                  color: GOLD,
                  values: m.responseBuckets.map((b) => (b.neutral ? 0 : b.value)),
                  kind: 'bar',
                },
                {
                  key: 'none',
                  label: 'Sin respuesta',
                  color: NEUTRAL,
                  values: m.responseBuckets.map((b) => (b.neutral ? b.value : 0)),
                  kind: 'bar',
                },
              ]}
            />
          </ChartCard>

          <ChartCard
            title="¿Responder rápido ayuda?"
            note="Conversión de los leads del periodo según lo rápido que se les respondió."
            table={{
              head: ['Respuesta', 'Leads', 'Ganados', 'Conversión'],
              rows: m.speedConversion.map((s) => [s.label, s.leads, s.won, fmt.pct(s.rate)]),
            }}
            empty={noData(n)}
          >
            <HBars
              max={Math.max(0.01, ...m.speedConversion.map((s) => s.rate ?? 0))}
              rows={m.speedConversion.map((s) => ({
                label: s.label,
                value: s.rate ?? 0,
                text: s.leads ? `${fmt.pct(s.rate)} · ${s.won}/${s.leads}` : '—',
                color: s.label === 'Sin respuesta' ? NEUTRAL : undefined,
              }))}
            />
          </ChartCard>

          <ChartCard
            title="Antigüedad de los abiertos"
            note="Leads en curso ahora, por días desde que llegaron y su etapa."
            table={seriesTable('Antigüedad', m.aging.categories, m.aging.series)}
            empty={noData(openTotal, 'No hay leads abiertos.')}
          >
            <Columns categories label="Antigüedad de los leads abiertos" labels={m.aging.categories} series={m.aging.series} />
          </ChartCard>
        </div>

        {/* ------------------------------------------------ cross table */}
        <h2 className="metric-section">Cruces</h2>
        <div className="viz-grid">
          <div className="card viz-card full">
            <div className="viz-head row space-between">
              <div>
                <h3>Etapas por {CROSS_ROWS.find((c) => c.key === crossBy)?.label.toLowerCase()}</h3>
                <p className="muted small">Leads del periodo. Más oscuro = más leads.</p>
              </div>
              <div className="segmented mini" role="group" aria-label="Filas">
                {CROSS_ROWS.filter((c) => isOwner || c.key !== 'owner').map((c) => (
                  <button key={c.key} className={crossBy === c.key ? 'on' : ''} onClick={() => setCrossBy(c.key)}>
                    {c.label}
                  </button>
                ))}
              </div>
            </div>
            {cross.rows.length === 0 ? (
              <p className="viz-empty muted small">No hay leads en este periodo con estos filtros.</p>
            ) : (
              <div className="table-wrap">
                <table className="leads compact cross">
                  <thead>
                    <tr>
                      <th>{CROSS_ROWS.find((c) => c.key === crossBy)?.label}</th>
                      {cross.columns.map((c) => (
                        <th key={c.key}>{c.label}</th>
                      ))}
                      <th>Total</th>
                      <th>% ganados</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cross.rows.map((r) => (
                      <tr key={r.label}>
                        <td>{r.label}</td>
                        {r.cells.map((v, i) => (
                          <td
                            key={i}
                            className="cross-cell"
                            style={tables ? undefined : { background: heatColor(v, cross.max), color: heatInk(v, cross.max) }}
                          >
                            {v || ''}
                          </td>
                        ))}
                        <td>
                          <strong>{r.total}</strong>
                        </td>
                        <td>{fmt.pct(r.wonRate)}</td>
                      </tr>
                    ))}
                    <tr className="cross-total">
                      <td>Total</td>
                      {cross.totals.map((v, i) => (
                        <td key={i}>{v || ''}</td>
                      ))}
                      <td>{cross.totals.reduce((a, b) => a + b, 0)}</td>
                      <td>{fmt.pct(cross.wonRate)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        <p className="muted small">
          Todo se cuenta con hora de Madrid. «Leads del periodo» = leads que llegaron dentro de las fechas elegidas.
          {filters.owner && filters.owner !== 'none' && ` Mostrando solo leads de ${ownerName.get(filters.owner) ?? 'esa persona'}.`}{' '}
          Los pasos del embudo: {FUNNEL_STEPS.join(' → ')}.
        </p>
      </section>
    </ShowTables.Provider>
  );
}

/* ------------------------------------------------------------------ team table with small bars */

function TeamTable({ rows }: { rows: ReturnType<typeof computeMetrics>['team'] }) {
  const maxAssigned = Math.max(1, ...rows.map((r) => r.assigned));
  const maxValue = Math.max(1, ...rows.map((r) => r.wonValue));
  return (
    <div className="table-wrap">
      <table className="leads compact team-metrics">
        <thead>
          <tr>
            <th>Persona</th>
            <th>Asignados</th>
            <th>Abiertos</th>
            <th>Ganados</th>
            <th>Valor ganado</th>
            <th>1ª respuesta</th>
            <th>Notas</th>
            <th>Cambios</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td>
                <span className="row small-gap nowrap">
                  <span className="viz-key" style={{ background: r.color }} />
                  {r.name}
                </span>
              </td>
              <td>
                <span className="cell-bar">
                  <span style={{ width: `${(r.assigned / maxAssigned) * 100}%` }} />
                </span>
                {r.assigned}
              </td>
              <td>{r.open}</td>
              <td>{r.won}</td>
              <td>
                <span className="cell-bar">
                  <span style={{ width: `${(r.wonValue / maxValue) * 100}%` }} />
                </span>
                {fmt.eurShort(r.wonValue)}
              </td>
              <td>{fmt.hours(r.medianResponseHours)}</td>
              <td>{r.notes}</td>
              <td>{r.stageChanges}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
