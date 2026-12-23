// @vitest-environment jsdom
/** The selection menu's Edit: only on editable replies; sends the selection, the text before it and the instruction. */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { useRef } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TextSelectionMenu, type EditPassage } from '@/components/chat/TextSelectionMenu';
import { Provider } from 'react-redux';
import { createWebStore } from '../store';
import '../i18n';

afterEach(cleanup);
beforeAll(() => {
  window.matchMedia ??= ((query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) as unknown as MediaQueryList);
  Range.prototype.getBoundingClientRect = () => ({ left: 10, top: 10, width: 50, height: 10, right: 60, bottom: 20, x: 10, y: 10, toJSON() {} }) as DOMRect;
});

function Page({ onEdit, editable = true }: { onEdit?: EditPassage; editable?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <Provider store={createWebStore()}>
    <div ref={ref}>
      <div data-editable-message={editable ? 'm1' : undefined}>
        <p data-testid="para">We ship the beta in March.</p>
      </div>
      <TextSelectionMenu containerRef={ref} model="mock/gpt-test" onEditPassage={onEdit} />
    </div>
    </Provider>
  );
}

async function select(word: string) {
  const text = screen.getByTestId('para').firstChild as Text;
  const at = text.data.indexOf(word);
  const range = document.createRange();
  range.setStart(text, at);
  range.setEnd(text, at + word.length);
  const sel = window.getSelection()!;
  sel.removeAllRanges();
  sel.addRange(range);
  fireEvent.mouseUp(document);
  await act(() => new Promise((r) => setTimeout(r, 20)));
}

describe('Edit from the selection menu', () => {
  it('sends the passage and the instruction, and closes when done', async () => {
    const onEdit = vi.fn<EditPassage>(async () => {});
    render(<Page onEdit={onEdit} />);
    await select('the beta');
    fireEvent.click(screen.getByTestId('selection-edit'));
    const box = await screen.findByLabelText('How should it change?');
    fireEvent.change(box, { target: { value: 'Say it is private' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(onEdit).toHaveBeenCalledWith({ messageId: 'm1', selected: 'the beta', before: 'We ship ', instruction: 'Say it is private' }));
    await waitFor(() => expect(screen.queryByLabelText('How should it change?')).toBeNull());
  });

  it('shows why an edit failed', async () => {
    render(<Page onEdit={async () => Promise.reject(new Error('passage not found'))} />);
    await select('March');
    fireEvent.click(screen.getByTestId('selection-edit'));
    const box = await screen.findByLabelText('How should it change?');
    fireEvent.change(box, { target: { value: 'Make it April' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(document.querySelector('[data-selection-popup]')).toHaveTextContent('passage not found'));
  });

  it('is not offered outside editable replies or without a handler', async () => {
    const { unmount } = render(<Page onEdit={async () => {}} editable={false} />);
    await select('the beta');
    expect(screen.queryByTestId('selection-edit')).toBeNull();
    unmount();
    render(<Page />);
    await select('the beta');
    expect(screen.queryByTestId('selection-edit')).toBeNull();
  });
});
