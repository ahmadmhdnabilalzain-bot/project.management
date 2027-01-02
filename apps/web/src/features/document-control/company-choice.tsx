import type { DrawingOptions } from '@pm/contracts';

/** A tick box for each company, with the most that one request takes. */
export function CompanyChoice({
  legend,
  companies,
  chosen,
  onChange,
  limit = Infinity,
  disabled = false,
}: {
  readonly legend: string;
  readonly companies: DrawingOptions['recipients'];
  readonly chosen: readonly string[];
  readonly onChange: (chosen: readonly string[]) => void;
  readonly limit?: number;
  readonly disabled?: boolean;
}) {
  return (
    <fieldset className="flex flex-col gap-2" disabled={disabled}>
      <legend className="sr-only">{legend}</legend>
      {companies.map((company) => {
        const isChosen = chosen.includes(company.organisationId);
        return (
          <label key={company.organisationId} className="flex min-h-11 items-center gap-3">
            <input
              type="checkbox"
              className="size-5 accent-accent"
              checked={isChosen}
              disabled={!isChosen && chosen.length >= limit}
              onChange={(event) => {
                onChange(
                  event.target.checked
                    ? [...chosen, company.organisationId]
                    : chosen.filter((id) => id !== company.organisationId),
                );
              }}
            />
            <bdi>{company.name}</bdi>
          </label>
        );
      })}
    </fieldset>
  );
}
