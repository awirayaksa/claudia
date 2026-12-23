/**
 * PDFs for models that read pictures: the text and the first pages as
 * images (rendered once and kept); scans too. Connections whose models
 * can't read images get the text, and the user is told.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { chatFixture, type ChatFixture } from '../test/chat-fixture';
import { pdfPages } from '../test/documents';
import { eq } from 'drizzle-orm';
import { files } from '../db/schema';

let f: ChatFixture | undefined;
afterEach(async () => {
  await f?.close();
  f = undefined;
});

async function ask(fx: ChatFixture, fileId: string) {
  fx.mock.push({ text: ['Seen.'] });
  const chat = await fx.newChat(fx.admin);
  const res = await fx.admin.post(`/api/chats/${chat}/completions`, { parentId: null, modelIds: ['mock/gpt-test'], content: 'What does the chart show?', fileIds: [fileId] });
  expect(res.statusCode, res.body).toBe(202);
  const events = await fx.readRun(fx.admin, res.json().runId);
  const user = fx.mock.requests.filter((r) => r.stream).at(-1).messages.at(-1);
  return { events, user };
}

describe('PDF pages for models that read pictures', () => {
  it('sends the text and the pages as images, rendered once', async () => {
    f = await chatFixture();
    const fx = f;
    const file = (await fx.admin.upload('report.pdf', pdfPages(['Revenue by quarter', 'Second page']), 'application/pdf')).json().file;

    const { user } = await ask(fx, file.id);
    expect(Array.isArray(user.content)).toBe(true);
    const text = user.content.find((p: any) => p.type === 'text').text;
    expect(text).toContain('Revenue by quarter');
    expect(text).toContain('Its 2 pages follow as images.');
    const images = user.content.filter((p: any) => p.type === 'image_url');
    expect(images).toHaveLength(2);
    expect(images[0].image_url.url).toMatch(/^data:image\/jpeg;base64,\/9j\//);

    // Kept next to the file: the next send reads the stored pages
    const [row] = await fx.db.db.select().from(files).where(eq(files.id, file.id));
    expect(JSON.parse((await fx.app.ctx.storage.get(`${row.storageKey}.pages.json`)).toString())).toEqual({ count: 2, total: 2 });
    const again = await ask(fx, file.id);
    expect(again.user.content.filter((p: any) => p.type === 'image_url')[0].image_url.url).toBe(images[0].image_url.url);
  });

  it('reads a scan (no text layer) from its page image', async () => {
    f = await chatFixture();
    const scan = (await f.admin.upload('scan.pdf', pdfPages(['']), 'application/pdf')).json().file;
    const { user } = await ask(f, scan.id);
    expect(user.content.find((p: any) => p.type === 'text').text).toContain('No text layer');
    expect(user.content.filter((p: any) => p.type === 'image_url')).toHaveLength(1);
  });

  it("gives models that can't read images the text, and says so", async () => {
    f = await chatFixture();
    const fx = f;
    const [conn] = (await fx.admin.get('/api/admin/connections')).json().connections;
    const patched = await fx.admin.patch(`/api/admin/connections/${conn.id}`, { quirks: { ...conn.quirks, noVision: true } });
    expect(patched.statusCode, patched.body).toBe(200);
    const file = (await fx.admin.upload('report.pdf', pdfPages(['Revenue by quarter']), 'application/pdf')).json().file;
    const { user, events } = await ask(fx, file.id);
    expect(typeof user.content).toBe('string');
    expect(user.content).toContain('Revenue by quarter');
    const notice = events.find((e) => e.event.type === 'run.notice' && (e.event as any).code === 'pdf_text_only');
    expect((notice!.event as any).message).toContain("can't read images");
  });
});
