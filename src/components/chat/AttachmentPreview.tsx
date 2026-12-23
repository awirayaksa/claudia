/**
 * An attachment opened from the chat: the full-size image (zoom), a PDF's
 * pages (as images), or a document's extracted text, with tables for CSV
 * and spreadsheets. Read-only: nothing from the file runs.
 */
import { useEffect, useState } from 'react';
import { Modal } from '../common/Modal';
import { MarkdownRenderer } from './MarkdownRenderer';
import { getPlatform } from '../../platform';
import type { FilePreview } from '../../platform/types';
import type { Attachment } from '../../types/message.types';
import { useT } from '../../i18n';
import { parseCsv, parseSheets } from '../../utils/table-preview';

/** Whether an attachment can be opened in a preview. */
export function canPreview(attachment: Attachment): boolean {
  if (attachment.type === 'image') return !!(attachment.data || attachment.url);
  return !!getPlatform().files.preview;
}

export function AttachmentPreview({ attachment, onClose }: { attachment: Attachment; onClose: () => void }) {
  const t = useT();
  const isImage = attachment.type === 'image';
  const [preview, setPreview] = useState<FilePreview | null | undefined>(isImage ? null : undefined);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isImage) return;
    let live = true;
    const load = getPlatform().files.preview;
    if (!load) {
      setPreview(null);
      return;
    }
    load(attachment)
      .then((p) => live && setPreview(p))
      .catch((err) => live && setError(err?.message ?? String(err)));
    return () => {
      live = false;
    };
  }, [attachment, isImage]);

  const download = attachment.url ? (
    <a href={attachment.url} download={attachment.name} className="text-sm text-accent hover:underline" data-testid="preview-download">
      {t('preview.download', 'Download')}
    </a>
  ) : null;

  return (
    <Modal isOpen onClose={onClose} title={attachment.name} size="xl" footer={download}>
      <div className="max-h-[70vh] overflow-auto" data-testid="attachment-preview">
        {isImage ? (
          <ZoomImage src={(attachment.data || attachment.url)!} alt={attachment.name} />
        ) : error ? (
          <p className="text-sm text-error">{error}</p>
        ) : preview === undefined ? (
          <p className="text-sm text-text-secondary">{t('preview.loading', 'Loading…')}</p>
        ) : preview === null ? (
          <p className="text-sm text-text-secondary">{t('preview.none', "This file can't be previewed. Download it to open it.")}</p>
        ) : preview.kind === 'pdf' ? (
          <div className="space-y-3">
            {preview.pages.map((src, i) => (
              <img
                key={src}
                src={src}
                alt={t('preview.page', 'Page {{n}}', { n: i + 1 })}
                className="mx-auto w-full max-w-3xl border border-border bg-white shadow-sm"
                loading="lazy"
              />
            ))}
            {preview.pages.length < preview.totalPages && (
              <p className="text-center text-xs text-text-secondary">
                {t('preview.morePages', 'Showing the first {{shown}} of {{total}} pages. Download the file for the rest.', {
                  shown: preview.pages.length,
                  total: preview.totalPages,
                })}
              </p>
            )}
          </div>
        ) : (
          <TextPreview preview={preview} />
        )}
      </div>
    </Modal>
  );
}

function ZoomImage({ src, alt }: { src: string; alt: string }) {
  const t = useT();
  const [zoomed, setZoomed] = useState(false);
  return (
    <button
      type="button"
      className={`block w-full ${zoomed ? 'cursor-zoom-out' : 'cursor-zoom-in'}`}
      onClick={() => setZoomed((z) => !z)}
      title={zoomed ? t('preview.fit', 'Fit to window') : t('preview.actualSize', 'Actual size')}
    >
      <img src={src} alt={alt} className={zoomed ? 'max-w-none' : 'mx-auto max-h-[68vh] max-w-full object-contain'} />
    </button>
  );
}

function TextPreview({ preview }: { preview: Extract<FilePreview, { kind: 'text' }> }) {
  const t = useT();
  const [sheet, setSheet] = useState(0);
  const note = preview.truncated ? <p className="mb-2 text-xs text-text-secondary">{t('preview.truncated', 'The text was cut short; download the file for all of it.')}</p> : null;
  if (preview.format === 'csv') return <>{note}<Table rows={parseCsv(preview.text)} /></>;
  if (preview.format === 'sheets') {
    const sheets = parseSheets(preview.text);
    const current = sheets[Math.min(sheet, sheets.length - 1)];
    return (
      <>
        {note}
        {sheets.length > 1 && (
          <div role="tablist" className="mb-2 flex flex-wrap gap-1">
            {sheets.map((s, i) => (
              <button
                key={i}
                role="tab"
                aria-selected={i === sheet}
                onClick={() => setSheet(i)}
                className={`rounded border px-2 py-0.5 text-xs ${i === sheet ? 'border-accent text-accent' : 'border-border text-text-secondary'}`}
              >
                {s.name}
              </button>
            ))}
          </div>
        )}
        {current && <Table rows={current.rows} />}
      </>
    );
  }
  if (preview.format === 'markdown') {
    return (
      <>
        {note}
        <MarkdownRenderer content={preview.text} />
      </>
    );
  }
  return (
    <>
      {note}
      <pre className="whitespace-pre-wrap break-words text-xs leading-relaxed text-text-primary">{preview.text}</pre>
    </>
  );
}

function Table({ rows }: { rows: string[][] }) {
  if (!rows.length) return null;
  const [head, ...body] = rows;
  return (
    <table className="w-full border-collapse text-xs" data-testid="preview-table">
      <thead>
        <tr>
          {head.map((c, i) => (
            <th key={i} className="sticky top-0 border border-border bg-surface px-2 py-1 text-start font-medium">
              {c}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {body.map((r, i) => (
          <tr key={i}>
            {r.map((c, j) => (
              <td key={j} className="border border-border px-2 py-1 align-top">
                {c}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
