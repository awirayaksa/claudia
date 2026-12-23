// @vitest-environment jsdom
/** The artifacts gallery, a published artifact's page, and Remix. */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createWebStore } from '../store';
import '../i18n';
import { ArtifactsPage } from './ArtifactsPage';
import { PublishedArtifactPage } from './PublishedArtifactPage';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
beforeAll(() => {
  window.matchMedia ??= ((query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) as unknown as MediaQueryList);
});

const CHAT = '0190d0c8-0000-7000-8000-000000000001';
const TOKEN = 'abcdefghijklmnopqrstuvwx';

function serve(routes: Record<string, unknown>, calls: string[] = []) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input).replace(/^https?:\/\/[^/]+/, '');
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      const hit = Object.entries(routes).find(([k]) => url.startsWith(k));
      return hit ? Response.json(hit[1]) : Response.json({ error: { message: url } }, { status: 404 });
    })
  );
  return calls;
}

const session = (signedIn: boolean) => ({
  user: signedIn ? { id: 'u1', name: 'Ann', email: 'a@x', role: 'user' } : null,
  auth: {},
  permissions: signedIn ? { 'chat.share': true } : null,
  features: { artifactPublishing: 'public', cloudFiles: { google: false, microsoft: false } },
  mfa: null,
});

const page = (path: string) =>
  render(
    <Provider store={createWebStore()}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/artifacts" element={<ArtifactsPage />} />
          <Route path="/a/:token" element={<PublishedArtifactPage />} />
          <Route path="/c/:id" element={<p data-testid="chat-page">chat</p>} />
        </Routes>
      </MemoryRouter>
    </Provider>
  );

describe('artifacts', () => {
  it('lists artifacts with their chat and link, and filters them', async () => {
    const calls = serve({
      '/api/auth/session': session(true),
      '/api/artifacts': {
        artifacts: [
          { chatId: CHAT, chatTitle: 'Launch', key: 'id:page', kind: 'html', language: 'html', title: 'Pricing', versions: 2, updatedAt: '2026-12-01T00:00:00Z', token: TOKEN },
        ],
      },
    });
    page('/artifacts');
    expect(await screen.findByText('Pricing')).toBeInTheDocument();
    expect(screen.getByText('In “Launch”')).toHaveAttribute('href', `/c/${CHAT}`);
    expect(screen.getByRole('link', { name: 'Published' })).toHaveAttribute('href', `${window.location.origin}/a/${TOKEN}`);
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'mermaid' } });
    await waitFor(() => expect(calls).toContain('GET /api/artifacts?kind=mermaid'));
  });

  it('shows a published artifact and remixes it into a new chat', async () => {
    const calls = serve({
      '/api/auth/session': session(true),
      '/api/public-config': { sandboxOrigin: null },
      [`/api/published/${TOKEN}/remix`]: { chatId: CHAT },
      [`/api/published/${TOKEN}`]: { artifact: { token: TOKEN, kind: 'markdown', language: 'markdown', title: 'Plan', code: '# Launch plan', author: 'Bo', updatedAt: '2026-12-01T00:00:00Z' } },
    });
    page(`/a/${TOKEN}`);
    expect(await screen.findByTestId('published-title')).toHaveTextContent('Plan');
    expect(screen.getByTestId('artifact-document')).toHaveTextContent('Launch plan');
    fireEvent.click(await screen.findByTestId('remix'));
    expect(await screen.findByTestId('chat-page')).toBeInTheDocument();
    expect(calls).toContain(`POST /api/published/${TOKEN}/remix`);
  });

  it('asks people who are signed out to sign in to remix, and says when a link is gone', async () => {
    serve({
      '/api/auth/session': session(false),
      [`/api/published/${TOKEN}`]: { artifact: { token: TOKEN, kind: 'code', language: 'python', title: 'etl.py', code: 'print(1)', author: 'Bo', updatedAt: '2026-12-01T00:00:00Z' } },
    });
    page(`/a/${TOKEN}`);
    expect(await screen.findByText('Sign in to remix')).toBeInTheDocument();
    expect(screen.getByTestId('published-artifact')).toHaveTextContent('print(1)');
    cleanup();
    serve({ '/api/auth/session': session(false) });
    page('/a/zzzzzzzzzzzzzzzzzzzzzzzz');
    expect(await screen.findByText(/isn't published/)).toBeInTheDocument();
  });
});
