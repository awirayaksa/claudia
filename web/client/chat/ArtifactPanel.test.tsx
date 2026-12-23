// @vitest-environment jsdom
/** The artifact panel: versions, the changes between them, and documents rendered like a reply. */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Provider } from 'react-redux';
import { createWebStore } from '../store';
import '../i18n';
import { conversationArtifacts } from '@/utils/artifacts';
import { ArtifactPanel } from './ArtifactPanel';

afterEach(cleanup);
beforeAll(() => {
  window.matchMedia ??= ((query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) as unknown as MediaQueryList);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ sandboxOrigin: null }))
  );
});

const doc = (text: string) => ['```markdown id="plan" title="Launch plan"', text, '```'].join('\n');
const patch = ['```patch id="plan"', '<<<<<<< SEARCH', '- Week 1: beta', '=======', '- Week 1: private beta', '>>>>>>> REPLACE', '```'].join('\n');

function Harness() {
  const { entries } = conversationArtifacts([
    { id: 'm1', text: doc('# Launch\n\n- Week 1: beta\n- Week 2: GA') },
    { id: 'm2', text: patch },
  ]);
  const [version, setVersion] = useState(2);
  return <ArtifactPanel entry={entries[0]} version={version} onVersion={setVersion} onClose={() => {}} />;
}

describe('artifact panel', () => {
  it('shows a document, its versions and what changed', () => {
    render(
      <Provider store={createWebStore()}>
        <Harness />
      </Provider>
    );
    expect(screen.getByText('Launch plan')).toBeInTheDocument();
    expect(screen.getByTestId('artifact-versions')).toHaveTextContent('Version 2 of 2');
    expect(screen.getByTestId('artifact-document')).toHaveTextContent('Week 1: private beta');

    fireEvent.click(screen.getByRole('button', { name: 'Changes' }));
    const diff = screen.getByTestId('artifact-diff');
    expect(diff).toHaveTextContent('-- Week 1: beta');
    expect(diff).toHaveTextContent('+- Week 1: private beta');

    fireEvent.click(screen.getByRole('button', { name: 'Previous version' }));
    expect(screen.getByTestId('artifact-versions')).toHaveTextContent('Version 1 of 2');
    // Version 1 has nothing before it: back to the document
    expect(screen.queryByRole('button', { name: 'Changes' })).toBeNull();
    expect(screen.getByTestId('artifact-document')).toHaveTextContent('Week 1: beta');
  });
});
