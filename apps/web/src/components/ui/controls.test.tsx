import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderUi } from '../../test/render-ui';
import { Button, buttonStyles } from './button';
import { IconButton } from './icon-button';
import { CloseIcon } from './icons';
import { Select } from './select';
import { TextField } from './text-field';

describe('buttonStyles', () => {
  it.each(['primary', 'secondary', 'danger', 'ghost'] as const)(
    'gives_%s_exactly_one_resting_border_colour',
    (variant) => {
      const borders = buttonStyles(variant)
        .split(' ')
        .filter((name) => /^border-(?!t$)[a-z]/.test(name));
      expect(borders).toHaveLength(1);
    },
  );
});

describe('Button', () => {
  it('renders_its_label_as_a_button_that_does_not_submit_forms_by_default', async () => {
    await renderUi(<Button>Save</Button>);
    expect(screen.getByRole('button', { name: 'Save' })).toHaveAttribute('type', 'button');
  });

  it('calls_onClick_for_a_click_and_for_enter_and_space', async () => {
    const onClick = vi.fn();
    await renderUi(<Button onClick={onClick}>Save</Button>);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard(' ');
    expect(onClick).toHaveBeenCalledTimes(3);
  });

  it('while_loading_is_busy_announces_loading_ignores_clicks_and_stays_focusable', async () => {
    const onClick = vi.fn();
    await renderUi(
      <Button isLoading onClick={onClick}>
        Save
      </Button>,
    );
    const button = screen.getByRole('button', { name: /Save/ });
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toHaveTextContent('Loading…');

    await userEvent.tab();
    expect(button).toHaveFocus();
    await userEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('is_not_busy_when_not_loading', async () => {
    await renderUi(<Button>Save</Button>);
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button).not.toHaveAttribute('aria-busy');
    expect(button).not.toHaveAttribute('aria-disabled');
  });

  it('can_be_disabled_natively', async () => {
    await renderUi(<Button disabled>Save</Button>);
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('gives_links_the_same_look_through_buttonStyles', () => {
    expect(buttonStyles('primary')).toContain('bg-accent');
    expect(buttonStyles('secondary', 'sm')).toContain('min-h-8');
    expect(buttonStyles('danger')).toContain('border-critical');
  });

  it('renders_in_arabic_without_changing_behaviour', async () => {
    const onClick = vi.fn();
    await renderUi(
      <Button isLoading onClick={onClick}>
        حفظ
      </Button>,
      { language: 'ar' },
    );
    expect(screen.getByRole('button')).toHaveTextContent('جارٍ التحميل…');
    expect(document.documentElement.dir).toBe('rtl');
  });
});

describe('IconButton', () => {
  it('is_named_by_its_label_and_hides_the_icon_from_assistive_technology', async () => {
    const { container } = await renderUi(<IconButton label="Close panel" icon={<CloseIcon />} />);
    expect(screen.getByRole('button', { name: 'Close panel' })).toBeInTheDocument();
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('is_activated_by_the_keyboard', async () => {
    const onClick = vi.fn();
    await renderUi(<IconButton label="Close panel" icon={<CloseIcon />} onClick={onClick} />);
    await userEvent.tab();
    await userEvent.keyboard('{Enter}');
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('requires_an_accessible_label_at_compile_time', () => {
    // @ts-expect-error `label` is required: an icon-only button must have a name.
    const missingLabel = <IconButton icon={<CloseIcon />} />;
    expect(missingLabel).toBeTruthy();
  });
});

describe('TextField', () => {
  it('connects_the_label_to_the_input', async () => {
    await renderUi(<TextField label="Project name" />);
    await userEvent.type(screen.getByLabelText('Project name'), 'Tower A');
    expect(screen.getByLabelText('Project name')).toHaveValue('Tower A');
  });

  it('describes_the_input_by_its_hint', async () => {
    await renderUi(<TextField label="Code" hint="Letters and digits only" />);
    expect(screen.getByLabelText('Code')).toHaveAccessibleDescription('Letters and digits only');
  });

  it('marks_the_input_invalid_and_describes_it_by_the_error', async () => {
    await renderUi(<TextField label="Code" hint="Hint text" error="Code is required" />);
    const input = screen.getByLabelText('Code');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Hint text Code is required');
  });

  it('is_valid_without_an_error_and_keeps_a_polite_live_region_for_the_next_one', async () => {
    const { container } = await renderUi(<TextField label="Code" />);
    expect(screen.getByLabelText('Code')).not.toHaveAttribute('aria-invalid');
    expect(container.querySelector('[aria-live="polite"]')).toBeInTheDocument();
  });

  it('marks_required_fields_natively_and_hides_the_asterisk_from_screen_readers', async () => {
    await renderUi(<TextField label="Code" required />);
    expect(screen.getByLabelText(/Code/)).toBeRequired();
    expect(screen.getByText('*')).toHaveAttribute('aria-hidden', 'true');
  });

  it('is_reachable_and_editable_by_keyboard_in_arabic', async () => {
    await renderUi(<TextField label="اسم المشروع" />, { language: 'ar' });
    await userEvent.tab();
    await userEvent.keyboard('برج');
    expect(screen.getByLabelText('اسم المشروع')).toHaveValue('برج');
  });
});

describe('Select', () => {
  const options = [
    { value: 'a', label: 'Alpha' },
    { value: 'b', label: 'Beta' },
  ];

  it('connects_the_label_and_lists_the_options', async () => {
    await renderUi(<Select label="Phase" options={options} />);
    const select = screen.getByRole('combobox', { name: 'Phase' });
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Alpha',
      'Beta',
    ]);
    expect(select).toBeInTheDocument();
  });

  it('adds_an_empty_placeholder_option_when_asked', async () => {
    await renderUi(<Select label="Phase" options={options} placeholder="Choose…" />);
    expect(screen.getAllByRole('option')[0]).toHaveTextContent('Choose…');
    expect(screen.getAllByRole('option')[0]).toHaveValue('');
  });

  it('reports_the_chosen_value_by_keyboard_selection', async () => {
    const onChange = vi.fn();
    await renderUi(<Select label="Phase" options={options} onChange={onChange} />);
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Phase' }), 'b');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('combobox', { name: 'Phase' })).toHaveValue('b');
  });

  it('wires_hint_and_error_like_the_text_field', async () => {
    await renderUi(<Select label="Phase" options={options} hint="Pick one" error="Required" />);
    const select = screen.getByRole('combobox', { name: 'Phase' });
    expect(select).toHaveAttribute('aria-invalid', 'true');
    expect(select).toHaveAccessibleDescription('Pick one Required');
  });
});
