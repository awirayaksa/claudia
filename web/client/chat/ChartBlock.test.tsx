// @vitest-environment jsdom
/** ```chart blocks: drawn inline with a legend and tooltips; a bad spec says why; streaming JSON shows the code. */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ChartBlock } from '@/components/chat/ChartBlock';
import '../i18n';

afterEach(cleanup);

const code = (spec: object) => JSON.stringify(spec);
const fallback = <pre data-testid="code">code</pre>;

describe('chart blocks', () => {
  it('draws bars with a legend and a tooltip', () => {
    render(
      <ChartBlock
        code={code({ type: 'bar', title: 'Sales', data: [{ m: 'Jan', a: 10, b: 4 }, { m: 'Feb', a: 20, b: 6 }], x: 'm', y: ['a', 'b'], unit: '$' })}
        fallback={fallback}
      />
    );
    const chart = screen.getByTestId('chart');
    expect(chart).toHaveTextContent('Sales');
    expect(chart.querySelectorAll('rect[rx="2"]')).toHaveLength(4);
    // A series can be hidden from the legend
    fireEvent.click(screen.getByRole('button', { name: 'b' }));
    expect(chart.querySelectorAll('rect[rx="2"]')).toHaveLength(2);
    // Hovering shows the values of the nearest category
    const svg = chart.querySelector('svg')!;
    svg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 680, height: 300 }) as DOMRect;
    fireEvent.mouseMove(screen.getByTestId('chart-hover'), { clientX: 500, clientY: 100 });
    expect(screen.getByTestId('chart-tooltip')).toHaveTextContent('Feb');
    expect(screen.getByTestId('chart-tooltip')).toHaveTextContent('a: $20');
  });

  it('draws lines, pies and scatter plots', () => {
    const { unmount } = render(<ChartBlock code={code({ type: 'line', data: [{ d: 1, v: 1 }, { d: 2, v: 3 }], x: 'd', y: 'v' })} fallback={fallback} />);
    expect(screen.getByTestId('chart').querySelector('polyline')).not.toBeNull();
    unmount();
    render(<ChartBlock code={code({ type: 'pie', data: [{ k: 'A', v: 1 }, { k: 'B', v: 3 }], x: 'k', y: 'v' })} fallback={fallback} />);
    expect(screen.getByTestId('chart').querySelectorAll('path')).toHaveLength(2);
    cleanup();
    render(<ChartBlock code={code({ type: 'scatter', data: [{ x: 1, y: 2 }, { x: 3, y: 4 }], x: 'x', y: 'y' })} fallback={fallback} />);
    expect(screen.getByTestId('chart').querySelectorAll('circle')).toHaveLength(2);
  });

  it('explains a bad spec, and shows the code while the JSON is incomplete', () => {
    const { unmount } = render(<ChartBlock code={code({ type: 'radar', data: [{ a: 1 }], x: 'a', y: 'a' })} fallback={fallback} />);
    expect(screen.getByTestId('chart-error')).toHaveTextContent("This chart can't be drawn");
    expect(screen.getByTestId('code')).toBeInTheDocument();
    unmount();
    render(<ChartBlock code={'{"type": "bar", "data": [{"m"'} fallback={fallback} />);
    expect(screen.queryByTestId('chart-error')).toBeNull();
    expect(screen.getByTestId('code')).toBeInTheDocument();
  });
});
