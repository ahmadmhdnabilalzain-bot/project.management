/** What the people who run the installation switched off. Nothing stored is deleted by it. */
export interface HintStops {
  readonly all: boolean;
  readonly checks: ReadonlySet<string>;
}

export const NO_STOPS: HintStops = { all: false, checks: new Set() };
