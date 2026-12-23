/** Skill packages (#39): import/export, sharing, and progressive disclosure through load_skill. */
import { describe, it, expect, afterEach } from 'vitest';
import JSZip from 'jszip';
import { chatFixture, type ChatFixture } from '../../test/chat-fixture';

let f: ChatFixture | undefined;
afterEach(async () => {
  await f?.close();
  f = undefined;
});

const SKILL_MD = `---
name: pdf-forms
description: >
  Fill in PDF forms. Use when the user asks to fill, complete or
  sign a PDF form.
---

# PDF forms
1. Read reference/fields.md for the field rules.
2. Run scripts/fill.py in the code tool.`;

async function packageZip(files: Record<string, string | Uint8Array>): Promise<Buffer> {
  const zip = new JSZip();
  for (const [path, data] of Object.entries(files)) zip.file(path, data);
  return zip.generateAsync({ type: 'nodebuffer' });
}

const call = (name: string, args: object, id = 'call_1') => ({ toolCalls: [{ id, name, arguments: JSON.stringify(args) }] });

describe('skill packages', () => {
  it('imports a zip with files, exports it back, and keeps it private', async () => {
    f = await chatFixture();
    const zip = await packageZip({
      'pdf-forms/SKILL.md': SKILL_MD,
      'pdf-forms/reference/fields.md': 'Dates are DD/MM/YYYY.',
      'pdf-forms/scripts/fill.py': 'print("filled")',
      'pdf-forms/assets/logo.png': new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 1]),
    });
    const res = await f.admin.upload('pdf-forms.skill', zip, 'application/zip', '/api/skills/import');
    expect(res.statusCode).toBe(201);
    expect(res.json().skill).toMatchObject({
      id: 'pdf-forms',
      name: 'pdf-forms',
      description: 'Fill in PDF forms. Use when the user asks to fill, complete or sign a PDF form.',
      autoLoad: true,
      files: ['assets/logo.png', 'reference/fields.md', 'scripts/fill.py'],
    });
    // Importing again needs replace
    expect((await f.admin.upload('pdf-forms.zip', zip, 'application/zip', '/api/skills/import')).json().error.code).toBe('skill_exists');
    const replaced = await f.admin.upload('pdf-forms.zip', await packageZip({ 'SKILL.md': SKILL_MD }), 'application/zip', '/api/skills/import?replace=1');
    expect(replaced.statusCode).toBe(201);
    expect(replaced.json().skill.files).toBeUndefined();
    await f.admin.upload('pdf-forms.zip', zip, 'application/zip', '/api/skills/import?replace=1');

    const exported = await f.admin.get('/api/skills/pdf-forms/export');
    expect(exported.headers['content-type']).toBe('application/zip');
    const back = await JSZip.loadAsync(exported.rawPayload);
    expect(Object.keys(back.files).filter((k) => !back.files[k].dir).sort()).toEqual([
      'pdf-forms/SKILL.md',
      'pdf-forms/assets/logo.png',
      'pdf-forms/reference/fields.md',
      'pdf-forms/scripts/fill.py',
    ]);
    expect(await back.file('pdf-forms/SKILL.md')!.async('string')).toContain('name: pdf-forms');

    // A bare .md works too; a package without SKILL.md doesn't
    expect((await f.admin.upload('notes.md', '---\nname: Meeting notes\ndescription: d\n---\nWrite notes.', 'text/markdown', '/api/skills/import')).json().skill.id).toBe('meeting-notes');
    expect((await f.admin.upload('x.zip', await packageZip({ 'a.txt': 'x' }), 'application/zip', '/api/skills/import')).json().error.code).toBe('skill_package_invalid');
    expect((await f.admin.upload('x.zip', 'not a zip', 'application/zip', '/api/skills/import')).json().error.code).toBe('skill_package_invalid');

    const bob = await f.newUser('bob@example.com');
    expect((await bob.get('/api/skills/pdf-forms/export')).statusCode).toBe(404);
    expect((await bob.upload('p.zip', zip, 'application/zip', '/api/skills/import?shared=1')).statusCode).toBe(403);
  });

  it('offers skills by description and loads their instructions and files on demand', async () => {
    f = await chatFixture();
    const fx = f;
    await fx.admin.patch('/api/admin/settings/tasks', { generateTitles: false, generateFollowUps: false, titleModel: null });
    await fx.admin.upload(
      'pdf-forms.zip',
      await packageZip({ 'SKILL.md': SKILL_MD, 'reference/fields.md': 'Dates are DD/MM/YYYY.', 'assets/logo.png': new Uint8Array([0x89, 0, 1]) }),
      'application/zip',
      '/api/skills/import'
    );
    const chatId = await fx.newChat(fx.admin);
    fx.mock.push(
      call('load_skill', { name: 'pdf-forms' }),
      call('read_skill_file', { name: 'pdf-forms', path: 'reference/fields.md' }, 'call_2'),
      call('read_skill_file', { name: 'pdf-forms', path: 'assets/logo.png' }, 'call_3'),
      { text: ['Filled.'] }
    );
    const res = await fx.admin.post(`/api/chats/${chatId}/completions`, { parentId: null, modelIds: ['mock/gpt-test'], content: 'Fill this PDF form' });
    const events = await fx.readRun(fx.admin, res.json().runId);
    const first = fx.mock.requests.filter((r) => r.stream)[0];
    const skillsPrompt = first.messages.find((m: any) => m.role === 'system' && m.content.startsWith('## Skills'));
    expect(skillsPrompt.content).toContain('- pdf-forms: Fill in PDF forms.');
    // Only the description up front, not the instructions
    expect(JSON.stringify(first.messages)).not.toContain('scripts/fill.py');
    expect(first.tools.map((t: any) => t.function.name)).toEqual(expect.arrayContaining(['load_skill', 'read_skill_file']));

    const results = events.filter((e) => e.event.type === 'tool.result').map((e) => (e.event as any).part);
    expect(results[0].content).toContain('# Skill: pdf-forms');
    expect(results[0].content).toContain('Run scripts/fill.py in the code tool.');
    expect(results[0].content).toContain('- reference/fields.md');
    expect(results[1].content).toBe('Dates are DD/MM/YYYY.');
    expect(results[2]).toMatchObject({ isError: true });
    expect(results[2].content).toContain('binary');

    // Bob can't load Alice's skill; turned off, it isn't offered
    const bob = await fx.newUser('bob@example.com');
    const bobChat = await fx.newChat(bob);
    fx.mock.push(call('load_skill', { name: 'pdf-forms' }), { text: ['ok'] });
    const bobRun = await bob.post(`/api/chats/${bobChat}/completions`, { parentId: null, modelIds: ['mock/gpt-test'], content: 'Fill a PDF form' });
    const bobEvents = await fx.readRun(bob, bobRun.json().runId);
    expect(fx.mock.requests.filter((r) => r.stream).at(-2).tools?.some((t: any) => t.function.name === 'load_skill') ?? false).toBe(false);
    expect(bobEvents.some((e) => e.event.type === 'tool.result' && (e.event as any).part.content.includes('Skill: pdf-forms'))).toBe(false);

    expect((await fx.admin.patch('/api/skills/pdf-forms', { autoLoad: false })).json().skill.autoLoad).toBe(false);
    fx.mock.push({ text: ['ok'] });
    await fx.readRun(fx.admin, (await fx.admin.post(`/api/chats/${chatId}/completions`, { parentId: null, modelIds: ['mock/gpt-test'], content: 'again' })).json().runId);
    expect(JSON.stringify(fx.mock.requests.filter((r) => r.stream).at(-1).messages)).not.toContain('## Skills');
  });

  it('lets admins share a skill with everyone, which a user’s own skill overrides', async () => {
    f = await chatFixture();
    const fx = f;
    const shared = await fx.admin.upload('brand.md', '---\nname: brand-voice\ndescription: Write in the company voice.\n---\nUse short sentences.', 'text/markdown', '/api/skills/import?shared=1');
    expect(shared.json().skill).toMatchObject({ id: 'brand-voice', shared: true });
    const bob = await fx.newUser('bob@example.com');
    expect((await bob.get('/api/skills')).json().skills.find((s: any) => s.id === 'brand-voice')).toMatchObject({ shared: true });
    // Bob can't change or delete it, but can export it and keep his own with the same name
    expect((await bob.delete('/api/skills/brand-voice')).statusCode).toBe(404);
    expect((await bob.patch('/api/skills/brand-voice', { autoLoad: false })).statusCode).toBe(404);
    expect((await bob.get('/api/skills/brand-voice/export')).statusCode).toBe(200);
    await bob.upload('mine.md', '---\nname: brand-voice\ndescription: Bob voice.\n---\nBe playful.', 'text/markdown', '/api/skills/import');
    expect((await bob.get('/api/skills/brand-voice')).json().skill).toMatchObject({ body: 'Be playful.' });

    // Built-in skill creator, as a slash command
    expect((await bob.get('/api/skills')).json().skills.find((s: any) => s.id === 'skill-creator')).toMatchObject({ builtin: true });

    expect((await fx.admin.delete('/api/skills/brand-voice')).statusCode).toBe(200);
    expect((await bob.get('/api/skills/brand-voice')).json().skill.body).toBe('Be playful.');
  });
});
