/**
 * Highlight a rewritten passage for a moment, with the CSS Custom Highlight
 * API (no DOM changes under React). Browsers without it get nothing.
 */

const HIGHLIGHT = 'claudia-edited';

/** Rendered text of a Markdown passage, roughly: what to look for on the page. */
function visibleText(markdown: string): string {
  return markdown
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^[ \t]*(?:#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+|\d+[.)][ \t]+)/gm, '')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function flashPassage(root: Element, markdown: string, ms = 2500): boolean {
  const highlights = (globalThis.CSS as unknown as { highlights?: Map<string, unknown> } | undefined)?.highlights;
  const HighlightCtor = (globalThis as unknown as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;
  if (!highlights || !HighlightCtor) return false;
  const want = visibleText(markdown);
  if (!want) return false;

  // The text nodes, with where each starts in the joined text (whitespace runs as one space)
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Array<{ node: Text; from: number; map: number[] }> = [];
  let text = '';
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    const map: number[] = [];
    const from = text.length;
    for (let i = 0; i < n.data.length; i++) {
      const ch = /\s/.test(n.data[i]) ? ' ' : n.data[i];
      if (ch === ' ' && (text.endsWith(' ') || text === '')) continue;
      text += ch;
      map.push(i);
    }
    nodes.push({ node: n, from, map });
  }
  const at = text.indexOf(want);
  if (at < 0) return false;
  const locate = (pos: number) => {
    const hit = nodes.find((x) => pos >= x.from && pos < x.from + x.map.length) ?? nodes[nodes.length - 1];
    return { node: hit.node, offset: hit.map[Math.min(pos - hit.from, hit.map.length - 1)] ?? 0 };
  };
  const start = locate(at);
  const end = locate(at + want.length - 1);
  const range = document.createRange();
  range.setStart(start.node, start.offset);
  range.setEnd(end.node, end.offset + 1);
  highlights.set(HIGHLIGHT, new HighlightCtor(range));
  setTimeout(() => highlights.delete(HIGHLIGHT), ms);
  return true;
}
