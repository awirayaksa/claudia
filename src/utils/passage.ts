/**
 * Find a passage the user selected in a rendered reply in the reply's
 * Markdown source. The selection is rendered text (no **, links, list
 * markers…), so it is matched against a plain projection of the source that
 * remembers where each character came from. `before` (the rendered text just
 * before the selection) tells repeated passages apart.
 */

export interface PassageRange {
  start: number;
  end: number;
}

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

/** The source's visible characters, each with its index in the source (whitespace runs as one space). */
function project(src: string): { text: string; map: number[] } {
  let text = '';
  const map: number[] = [];
  const push = (ch: string, at: number) => {
    if (/\s/.test(ch)) {
      if (text.endsWith(' ') || text === '') return;
      ch = ' ';
    }
    text += ch;
    map.push(at);
  };
  let i = 0;
  let lineStart = true;
  while (i < src.length) {
    const rest = src.slice(i);
    if (lineStart) {
      // Block markers at the start of a line: headings, quotes, list items, fences
      const m = /^[ \t]*(?:#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+(?:\[[ xX]\][ \t]+)?|\d+[.)][ \t]+|(?:```|~~~)[^\n]*)/.exec(rest);
      if (m && m[0].length) {
        i += m[0].length;
        lineStart = false;
        continue;
      }
    }
    lineStart = false;
    const ch = src[i];
    if (ch === '\n') {
      push(' ', i);
      i++;
      lineStart = true;
      continue;
    }
    // Images and links: keep the text, skip the target
    const link = /^!?\[([^\]\n]*)\]\(([^)\n]*)\)/.exec(rest);
    if (link) {
      const textStart = i + (rest.startsWith('!') ? 2 : 1);
      for (let k = 0; k < link[1].length; k++) push(link[1][k], textStart + k);
      i += link[0].length;
      continue;
    }
    // Emphasis, code and strike markers; escapes
    if (ch === '\\' && i + 1 < src.length) {
      push(src[i + 1], i + 1);
      i += 2;
      continue;
    }
    if (ch === '*' || ch === '_' || ch === '`' || ch === '~') {
      i++;
      continue;
    }
    push(ch, i);
    i++;
  }
  return { text, map };
}

function allIndexes(hay: string, needle: string): number[] {
  const out: number[] = [];
  for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + 1)) out.push(at);
  return out;
}

export function locatePassage(source: string, selected: string, before = ''): PassageRange | null {
  const want = norm(selected);
  if (!want) return null;
  const pick = (hits: number[], textBefore: (at: number) => string): number | null => {
    if (hits.length === 1) return hits[0];
    const ctx = norm(before);
    if (!ctx) return null;
    const matching = hits.filter((at) => norm(textBefore(at)).endsWith(ctx.slice(-40)));
    return matching.length === 1 ? matching[0] : null;
  };

  // As written (the selection had no markup in it)
  const exact = allIndexes(source, selected.trim());
  if (exact.length) {
    const at = pick(exact, (a) => project(source.slice(0, a)).text);
    if (at !== null) return { start: at, end: at + selected.trim().length };
  }

  const { text, map } = project(source);
  const hits = allIndexes(text, want);
  const at = pick(hits, (a) => text.slice(0, a));
  if (at === null) return null;
  const start = map[at];
  const end = map[at + want.length - 1] + 1;
  return { start, end };
}

/** Replace a range, and say where the new text is. */
export function splicePassage(source: string, range: PassageRange, replacement: string): { text: string; range: PassageRange } {
  return {
    text: source.slice(0, range.start) + replacement + source.slice(range.end),
    range: { start: range.start, end: range.start + replacement.length },
  };
}

/** The request that rewrites one passage of a reply. */
export function passageEditPrompt(reply: string, passage: string, instruction: string): Array<{ role: 'system' | 'user'; content: string }> {
  return [
    {
      role: 'system',
      content:
        'You edit one passage of a text in place. Rewrite only the passage, following the instruction, in the same Markdown style and language as the text around it. Reply with the new passage only: no quotes, no code fences around it, no explanation.',
    },
    {
      role: 'user',
      content: `The whole text, for context:\n<text>\n${reply}\n</text>\n\nThe passage to rewrite (as written in the text):\n<passage>\n${passage}\n</passage>\n\nInstruction: ${instruction}`,
    },
  ];
}

/** The model's reply as a passage: without wrapping tags, quotes or a fence it added anyway. */
export function cleanReplacement(raw: string, original: string): string {
  let out = raw.replace(/^\s*<passage>\s*|\s*<\/passage>\s*$/g, '');
  const fence = /^\s*```[\w-]*\n([\s\S]*?)\n```\s*$/.exec(out);
  if (fence && !original.trimStart().startsWith('```')) out = fence[1];
  out = out.trim();
  if (/^".*"$/s.test(out) && !/^".*"$/s.test(original.trim())) out = out.slice(1, -1);
  // Keep the passage's own leading and trailing whitespace
  const lead = /^\s*/.exec(original)![0];
  const trail = /\s*$/.exec(original)![0];
  return lead + out + trail;
}
