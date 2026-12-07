import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { seriousViolations } from '../../test/axe';
import { renderUi } from '../../test/render-ui';
import { Button } from './button';
import { Dialog } from './dialog';

function Harness({ onClose = () => undefined }: { readonly onClose?: () => void }) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <Button
        onClick={() => {
          setIsOpen(true);
        }}
      >
        Open
      </Button>
      <Dialog
        isOpen={isOpen}
        onClose={() => {
          onClose();
          setIsOpen(false);
        }}
        title="Delete RFI"
        description="This cannot be undone."
        footer={<Button variant="danger">Delete</Button>}
      >
        <p>Are you sure?</p>
      </Dialog>
    </>
  );
}

const dialogElement = (): HTMLDialogElement => {
  const element = document.querySelector('dialog');
  if (!element) throw new Error('No <dialog> rendered.');
  return element;
};

describe('Dialog', () => {
  it('is_closed_and_renders_no_content_until_opened', async () => {
    await renderUi(<Harness />);
    expect(dialogElement()).not.toHaveAttribute('open');
    expect(screen.queryByText('Are you sure?')).not.toBeInTheDocument();
  });

  it('opens_as_a_named_described_modal_dialog_and_moves_focus_inside', async () => {
    await renderUi(<Harness />);
    await userEvent.click(screen.getByRole('button', { name: 'Open' }));

    const dialog = screen.getByRole('dialog', { name: 'Delete RFI' });
    expect(dialog).toHaveAccessibleDescription('This cannot be undone.');
    expect(dialog).toHaveAttribute('open');
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    expect(screen.getByRole('heading', { level: 2, name: 'Delete RFI' })).toBeInTheDocument();
  });

  it('closes_on_escape_and_returns_focus_to_the_opener', async () => {
    const onClose = vi.fn();
    await renderUi(<Harness onClose={onClose} />);
    const opener = screen.getByRole('button', { name: 'Open' });
    await userEvent.click(opener);

    // The browser turns Escape into a cancelable `cancel` event on the dialog; jsdom does not.
    fireEvent(dialogElement(), new Event('cancel', { cancelable: true }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(dialogElement()).not.toHaveAttribute('open');
    expect(opener).toHaveFocus();
  });

  it('keeps_the_dialog_open_when_the_caller_does_not_close_it', async () => {
    function Stubborn() {
      return <Dialog isOpen onClose={() => undefined} title="Stuck" />;
    }
    await renderUi(<Stubborn />);
    const cancel = new Event('cancel', { cancelable: true });
    fireEvent(dialogElement(), cancel);
    expect(cancel.defaultPrevented).toBe(true);
    expect(dialogElement()).toHaveAttribute('open');
  });

  it('closes_with_the_close_button_by_keyboard_and_returns_focus', async () => {
    await renderUi(<Harness />);
    const opener = screen.getByRole('button', { name: 'Open' });
    await userEvent.click(opener);

    screen.getByRole('button', { name: 'Close' }).focus();
    await userEvent.keyboard('{Enter}');

    expect(dialogElement()).not.toHaveAttribute('open');
    expect(opener).toHaveFocus();
  });

  it('closes_on_a_backdrop_click_but_not_on_a_click_inside', async () => {
    const onClose = vi.fn();
    await renderUi(<Harness onClose={onClose} />);
    await userEvent.click(screen.getByRole('button', { name: 'Open' }));

    await userEvent.click(screen.getByText('Are you sure?'));
    expect(onClose).not.toHaveBeenCalled();

    await userEvent.click(dialogElement());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('has_no_serious_axe_violations_when_open', async () => {
    await renderUi(<Harness />);
    await userEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(await seriousViolations()).toEqual([]);
  });

  it('shows_the_arabic_close_label_in_arabic', async () => {
    await renderUi(<Harness />, { language: 'ar' });
    await userEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(screen.getByRole('button', { name: 'إغلاق' })).toBeInTheDocument();
  });
});
