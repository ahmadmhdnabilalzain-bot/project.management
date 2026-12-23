import type { ComponentPropsWithRef } from 'react';
import { cx } from './class-names';
import { controlBorderClass, controlClass, Field, type FieldProps } from './field';

export interface TextAreaProps
  extends
    FieldProps,
    Omit<
      ComponentPropsWithRef<'textarea'>,
      'id' | 'required' | 'className' | 'aria-describedby' | 'aria-invalid'
    > {
  /** Class for the control itself; `className` styles the wrapper. */
  readonly controlClassName?: string;
}

/** More than one line of text. The writer's own direction is followed, line by line. */
export function TextArea({
  label,
  hint,
  error,
  required,
  id,
  className,
  controlClassName,
  isLabelHidden,
  ...textarea
}: TextAreaProps) {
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
        <textarea
          dir="auto"
          rows={3}
          {...textarea}
          {...control}
          className={cx(controlClass, controlBorderClass(error !== undefined), controlClassName)}
        />
      )}
    </Field>
  );
}
