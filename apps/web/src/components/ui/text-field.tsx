import type { ComponentPropsWithRef } from 'react';
import { cx } from './class-names';
import { controlBorderClass, controlClass, Field, type FieldProps } from './field';

export interface TextFieldProps
  extends
    FieldProps,
    Omit<
      ComponentPropsWithRef<'input'>,
      'id' | 'required' | 'className' | 'aria-describedby' | 'aria-invalid'
    > {
  /** Class for the control itself; `className` styles the wrapper. */
  readonly controlClassName?: string;
}

export function TextField({
  label,
  hint,
  error,
  required,
  id,
  className,
  controlClassName,
  isLabelHidden,
  ...input
}: TextFieldProps) {
  return (
    <Field
      label={label}
      hint={hint}
      error={error}
      required={required}
      id={id}
      className={className}
      isLabelHidden={isLabelHidden}
    >
      {(control) => (
        <input
          {...input}
          {...control}
          className={cx(controlClass, controlBorderClass(error !== undefined), controlClassName)}
        />
      )}
    </Field>
  );
}
