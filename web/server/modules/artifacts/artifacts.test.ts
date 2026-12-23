/**
 * The artifacts gallery, publishing an artifact to a link (opened signed
 * out, refreshed on republish, unpublished), the admin's setting, and
 * remixing into a new chat.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { chatFixture, type ChatFixture } from '../../test/chat-fixture';
import { TestClient } from '../../test/client';

let f: ChatFixture | undefined;
afterEach(async () => {
  await f?.close();
  f = undefined;
});

const page = (title: string, body: string) => ['```html id="page" title="' + title + '"', `<html><body><h1>${body}</h1></body></html>`, '```'].join('\n');

async function chatWith(fx: ChatFixture, client: TestClient, ...replies: string[]) {
  const chatId = await fx.newChat(client);
  let parentId: string | null = null;
  for (const text of replies) {
    fx.mock.push({ text: [text] });
    const res = await client.post(`/api/chats/${chatId}/completions`, { parentId, modelIds: ['mock/gpt-test'], content: 'Make it' });
    expect(res.statusCode, res.body).toBe(202);
    await fx.readRun(client, res.json().runId);
    const chat = (await client.get(`/api/chats/${chatId}`)).json().chat;
    parentId = chat.currentLeafId;
  }
  await fx.app.ctx.jobs.idle();
  return chatId;
}

describe('artifacts', () => {
  it('lists every artifact once, at its latest version, and finds them by title', async () => {
    f = await chatFixture();
    const fx = f;
    const chatId = await chatWith(fx, fx.admin, page('Pricing', 'v1'), page('Pricing', 'v2'));
    await chatWith(fx, fx.admin, '```mermaid title="Flow"\ngraph TD; A-->B\n```');
    const { artifacts } = (await fx.admin.get('/api/artifacts')).json();
    expect(artifacts.map((a: any) => [a.title, a.kind, a.versions])).toEqual([
      ['Flow', 'mermaid', 1],
      ['Pricing', 'html', 2],
    ]);
    expect((await fx.admin.get('/api/artifacts?q=pric')).json().artifacts).toHaveLength(1);
    expect((await fx.admin.get('/api/artifacts?kind=mermaid')).json().artifacts).toHaveLength(1);
    const one = await fx.admin.get(`/api/artifacts/item?chatId=${chatId}&key=${encodeURIComponent('id:page')}`);
    expect(one.json().artifact.code).toContain('v2');
  });

  it('publishes to a link anyone can open, refreshes it, and unpublishes', async () => {
    f = await chatFixture();
    const fx = f;
    const chatId = await chatWith(fx, fx.admin, page('Pricing', 'v1'));
    const pub = await fx.admin.post('/api/artifacts/publish', { chatId, key: 'id:page' });
    expect(pub.statusCode, pub.body).toBe(200);
    const { token } = pub.json();

    const anon = new TestClient(fx.app);
    const open = await anon.get(`/api/published/${token}`);
    expect(open.statusCode, open.body).toBe(200);
    expect(open.json().artifact).toMatchObject({ kind: 'html', title: 'Pricing' });
    expect(open.json().artifact.code).toContain('v1');
    expect((await fx.admin.get('/api/artifacts')).json().artifacts[0].token).toBe(token);

    // A new version, published again: same link, new code
    fx.mock.push({ text: [page('Pricing', 'v2')] });
    const chat = (await fx.admin.get(`/api/chats/${chatId}`)).json().chat;
    const run = await fx.admin.post(`/api/chats/${chatId}/completions`, { parentId: chat.currentLeafId, modelIds: ['mock/gpt-test'], content: 'v2' });
    await fx.readRun(fx.admin, run.json().runId);
    expect((await fx.admin.post('/api/artifacts/publish', { chatId, key: 'id:page' })).json().token).toBe(token);
    expect((await anon.get(`/api/published/${token}`)).json().artifact.code).toContain('v2');

    // Only the owner unpublishes
    const other = await fx.newUser('other@example.com');
    expect((await other.delete(`/api/artifacts/published/${token}`)).statusCode).toBe(404);
    expect((await fx.admin.delete(`/api/artifacts/published/${token}`)).statusCode).toBe(200);
    expect((await anon.get(`/api/published/${token}`)).statusCode).toBe(404);
  });

  it("follows the admin's setting: signed-in users only, or off", async () => {
    f = await chatFixture();
    const fx = f;
    const chatId = await chatWith(fx, fx.admin, page('Pricing', 'v1'));
    const { token } = (await fx.admin.post('/api/artifacts/publish', { chatId, key: 'id:page' })).json();
    expect((await fx.admin.patch('/api/admin/settings/artifacts', { publish: 'org' })).statusCode).toBe(200);
    expect((await new TestClient(fx.app).get(`/api/published/${token}`)).statusCode).toBe(404);
    const other = await fx.newUser('other@example.com');
    expect((await other.get(`/api/published/${token}`)).statusCode).toBe(200);
    await fx.admin.patch('/api/admin/settings/artifacts', { publish: 'off' });
    expect((await other.get(`/api/published/${token}`)).statusCode).toBe(404);
    expect((await fx.admin.post('/api/artifacts/publish', { chatId, key: 'id:page' })).json().error.code).toBe('artifacts_publish_off');
  });

  it('remixes a published artifact into a new chat of the viewer', async () => {
    f = await chatFixture();
    const fx = f;
    const chatId = await chatWith(fx, fx.admin, page('Pricing', 'v1'));
    const { token } = (await fx.admin.post('/api/artifacts/publish', { chatId, key: 'id:page' })).json();
    const other = await fx.newUser('other@example.com');
    const remix = await other.post(`/api/published/${token}/remix`, {});
    expect(remix.statusCode, remix.body).toBe(201);
    const chat = (await other.get(`/api/chats/${remix.json().chatId}`)).json().chat;
    expect(chat.title).toBe('Pricing (remix)');
    const reply = chat.messages.find((m: any) => m.role === 'assistant');
    expect(reply.parts[0].text).toContain('```html id="page" title="Pricing"\n<html><body><h1>v1</h1>');
    // It's an artifact of their chat now
    expect((await other.get('/api/artifacts')).json().artifacts.map((a: any) => a.title)).toEqual(['Pricing']);
    expect([401, 403]).toContain((await new TestClient(fx.app).post(`/api/published/${token}/remix`, {})).statusCode);
  });
});
