import { useId } from 'react';

export interface LimitOption {
  readonly value: string;
  readonly label: string;
  /** How deep it stands in its tree; 1 at the top. */
  readonly level?: number;
}

/** What a limit covers: everything, or the ones ticked. `undefined` until the person has said. */
export type Limit = 'all' | readonly string[] | undefined;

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
  readonly chosen: Limit;
  readonly onChange: (chosen: Limit) => void;
}) {
  const name = useId();
  const ticked = chosen === 'all' ? undefined : chosen;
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
            checked={isAll ? chosen === 'all' : ticked !== undefined}
            onChange={() => {
              onChange(isAll ? 'all' : []);
            }}
          />
          {label}
        </label>
      ))}
      {ticked !== undefined && (
        <div className="max-h-40 overflow-y-auto ps-6">
          {options.map((option) => (
            <label
              key={option.value}
              className="flex min-h-11 items-center gap-2 text-sm"
              style={{ paddingInlineStart: `${String((option.level ?? 1) - 1)}rem` }}
            >
              <input
                type="checkbox"
                checked={ticked.includes(option.value)}
                onChange={() => {
                  onChange(
                    ticked.includes(option.value)
                      ? ticked.filter((one) => one !== option.value)
                      : [...ticked, option.value],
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
