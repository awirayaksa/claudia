/**
 * MCP resources and prompts from the composer: a switched-on server's
 * catalog, a resource attached as a file, a prompt run with arguments.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { chatFixture, type ChatFixture } from '../test/chat-fixture';
import { startMockMcp, type MockMcp } from '../test/mock-mcp';
import { resourceFileName } from './routes';

let f: ChatFixture | undefined;
let mcp: MockMcp | undefined;
afterEach(async () => {
  await f?.close();
  await mcp?.close();
  f = undefined;
  mcp = undefined;
});

describe('MCP resources and prompts in the composer', () => {
  it('lists, attaches and runs them for servers the user has on', async () => {
    f = await chatFixture();
    mcp = await startMockMcp();
    const fx = f;
    const server = (await fx.admin.post('/api/admin/mcp-servers', { name: 'Docs', transport: 'streamable-http', url: mcp.url })).json().server;
    const id = server.id;

    const catalog = (await fx.admin.get(`/api/mcp/servers/${id}/catalog`)).json();
    expect(catalog.resources).toEqual([expect.objectContaining({ uri: 'docs://style-guide.md', name: 'Style guide', mimeType: 'text/markdown' })]);
    expect(catalog.prompts).toEqual([
      expect.objectContaining({
        name: 'review',
        arguments: expect.arrayContaining([expect.objectContaining({ name: 'language', required: true }), expect.objectContaining({ name: 'focus', required: false })]),
      }),
    ]);

    // A resource becomes the user's file, sent like an upload
    const read = await fx.admin.post(`/api/mcp/servers/${id}/resources/read`, { uri: 'docs://style-guide.md', name: 'Style guide' });
    expect(read.statusCode, read.body).toBe(200);
    const [file] = read.json().files;
    expect(file).toMatchObject({ type: 'file', name: 'style-guide.md', mime: 'text/markdown' });
    fx.mock.push({ text: ['Noted.'] });
    const chat = await fx.newChat(fx.admin);
    const run = await fx.admin.post(`/api/chats/${chat}/completions`, { parentId: null, modelIds: ['mock/gpt-test'], content: 'Follow this', fileIds: [file.fileId] });
    await fx.readRun(fx.admin, run.json().runId);
    expect(JSON.stringify(fx.mock.requests.filter((r) => r.stream).at(-1).messages)).toContain('Use the Oxford comma.');

    // A prompt fills the message box; what it embeds comes as files
    const prompt = await fx.admin.post(`/api/mcp/servers/${id}/prompts/get`, { name: 'review', arguments: { language: 'Go', focus: 'errors' } });
    expect(prompt.statusCode, prompt.body).toBe(200);
    expect(prompt.json().text).toBe('Review this Go code, focusing on errors.');
    expect(prompt.json().files).toEqual([expect.objectContaining({ name: 'checklist.md' })]);

    // Switched off for this user: not available
    await fx.admin.post(`/api/mcp/servers/${id}/disable`);
    expect((await fx.admin.get(`/api/mcp/servers/${id}/catalog`)).statusCode).toBe(404);
    expect((await fx.admin.get('/api/mcp/servers/not-a-server/catalog')).statusCode).toBe(404);
  });

  it('names resource files sensibly', () => {
    expect(resourceFileName('docs://a/b/guide.md', 'x', 'text/markdown', false)).toBe('guide.md');
    expect(resourceFileName('db://tables/users', 'x', 'application/json', false)).toBe('users.json');
    expect(resourceFileName(undefined, 'Report: Q3', 'text/plain', false)).toBe('Report_ Q3.txt');
    expect(resourceFileName('img://logo', 'x', 'image/png', true)).toBe('logo.png');
  });
});
