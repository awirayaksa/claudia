/**
 * Attachment previews: a PDF's pages as images, a document's extracted text
 * with how to lay it out, nothing for other people's files.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { chatFixture, type ChatFixture } from '../../test/chat-fixture';
import { pdfPages, xlsxWith } from '../../test/documents';

let f: ChatFixture | undefined;
afterEach(async () => {
  await f?.close();
  f = undefined;
});

describe('attachment previews', () => {
  it('shows a PDF as page images and its text', async () => {
    f = await chatFixture();
    const file = (await f.admin.upload('report.pdf', pdfPages(['First page', 'Second page']), 'application/pdf')).json().file;
    const res = await f.admin.get(`/api/files/${file.id}/preview`);
    expect(res.statusCode, res.body).toBe(200);
    const { preview } = res.json();
    expect(preview).toMatchObject({ kind: 'pdf', totalPages: 2, pages: [`/api/files/${file.id}/pages/1`, `/api/files/${file.id}/pages/2`] });
    expect(preview.text).toContain('First page');

    const page = await f.admin.get(preview.pages[1]);
    expect(page.statusCode).toBe(200);
    expect(page.headers['content-type']).toBe('image/jpeg');
    expect(page.headers['content-security-policy']).toBe('sandbox');
    expect(page.rawPayload.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
    expect((await f.admin.get(`/api/files/${file.id}/pages/3`)).statusCode).toBe(404);
  });

  it('lays out text, Markdown, CSV and spreadsheets', async () => {
    f = await chatFixture();
    const fx = f;
    const preview = async (name: string, data: Buffer | string, mime: string) => {
      const file = (await fx.admin.upload(name, data, mime)).json().file;
      return (await fx.admin.get(`/api/files/${file.id}/preview`)).json().preview;
    };
    expect(await preview('notes.txt', 'plain notes', 'text/plain')).toEqual({ kind: 'text', text: 'plain notes', format: 'plain' });
    expect((await preview('readme.md', '# Title', 'text/markdown')).format).toBe('markdown');
    expect((await preview('data.csv', 'a,b\n1,2', 'text/csv')).format).toBe('csv');
    const sheet = await preview('stock.xlsx', xlsxWith('Stock', [['item', 'qty'], ['pear', 4]]), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(sheet.format).toBe('sheets');
    expect(sheet.text).toContain('--- Sheet: Stock ---');
  });

  it("keeps previews to the file's owner", async () => {
    f = await chatFixture();
    const file = (await f.admin.upload('notes.txt', 'secret', 'text/plain')).json().file;
    const other = await f.newUser('other@example.com');
    expect((await other.get(`/api/files/${file.id}/preview`)).statusCode).toBe(404);
    expect((await other.get(`/api/files/${file.id}/pages/1`)).statusCode).toBe(404);
  });
});
