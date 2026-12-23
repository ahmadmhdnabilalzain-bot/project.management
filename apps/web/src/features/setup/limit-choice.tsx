import { useId } from 'react';

export interface LimitOption {
  readonly value: string;
  readonly label: string;
  /** How deep it stands in its tree; 1 at the top. */
  readonly level?: number;
}

/** What a limit covers: everything (`undefined`), or the ones ticked. */
export function LimitChoice({
  title,
  allLabel,
  chosenLabel,
  options,
  chosen,
  onChange,
}: {
  readonly title: string;
  readonly allLabel: string;
  readonly chosenLabel: string;
  readonly options: readonly LimitOption[];
  readonly chosen: readonly string[] | undefined;
  readonly onChange: (chosen: readonly string[] | undefined) => void;
}) {
  const name = useId();
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="mb-1 text-sm font-medium">{title}</legend>
      {[
        { label: allLabel, isAll: true },
        { label: chosenLabel, isAll: false },
      ].map(({ label, isAll }) => (
        <label key={label} className="flex min-h-11 items-center gap-2 text-sm">
          <input
            type="radio"
            name={name}
            checked={(chosen === undefined) === isAll}
            onChange={() => {
              onChange(isAll ? undefined : []);
            }}
          />
          {label}
        </label>
      ))}
      {chosen !== undefined && (
        <div className="max-h-40 overflow-y-auto ps-6">
          {options.map((option) => (
            <label
              key={option.value}
              className="flex min-h-11 items-center gap-2 text-sm"
              style={{ paddingInlineStart: `${String((option.level ?? 1) - 1)}rem` }}
            >
              <input
                type="checkbox"
                checked={chosen.includes(option.value)}
                onChange={() => {
                  onChange(
                    chosen.includes(option.value)
                      ? chosen.filter((one) => one !== option.value)
                      : [...chosen, option.value],
                  );
                }}
              />
              <bdi>{option.label}</bdi>
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );
}
