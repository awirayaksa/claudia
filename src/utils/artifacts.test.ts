import { describe, it, expect } from 'vitest';
import { applyEdits, artifactFileName, conversationArtifacts, findArtifacts, lineDiff } from './artifacts';

describe('findArtifacts', () => {
  it('finds complete HTML, SVG and React blocks with titles', () => {
    const md = [
      'Here is a page:',
      '```html',
      '<!doctype html><html><head><title>Tip calculator</title></head><body>…</body></html>',
      '```',
      'And a logo:',
      '```xml',
      '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>',
      '```',
      '```jsx',
      "import { useState } from 'react';",
      'export default function CounterButton() { const [n, setN] = useState(0); return <button onClick={() => setN(n + 1)}>{n}</button>; }',
      '```',
      '```python',
      'print("not an artifact")',
      '```',
    ].join('\n');
    expect(findArtifacts(md).map((a) => [a.kind, a.title])).toEqual([
      ['html', 'Tip calculator'],
      ['svg', 'SVG image'],
      ['react', 'Counter Button'],
    ]);
  });

  it('skips blocks still being written and tiny snippets', () => {
    expect(findArtifacts('```html\n<div>still streaming…')).toEqual([]);
    expect(findArtifacts('```html\n<b>x</b>\n```')).toEqual([]);
  });

  it('recognizes React components in js/ts blocks', () => {
    const md = "```tsx\nimport React from 'react';\nexport default function App() { return <p>Hi there</p>; }\n```";
    expect(findArtifacts(md)[0]).toMatchObject({ kind: 'react', title: 'App' });
    const ts = "```typescript\nimport { useMemo } from 'react';\nexport default () => null;\n```";
    expect(findArtifacts(ts)[0].kind).toBe('react');
  });
});

describe('named artifacts, versions and patches', () => {
  const reply = (lang: string, info: string, code: string) => ['Here:', `\`\`\`${lang} ${info}`, code, '```'].join('\n');

  it('names blocks, and only named documents, diagrams and code become artifacts', () => {
    const md = [
      reply('markdown', 'id="plan" title="Launch plan"', '# Launch\n\n- Week 1'),
      reply('mermaid', 'title="Flow"', 'graph TD; A-->B'),
      reply('python', 'id="etl" title="etl.py"', 'print(1)'),
      reply('python', '', 'print("plain snippet, not an artifact")'),
      reply('markdown', '', '# Just markdown shown inline'),
    ].join('\n\n');
    expect(findArtifacts(md).map((a) => [a.kind, a.title, a.id])).toEqual([
      ['markdown', 'Launch plan', 'plan'],
      ['mermaid', 'Flow', undefined],
      ['code', 'etl.py', 'etl'],
    ]);
  });

  it('makes later blocks with the same id new versions, and applies patches', () => {
    const v1 = reply('html', 'id="page" title="Pricing"', '<html><body><h1>Pricing</h1><p>$10</p></body></html>');
    const patch = ['```patch id="page"', '<<<<<<< SEARCH', '<p>$10</p>', '=======', '<p>$12</p>', '>>>>>>> REPLACE', '```'].join('\n');
    const bad = ['```patch id="page"', '<<<<<<< SEARCH', '<p>$99</p>', '=======', '<p>x</p>', '>>>>>>> REPLACE', '```'].join('\n');
    const v3 = reply('html', 'id="page" title="Pricing"', '<html><body><h1>Pricing v3</h1></body></html>');
    const { entries, events } = conversationArtifacts([
      { id: 'm1', text: v1 },
      { id: 'm2', text: patch },
      { id: 'm3', text: bad },
      { id: 'm4', text: v3 },
    ]);
    expect(entries).toHaveLength(1);
    expect(entries[0].versions.map((v) => [v.messageId, v.patched])).toEqual([
      ['m1', false],
      ['m2', true],
      ['m4', false],
    ]);
    expect(entries[0].versions[1].artifact.code).toContain('<p>$12</p>');
    expect(events.get('m2')).toEqual([expect.objectContaining({ type: 'version', version: 2 })]);
    expect(events.get('m3')).toEqual([expect.objectContaining({ type: 'patch_failed', id: 'page', title: 'Pricing', failed: '<p>$99</p>' })]);
    expect(events.get('m4')).toEqual([expect.objectContaining({ type: 'version', version: 3 })]);
  });

  it('refuses ambiguous edits and diffs versions by line', () => {
    expect(applyEdits('a\na', [{ search: 'a', replace: 'b' }])).toEqual({ ok: false, failed: 'a' });
    expect(applyEdits('x\ny', [{ search: 'y', replace: 'z' }])).toEqual({ ok: true, code: 'x\nz' });
    expect(lineDiff('a\nb\nc', 'a\nB\nc\nd')).toEqual([
      { op: ' ', line: 'a' },
      { op: '-', line: 'b' },
      { op: '+', line: 'B' },
      { op: ' ', line: 'c' },
      { op: '+', line: 'd' },
    ]);
    expect(artifactFileName({ kind: 'code', language: 'python', code: '', title: 'etl.py' })).toBe('etl.py');
    expect(artifactFileName({ kind: 'markdown', language: 'md', code: '', title: 'Launch plan' })).toBe('launch-plan.md');
  });
});
