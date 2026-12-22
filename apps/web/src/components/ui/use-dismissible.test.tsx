import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { useDismissible } from './use-dismissible';

function Menu() {
  const { isOpen, toggle, containerRef, triggerRef } = useDismissible();
  return (
    <>
      <div ref={containerRef}>
        <button ref={triggerRef} type="button" onClick={toggle}>
          Menu
        </button>
        {isOpen && <p>Panel</p>}
      </div>
      <dialog open>
        <button type="button">In the dialog</button>
      </dialog>
    </>
  );
}

describe('a menu behind a dialog', () => {
  it('leaves_escape_and_presses_in_the_dialog_to_the_dialog', async () => {
    render(<Menu />);
    await userEvent.click(screen.getByRole('button', { name: 'Menu' }));
    const inside = screen.getByRole('button', { name: 'In the dialog' });

    await userEvent.click(inside);
    await userEvent.keyboard('{Escape}');

    expect(screen.getByText('Panel')).toBeInTheDocument();
    expect(inside).toHaveFocus();
  });
});
