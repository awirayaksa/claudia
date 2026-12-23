/**
 * Skill packages: a folder (or .zip / .skill) with a SKILL.md, whose
 * frontmatter gives the name and description and whose body is the
 * instructions, plus any scripts/, references/ and assets/ files.
 */

export interface SkillPackageFile {
  /** Relative to the skill folder, with forward slashes. */
  path: string;
  data: Uint8Array;
}

export interface SkillPackage {
  name: string;
  description: string;
  body: string;
  files: SkillPackageFile[];
}

export const SKILL_PACKAGE_LIMITS = { maxFiles: 300, maxFileBytes: 10 * 1024 * 1024, maxTotalBytes: 50 * 1024 * 1024 };

/** Frontmatter `key: value` pairs, with YAML folded (>) and literal (|) blocks and quoted values. */
export function parseSkillFrontmatter(content: string): { fields: Record<string, string>; body: string } {
  const text = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const m = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text);
  if (!m) return { fields: {}, body: text.trim() };
  const fields: Record<string, string> = {};
  const lines = m[1].split('\n');
  for (let i = 0; i < lines.length; i++) {
    const kv = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(lines[i]);
    if (!kv) continue;
    let value = kv[2].trim();
    if (/^[>|][+-]?$/.test(value)) {
      const block: string[] = [];
      while (i + 1 < lines.length && (/^\s+\S/.test(lines[i + 1]) || lines[i + 1].trim() === '')) block.push(lines[++i].trim());
      value = value.startsWith('>') ? block.filter(Boolean).join(' ') : block.join('\n').trim();
    } else if (/^(['"]).*\1$/.test(value)) {
      value = value.slice(1, -1).replace(/''/g, "'");
    }
    fields[kv[1]] = value;
  }
  return { fields, body: text.slice(m[0].length).trim() };
}

/** A command id from a skill name: "PDF Tools" → "pdf-tools". */
export function skillIdFrom(name: string): string {
  const id = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return /^[a-z]/.test(id) ? id : `skill-${id}`.replace(/-+$/, '');
}

const IGNORED = /(^|\/)(__MACOSX|\.DS_Store|Thumbs\.db|\.git)(\/|$)/;

/**
 * Read a package from its entries (paths as in the archive). SKILL.md may
 * be at the root or inside one folder; files outside that folder are left
 * out. Throws an Error with a message for the user.
 */
export function readSkillPackage(entries: SkillPackageFile[]): SkillPackage {
  const usable = entries.filter((e) => !IGNORED.test(e.path) && !e.path.endsWith('/'));
  const manifests = usable.filter((e) => /(^|\/)SKILL\.md$/i.test(e.path)).sort((a, b) => a.path.split('/').length - b.path.split('/').length);
  if (!manifests.length) throw new Error('No SKILL.md in the package.');
  const manifest = manifests[0];
  const root = manifest.path.slice(0, manifest.path.length - 'SKILL.md'.length);
  const { fields, body } = parseSkillFrontmatter(new TextDecoder().decode(manifest.data));
  const name = (fields.name ?? '').trim();
  if (!name) throw new Error('SKILL.md has no name in its frontmatter.');
  if (!body) throw new Error('SKILL.md has no instructions after its frontmatter.');

  const files: SkillPackageFile[] = [];
  let total = 0;
  for (const e of usable) {
    if (e === manifest || !e.path.startsWith(root)) continue;
    const path = e.path.slice(root.length);
    // No absolute paths, parent folders or odd names
    if (!path || path.startsWith('/') || path.split('/').some((p) => p === '..' || p === '.' || p === '') || /[\\\0]/.test(path)) continue;
    if (e.data.byteLength > SKILL_PACKAGE_LIMITS.maxFileBytes) throw new Error(`${path} is larger than ${SKILL_PACKAGE_LIMITS.maxFileBytes / (1024 * 1024)} MB.`);
    total += e.data.byteLength;
    files.push({ path, data: e.data });
  }
  if (files.length > SKILL_PACKAGE_LIMITS.maxFiles) throw new Error(`The package has more than ${SKILL_PACKAGE_LIMITS.maxFiles} files.`);
  if (total > SKILL_PACKAGE_LIMITS.maxTotalBytes) throw new Error(`The package is larger than ${SKILL_PACKAGE_LIMITS.maxTotalBytes / (1024 * 1024)} MB unpacked.`);
  return { name: name.slice(0, 100), description: (fields.description ?? '').trim().slice(0, 1024), body, files: files.sort((a, b) => a.path.localeCompare(b.path)) };
}

/** SKILL.md contents for an export. */
export function skillManifest(skill: { name: string; description: string; body: string }): string {
  const oneLine = (v: string) => v.replace(/\s*\n\s*/g, ' ').trim();
  const quote = (v: string) => (/^[\w .,()/&+-]*$/.test(v) && !/^\s|\s$/.test(v) ? v : JSON.stringify(v));
  return `---\nname: ${quote(oneLine(skill.name))}\ndescription: ${quote(oneLine(skill.description))}\n---\n\n${skill.body.trim()}\n`;
}

/** Whether a file is text the model can read (by its bytes). */
export function isTextFile(data: Uint8Array): boolean {
  const sample = data.subarray(0, 8000);
  if (sample.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(sample.length < data.length ? sample.subarray(0, sample.lastIndexOf(10) > 0 ? sample.lastIndexOf(10) : sample.length) : sample);
    return true;
  } catch {
    return false;
  }
}
