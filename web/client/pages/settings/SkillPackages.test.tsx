// @vitest-environment jsdom
/** Skills settings on the web: import a package (and replace it), export, auto-load, shared skills. */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { createWebStore } from '../../store';
import '../../i18n';
import { setPlatform } from '@/platform';
import { createWebPlatform } from '../../platform/web.platform';
import { SkillSettings } from '@/components/settings/SkillSettings';
import { setSkills } from '@/store/slices/skillSlice';
import type { Skill } from '@/types/skill.types';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
beforeAll(() => {
  window.matchMedia ??= ((query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) as unknown as MediaQueryList);
  setPlatform(createWebPlatform());
});

const skill = (over: Partial<Skill>): Skill => ({ id: 'x', name: 'x', description: '', body: 'b', builtin: false, filePath: null, ...over });

function setup(role: 'admin' | 'user', skills: Skill[]) {
  const calls: Array<{ method: string; url: string; body?: unknown }> = [];
  let conflictOnce = true;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ method, url, body: init?.body });
      if (url === '/api/auth/session') return Response.json({ user: { id: 'u', role } });
      if (url.startsWith('/api/skills/import')) {
        if (conflictOnce && !url.includes('replace=1')) {
          conflictOnce = false;
          return Response.json({ error: { code: 'skill_exists', message: 'There is already a skill called /pdf-forms.' } }, { status: 409 });
        }
        return Response.json({ success: true, skill: skill({ id: 'pdf-forms', files: ['scripts/fill.py'] }) }, { status: 201 });
      }
      if (url === '/api/skills') return Response.json({ success: true, skills });
      if (method === 'PATCH') return Response.json({ success: true, skill: skills[0] });
      return Response.json({}, { status: 404 });
    })
  );
  const store = createWebStore();
  store.dispatch(setSkills(skills));
  render(
    <Provider store={store}>
      <SkillSettings />
    </Provider>
  );
  return calls;
}

describe('skill packages in settings', () => {
  it('imports a package, offers to replace one that exists, and exports and toggles skills', async () => {
    const calls = setup('user', [skill({ id: 'pdf-forms', description: 'Fill PDF forms', autoLoad: true, files: ['reference/a.md', 'scripts/fill.py'] })]);
    expect(screen.getByText('2 files')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Export' })).toHaveAttribute('href', '/api/skills/pdf-forms/export');
    expect(screen.queryByText('Share imported skills with everyone')).not.toBeInTheDocument();

    const file = new File(['zip'], 'pdf-forms.skill', { type: 'application/zip' });
    fireEvent.change(screen.getByTestId('skill-import-input'), { target: { files: [file] } });
    expect(await screen.findByRole('alert')).toHaveTextContent('There is already a skill called /pdf-forms.');
    fireEvent.click(screen.getByRole('button', { name: 'Replace it' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Imported /pdf-forms.');
    expect(calls.some((c) => c.method === 'POST' && c.url === '/api/skills/import?replace=1' && c.body instanceof FormData)).toBe(true);

    fireEvent.click(screen.getByLabelText('Load /pdf-forms automatically'));
    await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({ url: '/api/skills/pdf-forms', body: JSON.stringify({ autoLoad: false }) }));
  });

  it('lists shared skills; admins can share imports and delete shared skills', async () => {
    const calls = setup('admin', [skill({ id: 'brand-voice', description: 'Company voice', shared: true, autoLoad: true })]);
    expect(screen.getByText('Shared with everyone')).toBeInTheDocument();
    fireEvent.click(await screen.findByText('Share imported skills with everyone'));
    fireEvent.change(screen.getByTestId('skill-import-input'), { target: { files: [new File(['x'], 'a.md')] } });
    await screen.findByRole('alert');
    expect(calls.some((c) => c.url === '/api/skills/import?shared=1')).toBe(true);
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument();
  });
});
