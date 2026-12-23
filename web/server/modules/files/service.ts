import { createHash } from 'node:crypto';
import { and, desc, eq, inArray } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import type { Database } from '../../db/client';
import { files } from '../../db/schema';
import { notFound } from '../../lib/errors';
import { uuidv7 } from '../../lib/ids';
import type { Storage } from '../../storage/local';
import type { ExtractPool } from '../../extract/pool';
import type { FileView } from '../../../shared/files';
import type { ResolvedFile } from '../../../../src/services/chat/message-builder';

export type FileRow = typeof files.$inferSelect;

/** Images the model may see, recognised by their first bytes (not the claimed type). */
const IMAGE_SIGNATURES: Array<{ mime: string; test: (b: Buffer) => boolean }> = [
  { mime: 'image/png', test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: 'image/jpeg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: 'image/gif', test: (b) => b.subarray(0, 6).toString('latin1') === 'GIF87a' || b.subarray(0, 6).toString('latin1') === 'GIF89a' },
  { mime: 'image/webp', test: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' },
];

export function sniffImage(data: Buffer): string | null {
  return IMAGE_SIGNATURES.find((s) => s.test(data))?.mime ?? null;
}

/** Images sent to the model inline are capped at this size. */
const MAX_INLINE_IMAGE_BYTES = 8 * 1024 * 1024;
/** A PDF's pages sent as images to models that read pictures: at most this many, this wide. */
export const MAX_PDF_PAGES = 20;
const PDF_PAGE_WIDTH = 1024;
const pageKey = (row: { storageKey: string }, n: number) => `${row.storageKey}.page-${n}.jpg`;
/** Text shown in a preview at most (the model's limit is separate). */
const PREVIEW_TEXT_CHARS = 500_000;

/** An attachment preview as the server sends it (PDF pages are fetched one by one). */
export type FilePreviewView =
  | { kind: 'pdf'; pageCount: number; totalPages: number; text?: string }
  | { kind: 'text'; text: string; format: 'plain' | 'markdown' | 'csv' | 'sheets'; truncated?: boolean };

export class FileService {
  constructor(
    private readonly deps: { db: Database; storage: Storage; extract: ExtractPool; log: FastifyBaseLogger }
  ) {}

  toView(f: FileRow): FileView {
    return {
      id: f.id,
      name: f.name,
      mime: f.mime,
      size: f.size,
      status: f.status,
      error: f.error,
      hasText: !!f.extractedTextKey,
      textTruncated: f.textTruncated,
      createdAt: f.createdAt.toISOString(),
    };
  }

  /** Store an upload and extract its text (documents) before returning. */
  async ingest(userId: string, input: { name: string; mime: string; data: Buffer }): Promise<FileRow> {
    const { db, storage, extract } = this.deps;
    const id = uuidv7();
    const storageKey = `files/${userId}/${id}`;
    const image = sniffImage(input.data);
    const mime = image ?? (input.mime || 'application/octet-stream');
    await storage.put(storageKey, input.data);
    await db.insert(files).values({
      id,
      userId,
      name: input.name.slice(0, 255) || 'file',
      mime,
      size: input.data.byteLength,
      sha256: createHash('sha256').update(input.data).digest('hex'),
      storageKey,
      status: image ? 'ready' : 'processing',
    });

    if (!image) {
      try {
        const doc = await extract.documentText(input.data, input.name, mime);
        if (!doc) {
          await this.update(id, {
            status: 'failed',
            error: "This file type can't be read. Attach PDF, Word, Excel, PowerPoint, text or image files.",
          });
        } else {
          const textKey = `${storageKey}.txt`;
          await storage.put(textKey, Buffer.from(doc.text, 'utf-8'));
          await this.update(id, { status: 'ready', extractedTextKey: textKey, textTruncated: doc.truncated });
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.deps.log.warn({ fileId: id, err: message }, 'extraction failed');
        await this.update(id, { status: 'failed', error: message });
      }
    }
    const [row] = await db.select().from(files).where(eq(files.id, id));
    return row;
  }

  private async update(id: string, patch: Partial<FileRow>): Promise<void> {
    await this.deps.db.update(files).set(patch).where(eq(files.id, id));
  }

  async getOwned(userId: string, id: string): Promise<FileRow> {
    const [row] = await this.deps.db.select().from(files).where(and(eq(files.id, id), eq(files.userId, userId)));
    if (!row) throw notFound('File');
    return row;
  }

  /** A file's bytes as uploaded. */
  async content(row: FileRow): Promise<Buffer> {
    return this.deps.storage.get(row.storageKey);
  }

  async listOwned(userId: string, limit = 100): Promise<FileRow[]> {
    return this.deps.db.select().from(files).where(eq(files.userId, userId)).orderBy(desc(files.createdAt)).limit(limit);
  }

  /** The user's files among `ids` (others are silently left out). */
  async ownedByIds(userId: string, ids: string[]): Promise<FileRow[]> {
    if (ids.length === 0) return [];
    return this.deps.db.select().from(files).where(and(eq(files.userId, userId), inArray(files.id, ids)));
  }

  async delete(userId: string, id: string): Promise<void> {
    const row = await this.getOwned(userId, id);
    await this.deps.db.delete(files).where(eq(files.id, id));
    await this.deps.storage.delete(row.storageKey);
    if (row.extractedTextKey) await this.deps.storage.delete(row.extractedTextKey);
    // Rendered PDF pages, if any
    if (row.mime === 'application/pdf') {
      for (let n = 1; n <= MAX_PDF_PAGES; n++) await this.deps.storage.delete(pageKey(row, n)).catch(() => {});
      await this.deps.storage.delete(`${row.storageKey}.pages.json`).catch(() => {});
    }
  }

  /**
   * A PDF's first pages as JPEG data URLs, rendered once and kept next to
   * the file. Null when the server has no PDF renderer.
   */
  async pdfPages(row: FileRow): Promise<{ urls: string[]; total: number } | null> {
    const index = await this.pdfPageIndex(row);
    if (!index) return null;
    const urls: string[] = [];
    for (let n = 1; n <= index.count; n++) urls.push(`data:image/jpeg;base64,${(await this.pdfPage(row, n)).toString('base64')}`);
    return { urls, total: index.total };
  }

  /** How many of a PDF's pages are rendered (rendering them the first time), and how many it has. */
  async pdfPageIndex(row: FileRow): Promise<{ count: number; total: number } | null> {
    if (row.mime !== 'application/pdf') return null;
    const indexKey = `${row.storageKey}.pages.json`;
    try {
      return JSON.parse((await this.deps.storage.get(indexKey)).toString('utf-8'));
    } catch {
      const rendered = await this.deps.extract.renderPdfPages(await this.deps.storage.get(row.storageKey), MAX_PDF_PAGES, PDF_PAGE_WIDTH);
      if (!rendered) return null;
      for (const [i, page] of rendered.pages.entries()) await this.deps.storage.put(pageKey(row, i + 1), page);
      const index = { count: rendered.pages.length, total: rendered.total };
      await this.deps.storage.put(indexKey, Buffer.from(JSON.stringify(index)));
      return index;
    }
  }

  /** A rendered PDF page (JPEG), 1-based. */
  pdfPage(row: FileRow, n: number): Promise<Buffer> {
    return this.deps.storage.get(pageKey(row, n));
  }

  /**
   * What an attachment preview shows: a PDF's rendered pages (with its
   * text), or a document's extracted text and how to lay it out. Null for
   * files without either (images preview from their content).
   */
  async preview(row: FileRow): Promise<FilePreviewView | null> {
    if (row.status !== 'ready') return null;
    const text = row.extractedTextKey ? (await this.deps.storage.get(row.extractedTextKey)).toString('utf-8') : null;
    const cut = text && text.length > PREVIEW_TEXT_CHARS;
    const shown = text ? text.slice(0, PREVIEW_TEXT_CHARS) : null;
    if (row.mime === 'application/pdf') {
      const index = await this.pdfPageIndex(row).catch((err) => {
        this.deps.log.warn({ fileId: row.id, err: String(err) }, 'rendering PDF pages for a preview failed');
        return null;
      });
      if (index && index.count > 0) return { kind: 'pdf', pageCount: index.count, totalPages: index.total, ...(shown ? { text: shown } : {}) };
    }
    if (shown === null) return null;
    const ext = /\.([a-z0-9]+)$/i.exec(row.name)?.[1]?.toLowerCase() ?? '';
    const format =
      ext === 'csv' || ext === 'tsv' || row.mime === 'text/csv'
        ? 'csv'
        : ['xlsx', 'xls', 'xlsm', 'ods'].includes(ext)
          ? 'sheets'
          : ['md', 'markdown'].includes(ext) || row.mime === 'text/markdown'
            ? 'markdown'
            : 'plain';
    return { kind: 'text', text: shown, format, ...(cut || row.textTruncated ? { truncated: true } : {}) };
  }

  /**
   * What the model gets for a file: extracted text, an image as a data URL,
   * or (PDFs, with `pages`) the text and the first pages as images.
   */
  async forModel(row: FileRow, opts: { pages?: boolean } = {}): Promise<ResolvedFile | null> {
    if (row.status !== 'ready') return null;
    if (row.extractedTextKey) {
      const text = (await this.deps.storage.get(row.extractedTextKey)).toString('utf-8');
      if (opts.pages && row.mime === 'application/pdf') {
        const pages = await this.pdfPages(row).catch((err) => {
          this.deps.log.warn({ fileId: row.id, err: String(err) }, 'rendering PDF pages failed; sending the text only');
          return null;
        });
        if (pages && pages.urls.length > 0) return { kind: 'document', text, truncated: row.textTruncated, pages: pages.urls, totalPages: pages.total };
      }
      return { kind: 'text', text, truncated: row.textTruncated };
    }
    if (row.mime.startsWith('image/') && row.size <= MAX_INLINE_IMAGE_BYTES) {
      const data = await this.deps.storage.get(row.storageKey);
      return { kind: 'image', url: `data:${row.mime};base64,${data.toString('base64')}` };
    }
    return null;
  }
}
