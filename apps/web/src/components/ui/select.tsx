import type { ComponentPropsWithRef } from 'react';
import { cx } from './class-names';
import { controlBorderClass, controlClass, Field, type FieldProps } from './field';

export interface SelectOption {
  readonly value: string;
  readonly label: string;
}

export interface SelectProps
  extends
    FieldProps,
    Omit<
      ComponentPropsWithRef<'select'>,
      'id' | 'required' | 'className' | 'children' | 'aria-describedby' | 'aria-invalid'
    > {
  readonly options: readonly SelectOption[];
  /** Text of an empty first option; omit when a value is always chosen. */
  readonly placeholder?: string;
  readonly controlClassName?: string;
}

/** A native `<select>`: keyboard, mobile pickers and screen readers come for free. */
export function Select({
  label,
  hint,
  error,
  required,
  id,
  className,
  controlClassName,
  options,
  placeholder,
  ...select
}: SelectProps) {
  return (
    <Field
      label={label}
      hint={hint}
      error={error}
      required={required}
      id={id}
      className={className}
    >
      {(control) => (
        <select
          {...select}
          {...control}
          className={cx(controlClass, controlBorderClass(error !== undefined), controlClassName)}
        >
          {placeholder !== undefined && <option value="">{placeholder}</option>}
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}
