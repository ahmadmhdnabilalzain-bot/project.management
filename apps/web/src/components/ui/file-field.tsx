import { useId, type Ref } from 'react';
import { buttonStyles } from './button';

/**
 * Choosing one file. The browser words its own file control in its own language, so the control is
 * drawn here: a label as the button, the chosen name beside it, the input for the keyboard.
 */
export function FileField({
  label,
  fileName,
  noFile,
  error,
  disabled = false,
  inputRef,
  onChoose,
}: {
  readonly label: string;
  readonly fileName: string | undefined;
  /** Said while nothing is chosen. */
  readonly noFile: string;
  readonly error?: string | undefined;
  readonly disabled?: boolean;
  /** To empty the control after an upload. */
  readonly inputRef?: Ref<HTMLInputElement>;
  readonly onChoose: (file: File | undefined) => void;
}) {
  const id = useId();
  return (
    <div className="flex flex-col items-start gap-2">
      <input
        ref={inputRef}
        id={id}
        type="file"
        disabled={disabled}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={`${id}-name`}
        className="peer sr-only"
        onChange={(event) => {
          onChoose(event.target.files?.[0]);
        }}
      />
      <label
        htmlFor={id}
        className={`${buttonStyles('secondary')} cursor-pointer peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-(--color-focus)`}
      >
        {label}
      </label>
      <p id={`${id}-name`} className="text-sm break-all text-text-muted">
        {fileName === undefined ? noFile : <bdi>{fileName}</bdi>}
      </p>
      {error !== undefined && (
        <p role="alert" className="text-sm text-critical">
          {error}
        </p>
      )}
    </div>
  );
}
