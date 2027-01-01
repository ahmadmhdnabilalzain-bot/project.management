import { act, renderHook } from '@testing-library/react';
import type { SyntheticEvent } from 'react';
import { describe, expect, it } from 'vitest';
import { useDiscardGuard } from './use-discard-guard';

describe('what the discard question remembers', () => {
  it('is_let_go_of_when_the_dialog_closes', () => {
    const field = document.body.appendChild(document.createElement('input'));
    const { result, rerender } = renderHook(
      (isOpen: boolean) =>
        useDiscardGuard({ isOpen, isOn: true, hasEntries: false, onClose: () => undefined }),
      { initialProps: true },
    );
    act(() => {
      result.current.note({ target: field } as unknown as SyntheticEvent);
    });
    expect(result.current.holdsEntries()).toBe(true);

    rerender(false);
    rerender(true);

    // The same field, still on the page: the new opening has not touched it.
    expect(result.current.holdsEntries()).toBe(false);
    field.remove();
  });
});
