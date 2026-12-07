import { useId, type ReactNode } from 'react';
import { cx } from './class-names';

export interface FieldProps {
  readonly label: string;
  readonly hint?: string | undefined;
  /** A message in the user's language; its presence marks the control invalid. */
  readonly error?: string | undefined;
  readonly required?: boolean | undefined;
  readonly id?: string | undefined;
  readonly className?: string | undefined;
}

export interface ControlProps {
  readonly id: string;
  readonly 'aria-describedby': string | undefined;
  readonly 'aria-invalid': true | undefined;
  readonly required: boolean | undefined;
}

export const controlClass =
  'block min-h-10 w-full rounded-control border bg-surface px-3 py-2 text-base text-ink placeholder:text-ink-muted disabled:cursor-not-allowed disabled:bg-surface-muted';

export function controlBorderClass(hasError: boolean): string {
  return hasError ? 'border-danger-700' : 'border-line-strong';
}

/**
 * Label, hint and error around one control. The control gets its `id` and
 * `aria-describedby`/`aria-invalid` through the render prop, so the wiring lives in one place.
 * The error region is always in the DOM and polite-live, so a new error is announced.
 */
export function Field({
  label,
  hint,
  error,
  required,
  id,
  className,
  children,
}: FieldProps & { readonly children: (control: ControlProps) => ReactNode }) {
  const generated = useId();
  const controlId = id ?? generated;
  const hintId = `${controlId}-hint`;
  const errorId = `${controlId}-error`;
  const describedBy = [hint ? hintId : undefined, error ? errorId : undefined]
    .filter((part) => part !== undefined)
    .join(' ');

  return (
    <div className={cx('flex flex-col gap-1', className)}>
      <label htmlFor={controlId} className="text-sm font-medium text-ink">
        {label}
        {required && (
          <span aria-hidden="true" className="ms-1 text-danger-700">
            *
          </span>
        )}
      </label>
      {hint && (
        <p id={hintId} className="text-sm text-ink-muted">
          {hint}
        </p>
      )}
      {children({
        id: controlId,
        'aria-describedby': describedBy === '' ? undefined : describedBy,
        'aria-invalid': error ? true : undefined,
        required: required ? true : undefined,
      })}
      <p id={errorId} aria-live="polite" className={error ? 'text-sm text-danger-700' : undefined}>
        {error}
      </p>
    </div>
  );
}
