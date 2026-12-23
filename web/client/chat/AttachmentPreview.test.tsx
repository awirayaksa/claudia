// @vitest-environment jsdom
/** Opening attachments from the chat: images full size, PDF pages, text and tables. */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Provider } from 'react-redux';
import { createWebStore } from '../store';
import '../i18n';
import { setPlatform } from '@/platform';
import { createWebPlatform } from '../platform/web.platform';
import { MessageAttachment } from '@/components/chat/MessageAttachment';
import type { Attachment } from '@/types/message.types';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
beforeAll(() => {
  window.matchMedia ??= ((query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) as unknown as MediaQueryList);
  setPlatform(createWebPlatform());
});

const ID = '0190d0c8-0000-7000-8000-000000000001';
const file = (over: Partial<Attachment>): Attachment => ({ id: ID, type: 'file', name: 'x', size: 10, mimeType: 'text/plain', url: `/api/files/${ID}/content`, ...over });

function serve(preview: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => (String(input).endsWith('/preview') ? Response.json({ preview }) : Response.json({}, { status: 404 })))
  );
}

const open = (a: Attachment) => {
  render(
    <Provider store={createWebStore()}>
      <MessageAttachment attachment={a} />
    </Provider>
  );
  fireEvent.click(a.type === 'image' ? screen.getByRole('img') : screen.getByTestId('attachment-open'));
};

describe('attachment previews', () => {
  it('shows a PDF as its pages, with a download link', async () => {
    serve({ kind: 'pdf', pages: ['/p/1', '/p/2'], totalPages: 30 });
    open(file({ name: 'report.pdf', mimeType: 'application/pdf' }));
    expect(await screen.findByAltText('Page 2')).toHaveAttribute('src', '/p/2');
    expect(screen.getByText(/first 2 of 30 pages/)).toBeInTheDocument();
    expect(screen.getByTestId('preview-download')).toHaveAttribute('href', `/api/files/${ID}/content`);
  });

  it('shows spreadsheets as tables, one tab per sheet', async () => {
    serve({ kind: 'text', format: 'sheets', text: '--- Sheet: Stock ---\nitem\tqty\npear\t4\n--- Sheet: Notes ---\nnote\nok' });
    open(file({ name: 'stock.xlsx' }));
    const table = await screen.findByTestId('preview-table');
    expect(table).toHaveTextContent('pear');
    fireEvent.click(screen.getByRole('tab', { name: 'Notes' }));
    expect(screen.getByTestId('preview-table')).toHaveTextContent('ok');
  });

  it('shows text as text (no HTML from the file), and images full size', async () => {
    serve({ kind: 'text', format: 'plain', text: '<script>alert(1)</script> hello' });
    open(file({ name: 'notes.txt' }));
    expect(await screen.findByText(/hello/)).toBeInTheDocument();
    expect(document.querySelector('[data-testid="attachment-preview"] script')).toBeNull();
    cleanup();
    open(file({ type: 'image', name: 'cat.png', mimeType: 'image/png' }));
    expect(screen.getByTestId('attachment-preview').querySelector('img')).toHaveAttribute('src', `/api/files/${ID}/content`);
  });
});
