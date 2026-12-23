import { describe, it, expect } from 'vitest';
import { cleanReplacement, locatePassage, splicePassage } from './passage';

const at = (src: string, sel: string, before?: string) => {
  const r = locatePassage(src, sel, before);
  return r ? src.slice(r.start, r.end) : null;
};

describe('locating a selected passage in Markdown', () => {
  const md = [
    '# Plan',
    '',
    'We ship **the beta** in [March](https://x.y) and then GA.',
    '',
    '- First item with `code`',
    '- Second item',
    '',
    '```js',
    'const a = 1;',
    '```',
  ].join('\n');

  it('finds plain text as written', () => {
    expect(at(md, 'Second item')).toBe('Second item');
  });

  it('maps rendered text across emphasis, links and lines back to the source', () => {
    expect(at(md, 'the beta in March and')).toBe('the beta** in [March](https://x.y) and');
    expect(at(md, 'We ship the beta')).toBe('We ship **the beta');
    expect(at(md, 'First item with code\nSecond')).toBe('First item with `code`\n- Second');
  });

  it('tells repeats apart by the text before, and gives up when it cannot', () => {
    const rep = 'Alpha says hi.\n\nBeta says hi.';
    expect(locatePassage(rep, 'says hi')).toBeNull();
    const r = locatePassage(rep, 'says hi', 'Beta ')!;
    expect(r.start).toBe(rep.indexOf('Beta says') + 5);
    expect(at(rep, 'not there')).toBeNull();
  });

  it('splices and cleans replacements', () => {
    expect(splicePassage('a b c', { start: 2, end: 3 }, 'BB')).toEqual({ text: 'a BB c', range: { start: 2, end: 4 } });
    expect(cleanReplacement('"Shorter."', 'A long sentence.')).toBe('Shorter.');
    expect(cleanReplacement('```\nnew text\n```', ' old text ')).toBe(' new text ');
    expect(cleanReplacement('<passage>x</passage>', 'y')).toBe('x');
  });
});
