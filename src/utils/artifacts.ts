/**
 * Artifacts: complete code blocks in a reply that open in a panel — HTML
 * pages, SVG images and React components (shown live), and, when the block
 * names itself, Markdown documents, Mermaid diagrams and code files. A block
 * still being written (no closing fence yet) is not one.
 *
 * A block can name itself in its fence line: ```html id="pricing" title="Pricing page".
 * A later block with the same id is a new version of it, and a ```patch
 * block with that id edits the latest version (search / replace pairs), so
 * small changes don't resend the whole file.
 */

export type ArtifactKind = 'html' | 'svg' | 'react' | 'markdown' | 'mermaid' | 'code';

export interface Artifact {
  kind: ArtifactKind;
  /** The block's language tag as written. */
  language: string;
  code: string;
  title: string;
  /** Given in the fence line (id="…"): later blocks with the same id are new versions. */
  id?: string;
}

/** A search / replace edit of a patch block. */
export interface ArtifactEdit {
  search: string;
  replace: string;
}

export type ArtifactBlock = { type: 'artifact'; artifact: Artifact } | { type: 'patch'; id: string; edits: ArtifactEdit[] };

const FENCE = /^(```|~~~)[ \t]*([\w+-]*)([^\n]*)\n([\s\S]*?)\n\1[ \t]*$/gm;

/** id="…" and title="…" (or single quotes) in a fence line. */
function attrs(info: string): { id?: string; title?: string } {
  const out: { id?: string; title?: string } = {};
  for (const m of info.matchAll(/\b(id|title)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    const v = (m[2] ?? m[3] ?? '').trim();
    if (v) out[m[1] as 'id' | 'title'] = v.slice(0, 100);
  }
  return out;
}

function kindOf(language: string, code: string, named: boolean): ArtifactKind | null {
  const lang = language.toLowerCase();
  if (lang === 'html' || lang === 'htm') return 'html';
  if (lang === 'svg' || ((lang === 'xml' || lang === '') && /^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(code))) return 'svg';
  if (lang === 'jsx' || lang === 'tsx' || lang === 'react') return 'react';
  // A JavaScript/TypeScript block that is a React component
  if ((lang === 'javascript' || lang === 'js' || lang === 'typescript' || lang === 'ts') && /from\s+['"]react['"]/.test(code) && /export\s+default/.test(code)) {
    return 'react';
  }
  // Documents, diagrams and other code only when the block names itself
  if (!named) return null;
  if (lang === 'markdown' || lang === 'md') return 'markdown';
  if (lang === 'mermaid') return 'mermaid';
  if (lang && lang !== 'chart' && lang !== 'patch') return 'code';
  return null;
}

function titleOf(kind: ArtifactKind, code: string, language: string): string {
  if (kind === 'html') {
    const t = /<title[^>]*>([^<]{1,100})<\/title>/i.exec(code)?.[1] ?? /<h1[^>]*>([^<]{1,100})<\/h1>/i.exec(code)?.[1];
    return t?.trim() || 'HTML page';
  }
  if (kind === 'svg') return /<title[^>]*>([^<]{1,100})<\/title>/i.exec(code)?.[1]?.trim() || 'SVG image';
  if (kind === 'markdown') return /^#\s+(.{1,100})$/m.exec(code)?.[1]?.trim() || 'Document';
  if (kind === 'mermaid') return 'Diagram';
  if (kind === 'code') return `${language} file`;
  const name = /export\s+default\s+(?:function\s+|class\s+)?([A-Z]\w*)/.exec(code)?.[1] ?? /function\s+([A-Z]\w*)\s*\(/.exec(code)?.[1];
  return name ? name.replace(/([a-z])([A-Z])/g, '$1 $2') : 'React component';
}

/** Search / replace pairs of a patch block (<<<<<<< SEARCH … ======= … >>>>>>> REPLACE). */
export function parseEdits(body: string): ArtifactEdit[] {
  const out: ArtifactEdit[] = [];
  const re = /^<{5,} ?SEARCH[^\n]*\n([\s\S]*?)\n?^={5,}[^\n]*\n([\s\S]*?)\n?^>{5,} ?REPLACE[^\n]*$/gm;
  for (const m of body.matchAll(re)) out.push({ search: m[1], replace: m[2] });
  return out;
}

/** The artifacts and patches of a reply, in order. */
export function findArtifactBlocks(markdown: string): ArtifactBlock[] {
  const out: ArtifactBlock[] = [];
  for (const m of markdown.matchAll(FENCE)) {
    const language = m[2] ?? '';
    const { id, title } = attrs(m[3] ?? '');
    const code = m[4];
    if (language.toLowerCase() === 'patch') {
      const edits = parseEdits(code);
      if (id && edits.length) out.push({ type: 'patch', id, edits });
      continue;
    }
    const kind = kindOf(language, code, !!(id || title));
    // Tiny snippets (one tag, one line) aren't worth a preview, unless named
    if (!kind || (code.trim().length < 20 && !id && !title)) continue;
    out.push({ type: 'artifact', artifact: { kind, language, code, title: title ?? titleOf(kind, code, language), ...(id ? { id } : {}) } });
  }
  return out;
}

export function findArtifacts(markdown: string): Artifact[] {
  return findArtifactBlocks(markdown).flatMap((b) => (b.type === 'artifact' ? [b.artifact] : []));
}

/** Apply search / replace edits; the first one that doesn't match (exactly once) stops it. */
export function applyEdits(code: string, edits: ArtifactEdit[]): { ok: true; code: string } | { ok: false; failed: string } {
  let out = code;
  for (const e of edits) {
    const at = out.indexOf(e.search);
    if (at < 0 || (e.search && out.indexOf(e.search, at + 1) >= 0) || !e.search) return { ok: false, failed: e.search };
    out = out.slice(0, at) + e.replace + out.slice(at + e.search.length);
  }
  return { ok: true, code: out };
}

// ─── Versions across a conversation ─────────────────────────────────────────

export interface ArtifactVersion {
  artifact: Artifact;
  /** The message it came from. */
  messageId: string;
  /** Made by a patch of the version before. */
  patched: boolean;
}

export interface ArtifactEntry {
  key: string;
  versions: ArtifactVersion[];
}

/** What a reply did to artifacts: made or updated one (version n), or a patch that didn't apply. */
export type ArtifactEvent =
  | { type: 'version'; key: string; version: number; artifact: Artifact }
  | { type: 'patch_failed'; key: string | null; id: string; title: string; failed: string };

const keyOf = (a: Artifact) => (a.id ? `id:${a.id}` : `${a.kind}:${a.title}`);

/**
 * Every artifact of a conversation with its versions, in the order the
 * messages come, and what each message did to them.
 */
export function conversationArtifacts(messages: Array<{ id: string; text: string }>): {
  entries: ArtifactEntry[];
  events: Map<string, ArtifactEvent[]>;
} {
  const byKey = new Map<string, ArtifactEntry>();
  const byId = new Map<string, string>();
  const events = new Map<string, ArtifactEvent[]>();
  for (const msg of messages) {
    const list: ArtifactEvent[] = [];
    for (const block of findArtifactBlocks(msg.text)) {
      if (block.type === 'artifact') {
        const key = keyOf(block.artifact);
        const entry = byKey.get(key) ?? { key, versions: [] };
        entry.versions.push({ artifact: block.artifact, messageId: msg.id, patched: false });
        byKey.set(key, entry);
        if (block.artifact.id) byId.set(block.artifact.id, key);
        list.push({ type: 'version', key, version: entry.versions.length, artifact: block.artifact });
      } else {
        const key = byId.get(block.id) ?? null;
        const entry = key ? byKey.get(key) : undefined;
        const latest = entry?.versions[entry.versions.length - 1]?.artifact;
        const applied = latest ? applyEdits(latest.code, block.edits) : null;
        if (entry && latest && applied?.ok) {
          const artifact = { ...latest, code: applied.code };
          entry.versions.push({ artifact, messageId: msg.id, patched: true });
          list.push({ type: 'version', key: entry.key, version: entry.versions.length, artifact });
        } else {
          list.push({
            type: 'patch_failed',
            key,
            id: block.id,
            title: latest?.title ?? block.id,
            failed: applied && !applied.ok ? applied.failed : '',
          });
        }
      }
    }
    if (list.length) events.set(msg.id, list);
  }
  return { entries: [...byKey.values()], events };
}

/** A line diff of two versions: kept, added and removed lines (longest common subsequence). */
export function lineDiff(before: string, after: string): Array<{ op: ' ' | '+' | '-'; line: string }> {
  const a = before.split('\n');
  const b = after.split('\n');
  // Big files: compare without the shared head and tail only
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  const out: Array<{ op: ' ' | '+' | '-'; line: string }> = a.slice(0, start).map((line) => ({ op: ' ', line }));
  if (midA.length * midB.length > 4_000_000) {
    out.push(...midA.map((line) => ({ op: '-' as const, line })), ...midB.map((line) => ({ op: '+' as const, line })));
  } else {
    const dp = Array.from({ length: midA.length + 1 }, () => new Uint32Array(midB.length + 1));
    for (let i = midA.length - 1; i >= 0; i--) {
      for (let j = midB.length - 1; j >= 0; j--) {
        dp[i][j] = midA[i] === midB[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < midA.length && j < midB.length) {
      if (midA[i] === midB[j]) {
        out.push({ op: ' ', line: midA[i] });
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ op: '-', line: midA[i++] });
      else out.push({ op: '+', line: midB[j++] });
    }
    while (i < midA.length) out.push({ op: '-', line: midA[i++] });
    while (j < midB.length) out.push({ op: '+', line: midB[j++] });
  }
  out.push(...a.slice(endA).map((line) => ({ op: ' ' as const, line })));
  return out;
}

const CODE_EXTENSIONS: Record<string, string> = {
  javascript: 'js',
  js: 'js',
  typescript: 'ts',
  ts: 'ts',
  python: 'py',
  py: 'py',
  ruby: 'rb',
  rust: 'rs',
  golang: 'go',
  go: 'go',
  java: 'java',
  kotlin: 'kt',
  csharp: 'cs',
  'c#': 'cs',
  cpp: 'cpp',
  'c++': 'cpp',
  c: 'c',
  php: 'php',
  swift: 'swift',
  bash: 'sh',
  sh: 'sh',
  shell: 'sh',
  powershell: 'ps1',
  sql: 'sql',
  yaml: 'yml',
  yml: 'yml',
  json: 'json',
  css: 'css',
  scss: 'scss',
  xml: 'xml',
  toml: 'toml',
  dockerfile: 'Dockerfile',
};

/** The file name an artifact downloads as. */
export function artifactFileName(a: Artifact): string {
  const ext =
    a.kind === 'html' ? 'html' : a.kind === 'svg' ? 'svg' : a.kind === 'react' ? 'jsx' : a.kind === 'markdown' ? 'md' : a.kind === 'mermaid' ? 'mmd' : CODE_EXTENSIONS[a.language.toLowerCase()] ?? 'txt';
  // A title that already looks like a file name keeps its extension
  if (/^[\w.-]+\.[a-z0-9]{1,8}$/i.test(a.title)) return a.title;
  const base = a.title.replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'artifact';
  return ext === 'Dockerfile' ? 'Dockerfile' : `${base}.${ext}`;
}

/** What the model is told about artifacts (Claudia Web, which shows them in a panel). */
export const ARTIFACTS_PROMPT = `## Artifacts

Complete \`\`\`html, \`\`\`svg and \`\`\`jsx (React, default export) blocks open in a live preview panel. When you write something the user will keep working on (a page, a component, a document, a script), name it in the fence line: \`\`\`html id="pricing-page" title="Pricing page". \`\`\`markdown, \`\`\`mermaid and other code blocks with an id or title open in the panel too.
To change a named artifact, write it again with the same id (a new version), or for small changes send only the edits as a patch, each SEARCH text copied exactly from the latest version and found there once:
\`\`\`patch id="pricing-page"
<<<<<<< SEARCH
<p>$10 a month</p>
=======
<p>$12 a month</p>
>>>>>>> REPLACE
\`\`\``;
