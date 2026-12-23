/** A native checkbox with its label, large enough to tap. */
export function Checkbox({
  label,
  isChecked,
  onChange,
}: {
  readonly label: React.ReactNode;
  readonly isChecked: boolean;
  readonly onChange: (isChecked: boolean) => void;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-3">
      <input
        type="checkbox"
        className="size-5 shrink-0 accent-accent"
        checked={isChecked}
        onChange={(event) => {
          onChange(event.target.checked);
        }}
      />
      <span className="min-w-0">{label}</span>
    </label>
  );
}
