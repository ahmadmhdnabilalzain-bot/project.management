import { act, fireEvent, screen } from '@testing-library/react';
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

describe('Dialog with something typed', () => {
  function Form({
    onClose,
    appliesAtOnce = false,
    isSent = false,
  }: {
    readonly onClose: () => void;
    readonly appliesAtOnce?: boolean;
    readonly isSent?: boolean;
  }) {
    return (
      <Dialog isOpen onClose={onClose} title="Add" appliesAtOnce={appliesAtOnce}>
        {isSent ? <p>Sent</p> : <input aria-label="Name" />}
      </Dialog>
    );
  }
  const escape = () => fireEvent(dialogElement(), new Event('cancel', { cancelable: true }));

  it.each([
    ['escape', escape],
    ['the backdrop', () => fireEvent.click(dialogElement())],
    ['the close button', () => userEvent.click(screen.getByRole('button', { name: 'Close' }))],
  ])('asks_before_%s_throws_it_away', async (_, dismiss) => {
    const onClose = vi.fn();
    await renderUi(<Form onClose={onClose} />);
    await userEvent.type(screen.getByLabelText('Name'), 'Omar');

    await dismiss();

    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Discard what you entered?');
    expect(await seriousViolations()).toEqual([]);

    await userEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps_the_text_and_returns_to_the_field', async () => {
    const onClose = vi.fn();
    await renderUi(<Form onClose={onClose} />);
    await userEvent.type(screen.getByLabelText('Name'), 'Omar');
    escape();
    expect(screen.getByRole('button', { name: 'Keep editing' })).toHaveFocus();

    // A second Escape is not a yes.
    escape();
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Keep editing' }));

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Name')).toHaveValue('Omar');
    expect(screen.getByLabelText('Name')).toHaveFocus();
  });

  it('comes_back_when_the_browser_closes_it_without_asking', async () => {
    await renderUi(<Form onClose={() => undefined} />);
    await userEvent.type(screen.getByLabelText('Name'), 'Omar');

    // The polyfill's close() fires the `close` event, as a browser does on a second Escape.
    act(() => {
      dialogElement().close();
    });

    expect(dialogElement()).toHaveAttribute('open');
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });

  it.each([
    ['nothing was typed', {}, false],
    ['changes apply at once', { appliesAtOnce: true }, true],
  ])('closes_at_once_when_%s', async (_, props, types) => {
    const onClose = vi.fn();
    await renderUi(<Form onClose={onClose} {...props} />);
    if (types) await userEvent.type(screen.getByLabelText('Name'), 'Omar');

    escape();

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('forgets_a_field_that_is_gone', async () => {
    const onClose = vi.fn();
    function Sends() {
      const [isSent, setSent] = useState(false);
      return (
        <>
          <Form onClose={onClose} isSent={isSent} />
          <button
            type="button"
            onClick={() => {
              setSent(true);
            }}
          >
            Send
          </button>
        </>
      );
    }
    await renderUi(<Sends />);
    await userEvent.type(screen.getByLabelText('Name'), 'Omar');
    fireEvent.click(screen.getByText('Send'));

    escape();

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('opens_again_without_the_question_and_closes_at_once', async () => {
    const onClose = vi.fn();
    function Reopens() {
      const [isOpen, setOpen] = useState(true);
      return (
        <>
          <Dialog isOpen={isOpen} onClose={onClose} title="Add">
            <input aria-label="Name" />
          </Dialog>
          <button
            type="button"
            onClick={() => {
              setOpen((now) => !now);
            }}
          >
            Toggle
          </button>
        </>
      );
    }
    await renderUi(<Reopens />);
    await userEvent.type(screen.getByLabelText('Name'), 'Omar');
    escape();
    // Closed by its owner while it asks, then opened again.
    fireEvent.click(screen.getByText('Toggle'));
    fireEvent.click(screen.getByText('Toggle'));

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    escape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
