/**
 * A ```chart block drawn inline: bar, line, area, scatter or pie, as SVG
 * (no chart library, so it works offline), with tooltips, a legend that
 * hides series, Copy data (CSV) and Download PNG. A spec that isn't valid
 * shows why, with the code; JSON that is still streaming shows the code.
 */
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useT } from '../../i18n';
import { copyText } from '../../utils/clipboard';
import { chartCsv, formatValue, niceTicks, parseChart, valueExtent, type ChartSpec } from '../../utils/chart-spec';

// Readable on light and dark backgrounds
const PALETTE = ['#6366F1', '#10B981', '#F59E0B', '#EF4444', '#0EA5E9', '#A855F7', '#84CC16', '#EC4899'];
const W = 680;
const H = 300;
const PAD = { top: 16, right: 16, bottom: 44, left: 56 };

interface Hover {
  x: number;
  y: number;
  lines: string[];
}

export function ChartBlock({ code, fallback }: { code: string; fallback: ReactNode }) {
  const t = useT();
  const parsed = useMemo(() => parseChart(code), [code]);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [hover, setHover] = useState<Hover | null>(null);
  const [copied, setCopied] = useState(false);
  const svgRef = useRef<SVGSVGElement>(null);

  if (!parsed) return <>{fallback}</>;
  if (!parsed.ok) {
    return (
      <div className="my-3" data-testid="chart-error">
        <p className="mb-1 text-xs text-error">{t('chart.invalid', "This chart can't be drawn: {{reason}}", { reason: parsed.error })}</p>
        {fallback}
      </div>
    );
  }
  const spec = parsed.spec;
  const toggle = (key: string) =>
    setHidden((h) => {
      const next = new Set(h);
      if (next.has(key)) next.delete(key);
      else if (next.size < spec.y.length - 1 || spec.type === 'pie') next.add(key);
      return next;
    });

  return (
    <figure className="my-3 rounded-lg border border-border bg-surface p-3 text-text-secondary" data-testid="chart">
      {spec.title && <figcaption className="mb-2 text-sm font-medium text-text-primary">{spec.title}</figcaption>}
      <div className="relative">
        <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={spec.title ?? t('chart.label', 'Chart')} onMouseLeave={() => setHover(null)}>
          {spec.type === 'pie' ? (
            <Pie spec={spec} hidden={hidden} onHover={setHover} />
          ) : (
            <Cartesian spec={spec} hidden={hidden} onHover={setHover} />
          )}
        </svg>
        {hover && (
          <div
            className="pointer-events-none absolute z-10 rounded border border-border bg-background px-2 py-1 text-xs text-text-primary shadow"
            style={{ left: `${(hover.x / W) * 100}%`, top: `${(hover.y / H) * 100}%`, transform: 'translate(-50%, calc(-100% - 8px))' }}
            data-testid="chart-tooltip"
          >
            {hover.lines.map((l, i) => (
              <div key={i} className={i === 0 ? 'font-medium' : ''}>
                {l}
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        {(spec.type === 'pie' ? spec.data.map((r) => String(r[spec.x])) : spec.y).map((key, i) => (
          <button
            key={key}
            type="button"
            onClick={() => toggle(key)}
            aria-pressed={!hidden.has(key)}
            className={`flex items-center gap-1.5 hover:text-text-primary ${hidden.has(key) ? 'opacity-40 line-through' : ''}`}
          >
            <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: PALETTE[i % PALETTE.length] }} />
            {key}
          </button>
        ))}
        <span className="ms-auto flex gap-3">
          <button
            type="button"
            className="hover:text-text-primary"
            onClick={async () => {
              if (await copyText(chartCsv(spec))) {
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }
            }}
          >
            {copied ? t('common.copied', 'Copied!') : t('chart.copyData', 'Copy data')}
          </button>
          <button type="button" className="hover:text-text-primary" onClick={() => svgRef.current && void downloadPng(svgRef.current, spec.title ?? 'chart')}>
            {t('chart.downloadPng', 'Download PNG')}
          </button>
        </span>
      </div>
    </figure>
  );
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function Cartesian({ spec, hidden, onHover }: { spec: ChartSpec; hidden: Set<string>; onHover: (h: Hover | null) => void }) {
  const keys = spec.y.filter((k) => !hidden.has(k));
  const colorOf = (k: string) => PALETTE[spec.y.indexOf(k) % PALETTE.length];
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const [lo, hi] = valueExtent(spec, hidden);
  const ticks = niceTicks(lo, hi);
  const y0 = ticks[0];
  const y1 = ticks[ticks.length - 1];
  const sy = (v: number) => PAD.top + plotH - ((v - y0) / (y1 - y0)) * plotH;

  // x: categories (bar, line, area) or numbers (scatter)
  const n = spec.data.length;
  const scatter = spec.type === 'scatter';
  const xs = scatter ? spec.data.map((r) => num(r[spec.x]) ?? 0) : [];
  const xTicks = scatter ? niceTicks(Math.min(...xs), Math.max(...xs)) : [];
  const sx = scatter
    ? (v: number) => PAD.left + ((v - xTicks[0]) / (xTicks[xTicks.length - 1] - xTicks[0])) * plotW
    : (i: number) => PAD.left + (plotW / n) * (i + 0.5);
  const band = plotW / n;
  const label = (i: number) => String(spec.data[i][spec.x] ?? '');
  // Category labels thinned out so they don't overlap
  const every = Math.max(1, Math.ceil(n / 12));

  const tooltip = (i: number): Hover => ({
    x: scatter ? sx(xs[i]) : sx(i),
    y: sy(Math.max(...keys.map((k) => num(spec.data[i][k]) ?? 0), 0)),
    lines: [
      scatter ? `${spec.xLabel ?? spec.x}: ${formatValue(xs[i])}` : label(i),
      ...keys.map((k) => `${k}: ${num(spec.data[i][k]) === null ? '–' : formatValue(num(spec.data[i][k])!, spec.unit)}`),
    ],
  });

  const shapes: ReactNode[] = [];
  if (spec.type === 'bar') {
    const groupW = band * 0.72;
    const barW = spec.stacked ? groupW : groupW / Math.max(1, keys.length);
    spec.data.forEach((row, i) => {
      let pos = 0;
      let neg = 0;
      keys.forEach((k, j) => {
        const v = num(row[k]);
        if (v === null) return;
        const base = spec.stacked ? (v >= 0 ? pos : neg) : 0;
        const top = base + v;
        if (spec.stacked) {
          if (v >= 0) pos = top;
          else neg = top;
        }
        const x = sx(i) - groupW / 2 + (spec.stacked ? 0 : j * barW);
        shapes.push(<rect key={`${i}-${k}`} x={x} y={Math.min(sy(base), sy(top))} width={Math.max(1, barW - 1)} height={Math.abs(sy(base) - sy(top))} rx={2} fill={colorOf(k)} />);
      });
    });
  } else if (spec.type === 'line' || spec.type === 'area') {
    const stackBase = new Array(n).fill(0);
    keys.forEach((k) => {
      const pts = spec.data.map((row, i) => {
        const v = num(row[k]);
        const base = spec.stacked ? stackBase[i] : 0;
        const top = v === null ? null : base + v;
        if (spec.stacked && v !== null) stackBase[i] = top;
        return { i, base, top };
      });
      const line = pts.filter((p) => p.top !== null).map((p) => `${sx(p.i)},${sy(p.top!)}`);
      if (line.length === 0) return;
      if (spec.type === 'area') {
        const under = pts.filter((p) => p.top !== null).reverse().map((p) => `${sx(p.i)},${sy(p.base)}`);
        shapes.push(<polygon key={`a-${k}`} points={[...line, ...under].join(' ')} fill={colorOf(k)} fillOpacity={0.25} />);
      }
      shapes.push(<polyline key={`l-${k}`} points={line.join(' ')} fill="none" stroke={colorOf(k)} strokeWidth={2} strokeLinejoin="round" />);
      if (n <= 40) pts.forEach((p) => p.top !== null && shapes.push(<circle key={`p-${k}-${p.i}`} cx={sx(p.i)} cy={sy(p.top)} r={3} fill={colorOf(k)} />));
    });
  } else {
    keys.forEach((k) =>
      spec.data.forEach((row, i) => {
        const v = num(row[k]);
        if (v !== null) shapes.push(<circle key={`${k}-${i}`} cx={sx(xs[i])} cy={sy(v)} r={4} fill={colorOf(k)} fillOpacity={0.8} />);
      })
    );
  }

  // Hover: the nearest category (or point)
  const onMove = (e: React.MouseEvent<SVGRectElement>) => {
    const svg = e.currentTarget.ownerSVGElement!;
    const box = svg.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    let best = 0;
    for (let i = 1; i < n; i++) {
      const d = Math.abs((scatter ? sx(xs[i]) : sx(i)) - px);
      if (d < Math.abs((scatter ? sx(xs[best]) : sx(best)) - px)) best = i;
    }
    onHover(tooltip(best));
  };

  return (
    <g fontFamily="system-ui, sans-serif" fontSize={11}>
      {ticks.map((v) => (
        <g key={v}>
          <line x1={PAD.left} x2={W - PAD.right} y1={sy(v)} y2={sy(v)} stroke="currentColor" strokeOpacity={v === 0 ? 0.4 : 0.12} />
          <text x={PAD.left - 6} y={sy(v)} dy="0.32em" textAnchor="end" fill="currentColor">
            {formatValue(v, spec.unit)}
          </text>
        </g>
      ))}
      {scatter
        ? xTicks.map((v) => (
            <text key={v} x={sx(v)} y={H - PAD.bottom + 16} textAnchor="middle" fill="currentColor">
              {formatValue(v)}
            </text>
          ))
        : spec.data.map((_, i) =>
            i % every === 0 ? (
              <text key={i} x={sx(i)} y={H - PAD.bottom + 16} textAnchor="middle" fill="currentColor">
                {label(i).length > 14 ? `${label(i).slice(0, 13)}…` : label(i)}
              </text>
            ) : null
          )}
      {spec.xLabel && (
        <text x={PAD.left + plotW / 2} y={H - 6} textAnchor="middle" fill="currentColor">
          {spec.xLabel}
        </text>
      )}
      {spec.yLabel && (
        <text transform={`translate(12 ${PAD.top + plotH / 2}) rotate(-90)`} textAnchor="middle" fill="currentColor">
          {spec.yLabel}
        </text>
      )}
      {shapes}
      <rect x={PAD.left} y={PAD.top} width={plotW} height={plotH} fill="transparent" onMouseMove={onMove} data-testid="chart-hover" />
    </g>
  );
}

function Pie({ spec, hidden, onHover }: { spec: ChartSpec; hidden: Set<string>; onHover: (h: Hover | null) => void }) {
  const key = spec.y[0];
  const rows = spec.data.map((row, i) => ({ label: String(row[spec.x] ?? ''), value: num(row[key]) ?? 0, color: PALETTE[i % PALETTE.length] })).filter((r) => !hidden.has(r.label));
  const total = rows.reduce((s, r) => s + r.value, 0) || 1;
  const cx = W / 2;
  const cy = H / 2;
  const r = H / 2 - 16;
  let angle = -Math.PI / 2;
  return (
    <g>
      {rows.map((row) => {
        const a0 = angle;
        const a1 = angle + (row.value / total) * Math.PI * 2;
        angle = a1;
        const mid = (a0 + a1) / 2;
        const lines = [row.label, `${formatValue(row.value, spec.unit)} (${Math.round((row.value / total) * 100)}%)`];
        const hover = () => onHover({ x: cx + Math.cos(mid) * r * 0.6, y: cy + Math.sin(mid) * r * 0.6, lines });
        if (rows.length === 1) return <circle key={row.label} cx={cx} cy={cy} r={r} fill={row.color} onMouseMove={hover} />;
        const large = a1 - a0 > Math.PI ? 1 : 0;
        const d = `M${cx},${cy} L${cx + Math.cos(a0) * r},${cy + Math.sin(a0) * r} A${r},${r} 0 ${large} 1 ${cx + Math.cos(a1) * r},${cy + Math.sin(a1) * r} Z`;
        return <path key={row.label} d={d} fill={row.color} stroke="var(--color-surface, #fff)" strokeWidth={1} onMouseMove={hover} />;
      })}
    </g>
  );
}

/** The chart as a PNG, drawn with the colours it has on screen. */
async function downloadPng(svg: SVGSVGElement, name: string): Promise<void> {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  const color = getComputedStyle(svg).color || '#444';
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(W * 2));
  clone.setAttribute('height', String(H * 2));
  clone.setAttribute('style', `color:${color};background:${getComputedStyle(svg.closest('figure') ?? svg).backgroundColor || '#fff'}`);
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('The chart could not be drawn.'));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = W * 2;
    canvas.height = H * 2;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = getComputedStyle(svg.closest('figure') ?? svg).backgroundColor || '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0);
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = `${name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'chart'}.png`;
    a.click();
  } finally {
    URL.revokeObjectURL(url);
  }
}
