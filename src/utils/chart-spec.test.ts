import { describe, it, expect } from 'vitest';
import { chartCsv, formatValue, niceTicks, parseChart, valueExtent } from './chart-spec';

const ok = (src: object) => {
  const r = parseChart(JSON.stringify(src));
  if (!r || !r.ok) throw new Error(r ? r.error : 'not JSON');
  return r.spec;
};
const err = (src: object) => {
  const r = parseChart(JSON.stringify(src));
  return r && !r.ok ? r.error : null;
};

describe('chart specs', () => {
  const sales = [
    { month: 'Jan', sales: 120, cost: 80 },
    { month: 'Feb', sales: 150, cost: 90 },
  ];

  it('reads a valid spec, keeping only the plotted fields', () => {
    const spec = ok({ type: 'bar', title: 'Sales', data: sales.map((r) => ({ ...r, extra: 'x' })), x: 'month', y: 'sales', unit: '$' });
    expect(spec).toEqual({ type: 'bar', title: 'Sales', data: [{ month: 'Jan', sales: 120 }, { month: 'Feb', sales: 150 }], x: 'month', y: ['sales'], unit: '$' });
  });

  it('is null while the JSON is incomplete, and explains what is wrong otherwise', () => {
    expect(parseChart('{"type": "bar", "data": [')).toBeNull();
    expect(err({ type: 'radar', data: sales, x: 'month', y: 'sales' })).toMatch(/type/);
    expect(err({ type: 'bar', data: [], x: 'month', y: 'sales' })).toMatch(/non-empty/);
    expect(err({ type: 'bar', data: sales, x: 'day', y: 'sales' })).toMatch(/"x"/);
    expect(err({ type: 'bar', data: [{ month: 'Jan', sales: 'lots' }], x: 'month', y: 'sales' })).toMatch(/number/);
    expect(err({ type: 'pie', data: sales, x: 'month', y: ['sales', 'cost'] })).toMatch(/exactly one/);
    expect(err({ type: 'pie', data: [{ k: 'a', v: -1 }], x: 'k', y: 'v' })).toMatch(/zero or more/);
    expect(err({ type: 'scatter', data: sales, x: 'month', y: 'sales' })).toMatch(/number for "x"/);
  });

  it('works out ranges, ticks, labels and CSV', () => {
    expect(valueExtent(ok({ type: 'bar', data: sales, x: 'month', y: ['sales', 'cost'] }))).toEqual([0, 150]);
    expect(valueExtent(ok({ type: 'bar', data: sales, x: 'month', y: ['sales', 'cost'], stacked: true }))).toEqual([0, 240]);
    expect(niceTicks(0, 240)).toEqual([0, 50, 100, 150, 200, 250]);
    expect(niceTicks(-3, 7, 5)).toEqual([-4, -2, 0, 2, 4, 6, 8]);
    expect(formatValue(1234567, '$')).toBe('$1.2M');
    expect(formatValue(42.5, '%')).toBe('42.5%');
    expect(formatValue(12000, 'kg')).toBe('12k kg');
    expect(chartCsv(ok({ type: 'bar', data: [{ m: 'A, B', v: 1 }], x: 'm', y: 'v' }))).toBe('m,v\n"A, B",1');
  });
});
