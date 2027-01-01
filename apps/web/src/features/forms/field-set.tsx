/** The parts of an answer that share one legend, one mark of "required" and one error. */
export function FieldSet({
  legend,
  error,
  errorId,
  required,
  children,
}: {
  readonly legend: string;
  readonly error: string | undefined;
  readonly errorId?: string;
  readonly required: boolean;
  readonly children: React.ReactNode;
}) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium">
        {legend}
        {required && (
          <span aria-hidden="true" className="ms-1 text-critical">
            *
          </span>
        )}
      </legend>
      {children}
      <p id={errorId} aria-live="polite" className={error ? 'text-sm text-critical' : 'sr-only'}>
        {error}
      </p>
    </fieldset>
  );
}

/** A radio or tick box with its words, tall enough for a thumb. */
export function Option({
  type,
  name,
  checked,
  label,
  errorId,
  onChange,
}: {
  readonly type: 'radio' | 'checkbox';
  readonly name: string;
  readonly checked: boolean;
  readonly label: string;
  /** Set while the answer is refused: the control says why. */
  readonly errorId: string | undefined;
  readonly onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-2">
      <input
        type={type}
        name={name}
        checked={checked}
        aria-invalid={errorId === undefined ? undefined : true}
        aria-describedby={errorId}
        onChange={(event) => {
          onChange(event.target.checked);
        }}
        className="size-5 accent-accent"
      />
      {label}
    </label>
  );
}
