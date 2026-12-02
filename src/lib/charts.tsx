/* Small chart pieces for the "Métricas" page. Plain SVG + HTML, no chart library.
   Rules they follow (so every chart reads the same way):
   - thin marks: bars at most 24px wide with a rounded top, 2px lines, 2px gaps between touching pieces;
   - a legend whenever there are 2+ colours, and the numbers are always written somewhere (labels or legend);
   - hover (or arrow keys) shows the exact values; "Ver como tablas" swaps every chart for its table. */
import { createContext, useContext, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { GOLD, GOLD_TRACK, HEAT, NEUTRAL, ORDINAL, fmt, type Series, type Slice } from './metrics';

/** On = every chart shows its table instead. */
export const ShowTables = createContext(false);

export interface TableData {
  head: string[];
  rows: (string | number)[][];
}

/** Width of an element, kept up to date (charts are drawn at their real size, so text stays sharp). */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(Math.floor(el.getBoundingClientRect().width));
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Arrow keys move the highlighted item, so charts work without a mouse too. */
function arrowKeys(count: number, current: number | null, set: (i: number | null) => void) {
  return (e: KeyboardEvent) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      set(current === null ? 0 : Math.min(count - 1, current + 1));
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      set(current === null ? count - 1 : Math.max(0, current - 1));
    } else if (e.key === 'Escape') set(null);
  };
}

/* ------------------------------------------------------------------ frame */

