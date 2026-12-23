/**
 * Skills, stored as `prompts` rows with mode 'system'. Built-ins are global
 * rows seeded from skill-core at startup; users add their own.
 */
import { and, asc, eq, inArray, isNull, or } from 'drizzle-orm';
import JSZip from 'jszip';
import type { Database } from '../../db/client';
import { prompts, skillFiles } from '../../db/schema';
import type { Storage } from '../../storage/local';
import { inspectZip } from '../../extract/limits';
import { isTextFile, readSkillPackage, skillIdFrom, skillManifest, SKILL_PACKAGE_LIMITS, type SkillPackageFile } from '../../../../src/utils/skill-package';
import { badRequest, conflict, notFound } from '../../lib/errors';
import { uuidv7 } from '../../lib/ids';
import {
  builtinSkills,
  isBuiltinSkillId,
  resolveSkillInvocation,
  validateSkillId,
} from '../../../../electron/services/skill-core';
import type { Skill, SkillWritePayload } from '../../../../src/types/skill.types';

type PromptRow = typeof prompts.$inferSelect;

function toSkill(row: PromptRow, files?: string[]): Skill {
  return {
    id: row.command,
    name: row.title,
    description: row.description,
    body: row.body,
    builtin: row.builtin,
    filePath: null,
    ...(row.builtin ? {} : { autoLoad: row.autoLoad }),
    ...(row.ownerId === null && !row.builtin ? { shared: true } : {}),
    ...(files?.length ? { files } : {}),
  };
}

/** Built-ins only the web app has (the desktop's are in skill-core). */
const WEB_BUILTIN_SKILLS = [
  {
    id: 'skill-creator',
    name: 'Skill creator',
    description: 'Write a new skill (a SKILL.md) for a task you repeat',
    body: `Help the user write a skill: instructions you will follow whenever a task matches, saved as a SKILL.md file.

Work out with the user, briefly: what the task is, when the skill should be used (the situations and words that should trigger it), the steps and rules to follow, the output format, and an example or two. Ask only what you can't infer.

Then write the skill as a Markdown artifact titled "SKILL.md", in this format:

\`\`\`markdown id="skill" title="SKILL.md"
---
name: short-name
description: What the skill does and when to use it, in one or two sentences. This is all that is seen before the skill is loaded, so name the tasks and words that should trigger it.
---

# Title

Instructions: the steps, rules, output format and examples, written to the assistant ("Do…", "Always…").
\`\`\`

Keep the instructions focused (under about 500 lines). If the skill needs long reference material, templates or scripts, say which files to add next to SKILL.md (e.g. references/guide.md, scripts/run.py) and write them as separate artifacts; the instructions should name them so they are read only when needed. Scripts are run in the code sandbox, never on the server.

Finish by telling the user to download SKILL.md (or zip it with its files) and import it in Settings → Skills → Import.

{{args}}`,
  },
];

/** Text of a skill file the model gets at most. */
const SKILL_FILE_CHARS = 60_000;

/** A skill the model can load: name, description and where it comes from. */
export interface AutoSkill {
  id: string;
  name: string;
  description: string;
}

export class SkillService {
  constructor(
    private readonly db: Database,
    private readonly storage?: Storage
  ) {}

