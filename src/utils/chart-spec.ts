/**
 * ```chart blocks: a small JSON spec for data charts drawn inline in replies.
 *
 *   { "type": "bar", "title": "Monthly sales",
 *     "data": [{ "month": "Jan", "sales": 120 }, …],
 *     "x": "month", "y": ["sales"], "unit": "$" }
 *
 * Checked strictly: anything wrong is reported, never drawn half-right.
 */

export const CHART_TYPES = ['bar', 'line', 'area', 'scatter', 'pie'] as const;
export type ChartType = (typeof CHART_TYPES)[number];

export interface ChartSpec {
  type: ChartType;
  title?: string;
  /** Rows of values, one per category (or point). */
  data: Array<Record<string, string | number | null>>;
  /** The key of the category (bar, line, area, pie) or of the numeric x (scatter). */
  x: string;
  /** The keys of the plotted values (pie: exactly one). */
  y: string[];
  xLabel?: string;
  yLabel?: string;
  /** Bars and areas on top of each other. */
  stacked?: boolean;
  /** Shown with values, e.g. "$" or "%". */
  unit?: string;
}

export const MAX_ROWS = 500;
export const MAX_SERIES = 8;

export type ParsedChart = { ok: true; spec: ChartSpec } | { ok: false; error: string };

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Read and check a chart block. `null`: not JSON (yet), e.g. still streaming. */
export function parseChart(source: string): ParsedChart | null {
  let raw: unknown;
  try {
    raw = JSON.parse(source);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'A chart is a JSON object.' };
  const r = raw as Record<string, unknown>;
  if (!CHART_TYPES.includes(r.type as ChartType)) return { ok: false, error: `"type" must be one of ${CHART_TYPES.join(', ')}.` };
  const type = r.type as ChartType;
  if (!Array.isArray(r.data) || r.data.length === 0) return { ok: false, error: '"data" must be a non-empty list of rows.' };
  if (r.data.length > MAX_ROWS) return { ok: false, error: `At most ${MAX_ROWS} rows.` };
  if (!r.data.every((row) => row && typeof row === 'object' && !Array.isArray(row))) return { ok: false, error: 'Each row of "data" must be an object.' };
  const data = r.data as Array<Record<string, unknown>>;
  if (typeof r.x !== 'string' || !data.every((row) => r.x as string in row)) return { ok: false, error: '"x" must name a field every row has.' };
  const y = typeof r.y === 'string' ? [r.y] : Array.isArray(r.y) && r.y.every((k) => typeof k === 'string') ? (r.y as string[]) : null;
  if (!y || y.length === 0) return { ok: false, error: '"y" must name the field(s) to plot.' };
  if (y.length > MAX_SERIES) return { ok: false, error: `At most ${MAX_SERIES} series.` };
  if (type === 'pie' && y.length !== 1) return { ok: false, error: 'A pie chart plots exactly one field.' };
  for (const key of y) {
    if (!data.every((row) => row[key] === null || row[key] === undefined || num(row[key]) !== null)) {
      return { ok: false, error: `"${key}" must be a number (or null) in every row.` };
    }
  }
  if (type === 'scatter' && !data.every((row) => num(row[r.x as string]) !== null)) return { ok: false, error: 'A scatter chart needs a number for "x" in every row.' };
  if (type === 'pie' && !data.every((row) => (num(row[y[0]]) ?? 0) >= 0)) return { ok: false, error: 'A pie chart needs values of zero or more.' };
  const text = (v: unknown, max = 120) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
  return {
    ok: true,
    spec: {
      type,
      data: data.map((row) => Object.fromEntries([r.x as string, ...y].map((k) => [k, (row[k] ?? null) as string | number | null]))),
      x: r.x as string,
      y,
      ...(text(r.title) ? { title: text(r.title) } : {}),
      ...(text(r.xLabel, 60) ? { xLabel: text(r.xLabel, 60) } : {}),
      ...(text(r.yLabel, 60) ? { yLabel: text(r.yLabel, 60) } : {}),
      ...(r.stacked === true ? { stacked: true } : {}),
      ...(text(r.unit, 8) ? { unit: text(r.unit, 8) } : {}),
    },
  };
}

/** Round axis ticks covering [min, max] (about `count` of them). */
export function niceTicks(min: number, max: number, count = 5): number[] {
  if (min === max) {
    const pad = Math.abs(min) || 1;
    min -= pad;
    max += pad;
  }
  const span = max - min;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count) ?? 10 * mag;
  const start = Math.floor(min / step) * step;
  const end = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let v = start; v <= end + step / 2; v += step) out.push(Number(v.toPrecision(12)));
  return out;
}

/** The value range a chart's y axis must show (stacked: the totals). */
export function valueExtent(spec: ChartSpec, hidden: Set<string> = new Set()): [number, number] {
  const keys = spec.y.filter((k) => !hidden.has(k));
  let lo = 0;
  let hi = 0;
  for (const row of spec.data) {
    if (spec.stacked) {
      let pos = 0;
      let neg = 0;
      for (const k of keys) {
        const v = num(row[k]) ?? 0;
        if (v >= 0) pos += v;
        else neg += v;
      }
      hi = Math.max(hi, pos);
      lo = Math.min(lo, neg);
    } else {
      for (const k of keys) {
        const v = num(row[k]);
        if (v === null) continue;
        hi = Math.max(hi, v);
        lo = Math.min(lo, v);
      }
    }
  }
  return [lo, hi];
}

/** Compact number labels: 1.2k, 3.4M. */
export function formatValue(v: number, unit?: string): string {
  const abs = Math.abs(v);
  const n =
    abs >= 1e9 ? `${+(v / 1e9).toFixed(1)}B` : abs >= 1e6 ? `${+(v / 1e6).toFixed(1)}M` : abs >= 1e4 ? `${+(v / 1e3).toFixed(1)}k` : `${+v.toFixed(2)}`;
  if (!unit) return n;
  return unit === '%' ? `${n}%` : /^[$€£¥₹]$/.test(unit) ? `${unit}${n}` : `${n} ${unit}`;
}

/** The chart's data as CSV (for "Copy data"). */
export function chartCsv(spec: ChartSpec): string {
  const cell = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const keys = [spec.x, ...spec.y];
  return [keys.map(cell).join(','), ...spec.data.map((row) => keys.map((k) => cell(row[k])).join(','))].join('\n');
}
