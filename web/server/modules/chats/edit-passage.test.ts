/**
 * Edit in place: a passage selected in a reply is rewritten as told, saved
 * as a new version of the reply (so switching back undoes it), and the rest
 * of the reply (code, lists) is left exactly as it was.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { chatFixture, type ChatFixture } from '../../test/chat-fixture';

let f: ChatFixture | undefined;
afterEach(async () => {
  await f?.close();
  f = undefined;
});

const REPLY = ['Here is the plan.', '', 'We ship **the beta** in March and then GA.', '', '- Step one', '- Step two', '', '```js', 'const a = 1;', '```'].join('\n');

async function replied(fx: ChatFixture) {
  fx.mock.push({ text: [REPLY] });
  const chatId = await fx.newChat(fx.admin);
  const res = await fx.admin.post(`/api/chats/${chatId}/completions`, { parentId: null, modelIds: ['mock/gpt-test'], content: 'Plan the launch' });
  expect(res.statusCode, res.body).toBe(202);
  await fx.readRun(fx.admin, res.json().runId);
  // Background jobs (titles) take their completions first
  await fx.app.ctx.jobs.idle();
  const chat = (await fx.admin.get(`/api/chats/${chatId}`)).json().chat;
  const reply = chat.messages.find((n: any) => n.role === 'assistant');
  return { chatId, reply };
}

const textOf = (node: any) => node.parts.filter((p: any) => p.type === 'text').map((p: any) => p.text).join('');

describe('editing a passage in place', () => {
  it('rewrites only the passage, as a new version made current', async () => {
    f = await chatFixture();
    const fx = f;
    const { chatId, reply } = await replied(fx);
    fx.mock.completions.push({ content: '"the private beta"' });
    const before = fx.mock.requests.length;
    const res = await fx.admin.post(`/api/chats/${chatId}/messages/${reply.id}/edit-passage`, {
      selected: 'the beta',
      before: 'We ship ',
      instruction: 'Say it is private',
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().passage).toBe('the private beta');

    // The model got the whole reply, the passage as written, and the instruction
    const prompt = fx.mock.requests.slice(before).find((r) => !r.stream)!.messages.at(-1).content as string;
    expect(prompt).toContain('<passage>\nthe beta\n</passage>');
    expect(prompt).toContain('const a = 1;');
    expect(prompt).toContain('Instruction: Say it is private');

    const chat = (await fx.admin.get(`/api/chats/${chatId}`)).json().chat;
    const edited = chat.messages.find((n: any) => n.id === res.json().messageId);
    expect(edited.parentId).toBe(reply.parentId);
    expect(chat.currentLeafId).toBe(edited.id);
    expect(textOf(edited)).toBe(REPLY.replace('**the beta**', '**the private beta**'));
    // The original is still there: switching back undoes the edit
    expect(textOf(chat.messages.find((n: any) => n.id === reply.id))).toBe(REPLY);
    const back = await fx.admin.patch(`/api/chats/${chatId}`, { currentLeafId: reply.id });
    expect(back.statusCode).toBe(200);
  });

  it('maps a selection across lines and markup, and refuses what it cannot find', async () => {
    f = await chatFixture();
    const fx = f;
    const { chatId, reply } = await replied(fx);
    fx.mock.completions.push({ content: 'Step 1\n- Step 2' });
    const res = await fx.admin.post(`/api/chats/${chatId}/messages/${reply.id}/edit-passage`, { selected: 'Step one\nStep two', instruction: 'Use digits' });
    expect(res.statusCode, res.body).toBe(200);
    const chat = (await fx.admin.get(`/api/chats/${chatId}`)).json().chat;
    expect(textOf(chat.messages.find((n: any) => n.id === res.json().messageId))).toContain('- Step 1\n- Step 2\n\n```js\nconst a = 1;\n```');

    const missing = await fx.admin.post(`/api/chats/${chatId}/messages/${reply.id}/edit-passage`, { selected: 'not in the reply', instruction: 'x' });
    expect(missing.statusCode).toBe(400);
    expect(missing.json().error.code).toBe('passage_not_found');
    // Someone else's chat
    const other = await fx.newUser('other@example.com');
    const theirs = await other.post(`/api/chats/${chatId}/messages/${reply.id}/edit-passage`, { selected: 'the beta', instruction: 'x' });
    expect(theirs.statusCode).toBe(404);
  });
});