export function DataTable({ head, rows }: TableData) {
  return (
    <div className="table-wrap">
      <table className="leads compact">
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j}>{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface CardProps {
  title: string;
  note?: ReactNode;
  /** 'full' = whole row, 'half' = two columns on wide screens. */
  size?: 'full' | 'half';
  table: TableData;
  /** Text shown instead of the chart when there's nothing to draw. */
  empty?: string | false;
  children: ReactNode;
}

export function ChartCard({ title, note, size, table, empty, children }: CardProps) {
  const tables = useContext(ShowTables);
  return (
    <div className={`card viz-card ${size ?? ''}`}>
      <div className="viz-head">
        <h3>{title}</h3>
        {note && <p className="muted small">{note}</p>}
      </div>
      {empty ? <p className="viz-empty muted small">{empty}</p> : tables ? <DataTable {...table} /> : children}
    </div>
  );
}

export function Legend({ items }: { items: { label: string; color: string; kind?: 'bar' | 'line' }[] }) {
  return (
    <ul className="viz-legend">
      {items.map((i) => (
        <li key={i.label}>
          <span className={`viz-key ${i.kind === 'line' ? 'line' : ''}`} style={{ background: i.color }} />
          {i.label}
        </li>
      ))}
    </ul>
  );
}

/* ------------------------------------------------------------------ helpers */

/** 0, a round step, …: 4 or 5 lines that are easy to read. */
function niceTicks(max: number, integers = true): number[] {
  const raw = max / 4;
  const power = 10 ** Math.floor(Math.log10(raw || 1));
  const step0 = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? raw;
  const step = integers ? Math.max(1, Math.ceil(step0)) : step0;
  const out: number[] = [0];
  while (out[out.length - 1] < max - 1e-9) out.push(out.length * step);
  return out;
}

/** A column with a rounded top and a square bottom. */
function columnPath(x: number, y: number, w: number, h: number, r = 4): string {
  const rr = Math.min(r, h, w / 2);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

/* ------------------------------------------------------------------ columns (+ lines) */

interface ColumnsProps {
  labels: string[];
  /** Longer names for the hover box (e.g. "Semana del 3 nov"). */
  titles?: string[];
  series: Series[];
  /** Bars on top of each other (true) or side by side (false). */
  stacked?: boolean;
  height?: number;
  format?: (n: number) => string;
  /** Light wash under the lines. */
  area?: boolean;
  /** Few named categories (not dates): every label is shown, on two lines if needed. */
  categories?: boolean;
  label: string;
}

/** Splits a label into at most 2 lines that fit in a column. */
function wrap(text: string, maxChars: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    if (line && `${line} ${word}`.length > maxChars) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines.length > 2 ? [lines[0], lines.slice(1).join(' ')] : lines;
}

export function Columns({ labels, titles, series, stacked = true, height = 220, format = fmt.int, area, categories, label }: ColumnsProps) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const bars = series.filter((s) => s.kind === 'bar');
  const lines = series.filter((s) => s.kind === 'line');
  const n = labels.length;

  const peaks = labels.map((_, i) =>
    stacked ? bars.reduce((sum, b) => sum + b.values[i], 0) : Math.max(0, ...bars.map((b) => b.values[i])),
  );
  const max = Math.max(1, ...peaks, ...lines.flatMap((l) => l.values));
  const ticks = niceTicks(max, format === fmt.int);
  const top = ticks[ticks.length - 1];
  const tickText = ticks.map((v) => format(v));
  const M = { l: Math.max(...tickText.map((s) => s.length)) * 7 + 10, r: 10, t: 10, b: categories ? 40 : 26 };
  const plotW = Math.max(10, width - M.l - M.r);
  const plotH = height - M.t - M.b;
  const band = plotW / Math.max(1, n);
  const y = (v: number) => M.t + plotH - (v / top) * plotH;
  const cx = (i: number) => M.l + band * i + band / 2;

  const barW = stacked
    ? Math.max(2, Math.min(24, band * 0.72))
    : Math.max(2, Math.min(24, (band * 0.8 - (bars.length - 1) * 2) / Math.max(1, bars.length)));

  const everyLabel = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(plotW / 58))));
  const showLegend = series.length > 1;

  return (
    <div className="viz-plot" ref={ref}>
      {showLegend && <Legend items={series.map((s) => ({ label: s.label, color: s.color, kind: s.kind }))} />}
      {width > 0 && (
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={label}
          tabIndex={0}
          onKeyDown={arrowKeys(n, hover, setHover)}
          onBlur={() => setHover(null)}
          onMouseLeave={() => setHover(null)}
        >
          {ticks.map((v, i) => (
            <g key={v}>
              <line x1={M.l} x2={width - M.r} y1={y(v)} y2={y(v)} className={i === 0 ? 'viz-base' : 'viz-grid-line'} />
              <text x={M.l - 8} y={y(v)} dy="0.32em" textAnchor="end" className="viz-tick">
                {tickText[i]}
              </text>
            </g>
          ))}
          {hover !== null && <rect x={M.l + band * hover} y={M.t} width={band} height={plotH} className="viz-band" />}

          {labels.map((_, i) => {
            if (stacked) {
              let base = 0;
              const visible = bars.filter((b) => b.values[i] > 0);
              return (
                <g key={i}>
                  {visible.map((b, j) => {
                    const v = b.values[i];
                    const y0 = y(base);
                    const y1 = y(base + v);
                    base += v;
                    const gap = j > 0 ? 2 : 0;
                    const h = Math.max(0, y0 - y1 - gap);
                    if (h <= 0) return null;
                    const x = cx(i) - barW / 2;
                    return j === visible.length - 1 ? (
                      <path key={b.key} d={columnPath(x, y1, barW, h)} fill={b.color} />
                    ) : (
                      <rect key={b.key} x={x} y={y1} width={barW} height={h} fill={b.color} />
                    );
                  })}
                </g>
              );
            }
            const groupW = bars.length * barW + (bars.length - 1) * 2;
            return (
              <g key={i}>
                {bars.map((b, j) => {
                  const v = b.values[i];
                  if (v <= 0) return null;
                  const h = y(0) - y(v);
                  return <path key={b.key} d={columnPath(cx(i) - groupW / 2 + j * (barW + 2), y(v), barW, h)} fill={b.color} />;
                })}
              </g>
            );
          })}

          {lines.map((l) => {
            const pts = l.values.map((v, i) => [cx(i), y(v)] as const);
            const d = pts.map(([px, py], i) => `${i ? 'L' : 'M'}${px},${py}`).join('');
            const last = pts[pts.length - 1];
            return (
              <g key={l.key}>
                {area && pts.length > 1 && (
                  <path d={`${d}L${last[0]},${y(0)}L${pts[0][0]},${y(0)}Z`} fill={l.color} opacity={0.1} />
                )}
                <path d={d} fill="none" stroke={l.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                {last && hover === null && <circle cx={last[0]} cy={last[1]} r={4} fill={l.color} className="viz-dot" />}
                {hover !== null && pts[hover] && (
                  <circle cx={pts[hover][0]} cy={pts[hover][1]} r={4} fill={l.color} className="viz-dot" />
                )}
              </g>
            );
          })}

          {labels.map((text, i) =>
            categories ? (
              <text key={i} x={cx(i)} y={M.t + plotH + 16} textAnchor="middle" className="viz-tick">
                {wrap(text, Math.max(4, Math.floor(band / 6.3))).map((line, j) => (
                  <tspan key={j} x={cx(i)} dy={j ? 13 : 0}>
                    {line}
                  </tspan>
                ))}
              </text>
            ) : (n - 1 - i) % everyLabel === 0 ? (
              <text key={i} x={cx(i)} y={height - 8} textAnchor="middle" className="viz-tick">
                {text}
              </text>
            ) : null,
          )}

          {labels.map((_, i) => (
            <rect
              key={i}
              x={M.l + band * i}
              y={M.t}
              width={band}
              height={plotH + M.b}
              fill="transparent"
              onMouseEnter={() => setHover(i)}
            />
          ))}
        </svg>
      )}
      {hover !== null && width > 0 && (
        <div
          className={`viz-tip ${cx(hover) > width * 0.6 ? 'left' : ''}`}
          style={{ left: cx(hover) + (cx(hover) > width * 0.6 ? -14 : 14), top: (showLegend ? 34 : 0) + M.t }}
        >
          <span className="viz-tip-title">{titles?.[hover] ?? labels[hover]}</span>
          {[...bars].reverse().concat(lines).map((s) => (
            <span key={s.key} className="viz-tip-row">
              <span className="viz-key line" style={{ background: s.color }} />
              <strong>{format(s.values[hover])}</strong> {s.label}
            </span>
          ))}
          {stacked && bars.length > 1 && (
            <span className="viz-tip-row muted">
              Total <strong>{format(peaks[hover])}</strong>
            </span>
          )}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ donut */

function arcPath(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number): string {
  const p = (r: number, a: number) => `${cx + r * Math.sin(a)},${cy - r * Math.cos(a)}`;
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return `M${p(r1, a0)}A${r1},${r1} 0 ${large} 1 ${p(r1, a1)}L${p(r0, a1)}A${r0},${r0} 0 ${large} 0 ${p(r0, a0)}Z`;
}

interface DonutProps {
  slices: Slice[];
  /** Small text under the total in the middle. */
  caption: string;
  format?: (n: number) => string;
  label: string;
}

export function Donut({ slices, caption, format = fmt.int, label }: DonutProps) {
  const [hover, setHover] = useState<number | null>(null);
  const shown = slices.filter((s) => s.value > 0);
  const total = shown.reduce((n, s) => n + s.value, 0);
  const size = 172;
  const c = size / 2;
  const r1 = c - 4;
  const r0 = r1 * 0.64;
  const gap = shown.length > 1 ? 2 / r1 : 0;
  let angle = 0;
  const active = hover === null ? null : shown[hover];

  return (
    <div className="donut">
      <svg
        width={size}
        height={size}
        role="img"
        aria-label={`${label}: ${shown.map((s) => `${s.label} ${format(s.value)}`).join(', ')}`}
        tabIndex={0}
        onKeyDown={arrowKeys(shown.length, hover, setHover)}
        onBlur={() => setHover(null)}
        onMouseLeave={() => setHover(null)}
      >
        {shown.map((s, i) => {
          const sweep = (s.value / total) * Math.PI * 2;
          const a0 = angle + gap / 2;
          const a1 = angle + Math.min(sweep, Math.PI * 2 - 0.0001) - gap / 2;
          angle += sweep;
          const grow = hover === i ? 3 : 0;
          return (
            <path
              key={s.key}
              d={arcPath(c, c, r0, r1 - 3 + grow, a0, Math.max(a0, a1))}
              fill={s.color}
              opacity={hover === null || hover === i ? 1 : 0.35}
              onMouseEnter={() => setHover(i)}
            />
          );
        })}
        <text x={c} y={c - 4} textAnchor="middle" className="donut-value">
          {active ? format(active.value) : format(total)}
        </text>
        <text x={c} y={c + 16} textAnchor="middle" className="donut-caption">
          {active ? fmt.pct(active.value / total) : caption}
        </text>
      </svg>
      <ul className="donut-legend">
        {shown.map((s, i) => (
          <li
            key={s.key}
            className={hover === i ? 'on' : hover !== null ? 'off' : ''}
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
          >
            <span className="viz-key" style={{ background: s.color }} />
            <span className="clip" title={s.label}>
              {s.label}
            </span>
            <strong>{format(s.value)}</strong>
            <span className="muted">{fmt.pct(s.value / total)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ------------------------------------------------------------------ ring gauge */

export function Gauge({ value, label, detail }: { value: number | null; label: string; detail: string }) {
  const size = 128;
  const c = size / 2;
  const r = c - 10;
  const a0 = -Math.PI * 0.75;
  const a1 = Math.PI * 0.75;
  const p = (a: number) => `${c + r * Math.sin(a)},${c - r * Math.cos(a)}`;
  const arc = (from: number, to: number) => `M${p(from)}A${r},${r} 0 ${to - from > Math.PI ? 1 : 0} 1 ${p(to)}`;
  const v = Math.max(0, Math.min(1, value ?? 0));
  return (
    <div className="gauge">
      <svg width={size} height={size - 14} role="img" aria-label={`${label}: ${fmt.pct(value)}`}>
        <path d={arc(a0, a1)} fill="none" stroke={GOLD_TRACK} strokeWidth={12} strokeLinecap="round" />
        {value !== null && v > 0 && (
          <path d={arc(a0, a0 + (a1 - a0) * v)} fill="none" stroke={GOLD} strokeWidth={12} strokeLinecap="round" />
        )}
        <text x={c} y={c + 6} textAnchor="middle" className="gauge-value">
          {fmt.pct(value)}
        </text>
      </svg>
      <span className="gauge-label">{label}</span>
      <span className="muted small">{detail}</span>
    </div>
  );
}

/* ------------------------------------------------------------------ horizontal bars */

export interface BarRow {
  key?: string;
  label: string;
  value: number;
  /** What's written at the end of the bar (defaults to the formatted value). */
  text?: string;
  color?: string;
}

export function HBars({ rows, format = fmt.int, max }: { rows: BarRow[]; format?: (n: number) => string; max?: number }) {
  const top = max ?? Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="hbars">
      {rows.map((r) => (
        <li key={r.key ?? r.label}>
          <span className="hbar-label clip" title={r.label}>
            {r.label}
          </span>
          <span className="hbar-track">
            {r.value > 0 && (
              <span className="hbar-fill" style={{ width: `${(r.value / top) * 100}%`, background: r.color ?? GOLD }} />
            )}
          </span>
          <span className="hbar-value">{r.text ?? format(r.value)}</span>
        </li>
      ))}
    </ul>
  );
}

/* ------------------------------------------------------------------ campaign bars: scans → leads → won */

export const BULLET = { scans: HEAT[1], leads: GOLD, won: ORDINAL[5] };

export function Bullets({
  rows,
  withScans,
}: {
  rows: { id: string; name: string; scans: number; leads: number; won: number }[];
  withScans: boolean;
}) {
  const top = Math.max(1, ...rows.map((r) => Math.max(withScans ? r.scans : 0, r.leads)));
  return (
    <>
      <Legend
        items={[
          ...(withScans ? [{ label: 'Escaneos / visitas', color: BULLET.scans }] : []),
          { label: 'Leads', color: BULLET.leads },
          { label: 'Ganados', color: BULLET.won },
        ]}
      />
      <ul className="bullets">
        {rows.map((r) => (
          <li key={r.id}>
            <div className="bullet-head">
              <span className="clip" title={r.name}>
                {r.name}
              </span>
              <span className="muted small nowrap">
                {withScans && (
                  <>
                    {fmt.int(r.scans)} esc. · {r.scans ? fmt.pct(r.leads / r.scans) : '—'} ·{' '}
                  </>
                )}
                <strong>{fmt.int(r.leads)}</strong> {r.leads === 1 ? 'lead' : 'leads'} · {fmt.int(r.won)} {r.won === 1 ? 'ganado' : 'ganados'}
              </span>
            </div>
            <div className="bullet-track">
              {withScans && r.scans > 0 && <span style={{ width: `${(r.scans / top) * 100}%`, background: BULLET.scans }} />}
              {r.leads > 0 && <span style={{ width: `${(r.leads / top) * 100}%`, background: BULLET.leads }} />}
              {r.won > 0 && <span style={{ width: `${(r.won / top) * 100}%`, background: BULLET.won }} />}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

/* ------------------------------------------------------------------ funnel */

export function Funnel({ steps }: { steps: { label: string; value: number }[] }) {
  const top = Math.max(1, steps[0]?.value ?? 0);
  return (
    <ol className="funnel">
      {steps.map((s, i) => {
        const prev = i > 0 ? steps[i - 1].value : null;
        return (
          <li key={s.label}>
            <span className="funnel-label">{s.label}</span>
            <span className="funnel-track">
              <span
                className="funnel-fill"
                style={{ width: `${Math.max(s.value ? 1.5 : 0, (s.value / top) * 100)}%`, background: ORDINAL[i % ORDINAL.length] }}
              />
            </span>
            <span className="funnel-value">
              <strong>{fmt.int(s.value)}</strong>
              <span className="muted small">{i === 0 ? '100 %' : fmt.pct(s.value / top)}</span>
            </span>
            {prev !== null && (
              <span className="funnel-step muted small">{prev ? `${fmt.pct(s.value / prev)} del paso anterior` : '—'}</span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/* ------------------------------------------------------------------ heatmap */

/** Colour for a count: grey-beige when empty, then 5 steps of gold. */
export function heatColor(value: number, max: number): string {
  if (value <= 0 || max <= 0) return 'var(--surface-2)';
  return HEAT[Math.min(HEAT.length - 1, Math.max(1, Math.ceil((value / max) * (HEAT.length - 1))))];
}

/** Light text on the two darkest steps, dark text on the rest. */
export function heatInk(value: number, max: number): string {
  if (value <= 0 || max <= 0) return 'var(--muted)';
  const step = Math.ceil((value / max) * (HEAT.length - 1));
  return step >= HEAT.length - 2 ? '#fffdf8' : 'var(--text)';
}

export function Heatmap({
  rows,
  cols,
  values,
  max,
  unit,
}: {
  rows: string[];
  cols: string[];
  values: number[][];
  max: number;
  unit: [string, string];
}) {
  const [hover, setHover] = useState<[number, number] | null>(null);
  return (
    <div className="heat" onMouseLeave={() => setHover(null)}>
      <div className="heat-grid" style={{ gridTemplateColumns: `44px repeat(${cols.length}, minmax(0, 1fr))` }}>
        <span />
        {cols.map((c) => (
          <span key={c} className="heat-col">
            {c}
          </span>
        ))}
        {rows.map((r, i) => (
          <div key={r} className="heat-row">
            <span className="heat-row-label">{r}</span>
            {cols.map((c, j) => (
              <span
                key={c}
                className={`heat-cell ${hover && hover[0] === i && hover[1] === j ? 'on' : ''}`}
                style={{ background: heatColor(values[i][j], max) }}
                onMouseEnter={() => setHover([i, j])}
                title={`${r} · ${c}: ${values[i][j]} ${values[i][j] === 1 ? unit[0] : unit[1]}`}
              />
            ))}
          </div>
        ))}
      </div>
      <div className="heat-foot">
        <span className="muted small">
          {hover
            ? `${rows[hover[0]]} · ${cols[hover[1]]}: ${values[hover[0]][hover[1]]} ${values[hover[0]][hover[1]] === 1 ? unit[0] : unit[1]}`
            : 'Pasa el ratón por una casilla para ver el número.'}
        </span>
        <span className="heat-scale muted small">
          0
          <span style={{ background: 'var(--surface-2)' }} />
          {HEAT.slice(1).map((h) => (
            <span key={h} style={{ background: h }} />
          ))}
          {max}
        </span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ number tiles */

export interface Delta {
  text: string;
  dir: 'up' | 'down' | 'flat';
  /** true = good news, false = bad news, null = neither. */
  good: boolean | null;
}

function Spark({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const w = 64;
  const h = 22;
  const max = Math.max(1, ...values);
  const pts = values.map((v, i) => [(i / (values.length - 1)) * (w - 6) + 3, h - 3 - (v / max) * (h - 6)] as const);
  const last = pts[pts.length - 1];
  return (
    <svg width={w} height={h} className="spark" aria-hidden="true">
      <polyline points={pts.map((p) => p.join(',')).join(' ')} fill="none" stroke={NEUTRAL} strokeWidth={1.5} strokeLinejoin="round" />
      <circle cx={last[0]} cy={last[1]} r={3} fill={GOLD} />
    </svg>
  );
}

export function Stat({
  label,
  value,
  delta,
  sub,
  spark,
  alert,
}: {
  label: string;
  value: string;
  delta?: Delta;
  sub?: string;
  spark?: number[];
  /** Shown with a "!" so it never depends on colour alone. */
  alert?: boolean;
}) {
  return (
    <div className={`stat ${alert ? 'alert' : ''}`}>
      <div className="stat-top">
        <span className="stat-label">
          {alert && (
            <span className="stat-alert" aria-label="Atención">
              !
            </span>
          )}
          {label}
        </span>
        {spark && <Spark values={spark} />}
      </div>
      <span className="stat-value">{value}</span>
      {delta && (
        <span className={`stat-delta ${delta.good === null ? '' : delta.good ? 'good' : 'bad'}`}>
          {delta.dir === 'up' ? '▲' : delta.dir === 'down' ? '▼' : '='} {delta.text}
          <span className="muted"> vs periodo anterior</span>
        </span>
      )}
      {sub && <span className="stat-sub muted small">{sub}</span>}
    </div>
  );
}
