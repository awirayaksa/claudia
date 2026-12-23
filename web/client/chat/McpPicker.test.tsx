// @vitest-environment jsdom
/** The composer's MCP menu: attach a resource, run a prompt with its arguments. */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { createWebStore } from '../store';
import '../i18n';
import { McpButton } from './McpPicker';

afterEach(cleanup);
beforeAll(() => {
  window.matchMedia ??= ((query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) as unknown as MediaQueryList);
});

const file = (name: string) => ({ type: 'file', fileId: `id-${name}`, name, mime: 'text/markdown', size: 10 });

function setup() {
  const calls: Array<{ url: string; body?: unknown }> = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input).replace(/^https?:\/\/[^/]+/, '');
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url === '/api/mcp/servers')
        return Response.json({ servers: [{ id: 's1', name: 'Docs', scope: 'global', transport: 'streamable-http', status: 'ready', enabled: true, error: null, tools: [] }] });
      if (url === '/api/mcp/servers/s1/catalog')
        return Response.json({
          resources: [{ uri: 'docs://guide.md', name: 'Style guide', description: 'House style' }],
          prompts: [{ name: 'review', description: 'Review code', arguments: [{ name: 'language', required: true }] }],
        });
      if (url === '/api/mcp/servers/s1/resources/read') return Response.json({ files: [file('guide.md')] });
      if (url === '/api/mcp/servers/s1/prompts/get') return Response.json({ text: 'Review this Go code.', files: [file('checklist.md')] });
      return Response.json({ error: { message: url } }, { status: 404 });
    })
  );
  const onAttach = vi.fn();
  const onPrompt = vi.fn();
  render(
    <Provider store={createWebStore()}>
      <McpButton onAttach={onAttach} onPrompt={onPrompt} />
    </Provider>
  );
  return { calls, onAttach, onPrompt };
}

describe('MCP picker', () => {
  it('attaches a resource', async () => {
    const { onAttach } = setup();
    fireEvent.click(await screen.findByTestId('mcp-picker-button'));
    fireEvent.click(await screen.findByText('Style guide'));
    await waitFor(() => expect(onAttach).toHaveBeenCalledWith([expect.objectContaining({ id: 'id-guide.md', name: 'guide.md', type: 'file' })]));
  });

  it('runs a prompt with its arguments and fills the message box', async () => {
    const { calls, onAttach, onPrompt } = setup();
    fireEvent.click(await screen.findByTestId('mcp-picker-button'));
    fireEvent.click(await screen.findByText('/review'));
    const use = screen.getByRole('button', { name: 'Use' });
    expect(use).toBeDisabled();
    fireEvent.change(screen.getByLabelText('language'), { target: { value: 'Go' } });
    fireEvent.click(use);
    await waitFor(() => expect(onPrompt).toHaveBeenCalledWith('Review this Go code.'));
    expect(onAttach).toHaveBeenCalledWith([expect.objectContaining({ name: 'checklist.md' })]);
    expect(calls.find((c) => c.url.endsWith('/prompts/get'))!.body).toEqual({ name: 'review', arguments: { language: 'Go' } });
  });
});