  /** File paths per skill row. */
  private async filesOf(rowIds: string[]): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>();
    if (!rowIds.length) return out;
    const rows = await this.db.select({ skillId: skillFiles.skillId, path: skillFiles.path }).from(skillFiles).where(inArray(skillFiles.skillId, rowIds));
    for (const r of rows.sort((a, b) => a.path.localeCompare(b.path))) out.set(r.skillId, [...(out.get(r.skillId) ?? []), r.path]);
    return out;
  }

  /** The row of a skill the user may use: their own, else a shared one (built-in or the admin's). */
  private async rowFor(userId: string, command: string): Promise<PromptRow | null> {
    const rows = await this.db
      .select()
      .from(prompts)
      .where(and(eq(prompts.command, command), eq(prompts.mode, 'system'), or(isNull(prompts.ownerId), eq(prompts.ownerId, userId))));
    return rows.find((r) => r.ownerId === userId) ?? rows.find((r) => r.ownerId === null) ?? null;
  }

  /** Insert or refresh the built-in skills (idempotent). */
  async seedBuiltins(): Promise<void> {
    for (const s of [...builtinSkills(), ...WEB_BUILTIN_SKILLS]) {
      await this.db
        .insert(prompts)
        .values({ id: uuidv7(), ownerId: null, command: s.id, title: s.name, description: s.description, body: s.body, builtin: true })
        .onConflictDoUpdate({
          target: [prompts.ownerId, prompts.command],
          set: { title: s.name, description: s.description, body: s.body, builtin: true, updatedAt: new Date() },
        });
    }
  }

  /** Built-ins, then the user's own. */
  async list(userId: string): Promise<Skill[]> {
    const rows = await this.db
      .select()
      .from(prompts)
      .where(and(eq(prompts.mode, 'system'), or(isNull(prompts.ownerId), eq(prompts.ownerId, userId))))
      .orderBy(asc(prompts.builtin), asc(prompts.command));
    const files = await this.filesOf(rows.filter((r) => !r.builtin).map((r) => r.id));
    return rows.sort((a, b) => Number(b.builtin) - Number(a.builtin)).map((r) => toSkill(r, files.get(r.id)));
  }

  /** A skill the user may run: their own, else the built-in with that command. */
  async find(userId: string, command: string): Promise<Skill | null> {
    const row = await this.rowFor(userId, command);
    return row ? toSkill(row, (await this.filesOf([row.id])).get(row.id)) : null;
  }

  /**
   * Skills offered to the model by name and description (loaded with
   * load_skill when a task matches): the user's own and the admin's shared
   * ones that are set to load automatically and say what they're for.
   * Built-in slash commands aren't offered.
   */
  async autoSkills(userId: string): Promise<AutoSkill[]> {
    const rows = await this.db
      .select()
      .from(prompts)
      .where(and(eq(prompts.mode, 'system'), eq(prompts.builtin, false), eq(prompts.autoLoad, true), or(isNull(prompts.ownerId), eq(prompts.ownerId, userId))));
    const byCommand = new Map<string, PromptRow>();
    // The user's own wins over a shared one with the same command
    for (const r of rows.sort((a, b) => Number(a.ownerId === userId) - Number(b.ownerId === userId))) byCommand.set(r.command, r);
    return [...byCommand.values()]
      .filter((r) => r.description.trim())
      .sort((a, b) => a.command.localeCompare(b.command))
      .map((r) => ({ id: r.command, name: r.title, description: r.description }));
  }

  /** What load_skill returns: the instructions and the skill's files. */
  async loadForModel(userId: string, command: string): Promise<string> {
    const row = await this.rowFor(userId, command);
    if (!row) return JSON.stringify({ error: `No skill "${command}".` });
    const files = (await this.filesOf([row.id])).get(row.id) ?? [];
    return [
      `# Skill: ${row.title}`,
      row.body,
      ...(files.length
        ? [
            `## Files of this skill\n${files.map((f) => `- ${f}`).join('\n')}\n\nRead one with read_skill_file. Scripts don't run on the server; to use one, read it and run it with the code tool, which runs in a sandbox.`,
          ]
        : []),
    ].join('\n\n');
  }

  /** What read_skill_file returns: the file's text, or a note for binary files. */
  async readFileForModel(userId: string, command: string, path: string): Promise<string> {
    const row = await this.rowFor(userId, command);
    if (!row) return JSON.stringify({ error: `No skill "${command}".` });
    const [file] = await this.db.select().from(skillFiles).where(and(eq(skillFiles.skillId, row.id), eq(skillFiles.path, path.replace(/^\.?\//, ''))));
    if (!file || !this.storage) return JSON.stringify({ error: `The skill "${command}" has no file "${path}".` });
    const data = await this.storage.get(file.storageKey);
    if (!isTextFile(data)) return JSON.stringify({ error: `${path} is a binary file (${file.size} bytes); it can't be read as text.` });
    const text = data.toString('utf-8');
    return text.length > SKILL_FILE_CHARS ? `${text.slice(0, SKILL_FILE_CHARS)}\n\n[… cut at ${SKILL_FILE_CHARS} characters of ${text.length}]` : text;
  }

  /** Whether the skill loads by itself when a task matches. */
  async setAutoLoad(userId: string, command: string, autoLoad: boolean, asAdmin = false): Promise<Skill> {
    const [row] = await this.db
      .update(prompts)
      .set({ autoLoad, updatedAt: new Date() })
      .where(
        and(
          eq(prompts.command, command),
          eq(prompts.mode, 'system'),
          eq(prompts.builtin, false),
          asAdmin ? or(eq(prompts.ownerId, userId), isNull(prompts.ownerId)) : eq(prompts.ownerId, userId)
        )
      )
      .returning();
    if (!row) throw notFound('Skill');
    return toSkill(row);
  }

  /**
   * Import a skill package (.zip / .skill with a SKILL.md, or a bare .md).
   * `owner` null: a shared skill for everyone (admins). `replace` overwrites
   * a skill with the same command.
   */
  async importPackage(owner: string | null, upload: { name: string; data: Buffer }, replace = false): Promise<Skill> {
    let entries: SkillPackageFile[];
    if (/\.md$/i.test(upload.name)) {
      entries = [{ path: 'SKILL.md', data: new Uint8Array(upload.data) }];
    } else {
      try {
        inspectZip(upload.data, { maxUncompressedBytes: SKILL_PACKAGE_LIMITS.maxTotalBytes + 1024 * 1024, maxZipEntries: SKILL_PACKAGE_LIMITS.maxFiles + 50, maxCompressionRatio: 200 });
      } catch (err) {
        throw badRequest(err instanceof Error ? err.message.replace('document', 'package') : 'Not a valid zip file.', 'skill_package_invalid');
      }
      const zip = await JSZip.loadAsync(upload.data).catch(() => {
        throw badRequest('Not a valid zip file.', 'skill_package_invalid');
      });
      entries = [];
      for (const entry of Object.values(zip.files)) {
        if (entry.dir) continue;
        entries.push({ path: entry.name.replace(/\\/g, '/'), data: await entry.async('uint8array') });
      }
    }
    let pkg;
    try {
      pkg = readSkillPackage(entries);
    } catch (err) {
      throw badRequest(err instanceof Error ? err.message : String(err), 'skill_package_invalid');
    }
    const command = skillIdFrom(pkg.name);
    if (isBuiltinSkillId(command) || WEB_BUILTIN_SKILLS.some((b) => b.id === command)) throw conflict(`"${command}" is a built-in skill. Rename the skill in its SKILL.md.`, 'skill_builtin');
    if (pkg.files.length && !this.storage) throw badRequest('Skill files need storage.', 'skill_files_unavailable');

    const ownerCond = owner ? eq(prompts.ownerId, owner) : isNull(prompts.ownerId);
    const [existing] = await this.db.select().from(prompts).where(and(ownerCond, eq(prompts.command, command)));
    if (existing && (!replace || existing.mode !== 'system' || existing.builtin)) {
      throw conflict(`There is already a skill called /${command}.`, 'skill_exists');
    }
    const rowId = existing?.id ?? uuidv7();
    const oldFiles = existing ? await this.db.select().from(skillFiles).where(eq(skillFiles.skillId, rowId)) : [];
    // Files first (new keys), then the rows, then the old files go
    const stored: Array<{ path: string; size: number; storageKey: string }> = [];
    for (const f of pkg.files) {
      const storageKey = `skills/${rowId}/${uuidv7()}`;
      await this.storage!.put(storageKey, Buffer.from(f.data));
      stored.push({ path: f.path, size: f.data.byteLength, storageKey });
    }
    const row = await this.db.transaction(async (tx) => {
      const [saved] = existing
        ? await tx
            .update(prompts)
            .set({ title: pkg.name, description: pkg.description, body: pkg.body, updatedAt: new Date() })
            .where(eq(prompts.id, rowId))
            .returning()
        : await tx
            .insert(prompts)
            .values({ id: rowId, ownerId: owner, command, title: pkg.name, description: pkg.description, body: pkg.body, mode: 'system' })
            .returning();
      await tx.delete(skillFiles).where(eq(skillFiles.skillId, rowId));
      if (stored.length) await tx.insert(skillFiles).values(stored.map((f) => ({ id: uuidv7(), skillId: rowId, ...f })));
      return saved;
    });
    for (const f of oldFiles) await this.storage?.delete(f.storageKey).catch(() => {});
    return toSkill(row, stored.map((f) => f.path));
  }

  /** A skill as a package: SKILL.md and its files, zipped under a folder named after it. */
  async exportPackage(userId: string, command: string): Promise<{ name: string; data: Buffer }> {
    const row = await this.rowFor(userId, command);
    if (!row) throw notFound('Skill');
    const zip = new JSZip();
    const folder = zip.folder(row.command)!;
    folder.file('SKILL.md', skillManifest({ name: row.title, description: row.description, body: row.body }));
    if (this.storage) {
      for (const f of await this.db.select().from(skillFiles).where(eq(skillFiles.skillId, row.id))) {
        folder.file(f.path, await this.storage.get(f.storageKey));
      }
    }
    return { name: `${row.command}.zip`, data: await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }) };
  }

  /** The system prompt for `/command args`, or null when there's no such skill. */
  async resolve(userId: string, command: string, args: string): Promise<string | null> {
    const skill = await this.find(userId, command);
    return skill ? resolveSkillInvocation(skill.body, args) : null;
  }

  async create(userId: string, payload: SkillWritePayload): Promise<Skill> {
    try {
      validateSkillId(payload.id);
    } catch (err) {
      throw badRequest(err instanceof Error ? err.message : String(err), 'invalid_skill_id');
    }
    if (isBuiltinSkillId(payload.id)) {
      throw conflict(`"${payload.id}" is a built-in skill. Choose another name.`, 'skill_builtin');
    }
    const [existing] = await this.db
      .select({ id: prompts.id })
      .from(prompts)
      .where(and(eq(prompts.ownerId, userId), eq(prompts.command, payload.id)));
    if (existing) throw conflict(`You already have a skill called /${payload.id}.`, 'skill_exists');
    const [row] = await this.db
      .insert(prompts)
      .values({
        id: uuidv7(),
        ownerId: userId,
        command: payload.id,
        title: payload.name,
        description: payload.description,
        body: payload.body,
        mode: 'system',
      })
      .returning();
    return toSkill(row);
  }

  async update(userId: string, payload: SkillWritePayload): Promise<Skill> {
    const [row] = await this.db
      .update(prompts)
      .set({ title: payload.name, description: payload.description, body: payload.body, updatedAt: new Date() })
      .where(and(eq(prompts.ownerId, userId), eq(prompts.command, payload.id)))
      .returning();
    if (!row) throw notFound('Skill');
    return toSkill(row);
  }

  async delete(userId: string, command: string, asAdmin = false): Promise<void> {
    const [target] = await this.db
      .select({ id: prompts.id })
      .from(prompts)
      .where(
        and(
          eq(prompts.command, command),
          eq(prompts.builtin, false),
          asAdmin ? or(eq(prompts.ownerId, userId), isNull(prompts.ownerId)) : eq(prompts.ownerId, userId)
        )
      )
      .orderBy(asc(prompts.ownerId));
    const files = target ? await this.db.select().from(skillFiles).where(eq(skillFiles.skillId, target.id)) : [];
    const deleted = target ? await this.db.delete(prompts).where(eq(prompts.id, target.id)).returning({ id: prompts.id }) : [];
    for (const f of files) await this.storage?.delete(f.storageKey).catch(() => {});
    if (deleted.length === 0) {
      throw isBuiltinSkillId(command) ? conflict('Built-in skills cannot be deleted.', 'skill_builtin') : notFound('Skill');
    }
  }
}
