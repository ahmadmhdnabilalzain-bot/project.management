/**
 * The money data, in one file per viewer (`data/`): everyone loads `shared`, which holds no
 * amount; the developer loads `developer`; a contractor loads its own. So no claim amount and no
 * subcontract sum is even in the memory of a developer's or a consultant's browser (L-062, L-055).
 */
import { useQuery } from '@tanstack/react-query';
import partiesSeed from 'demo-seed:02-parties.yaml';
import { z } from 'zod';
import { resolveSeed, uaeToday } from '../seed';
import { onWorkingDays } from '../working-days';
import type { Viewer } from '../viewer';
import {
  contractorFile,
  developerFile,
  sharedFile,
  type claim,
  type claimAmounts,
  type variation,
  type price,
  type contract,
  type contractSum,
  type fine,
  type quantity,
  type budgetLine,
  type planMonth,
  type costLine,
  type subcontract,
  type order,
  type invoice,
  type cashMonth,
  type security,
} from './schemas';

export type Claim = z.infer<typeof claim> & { readonly amounts?: z.infer<typeof claimAmounts> };
export type Variation = z.infer<typeof variation> & { readonly price?: z.infer<typeof price> };
export type Contract = z.infer<typeof contract> & { readonly sum?: z.infer<typeof contractSum> };
export type Fine = z.infer<typeof fine> & { readonly amount_aed?: number };
export type Quantity = z.infer<typeof quantity>;
export type CostLine = z.infer<typeof costLine>;
export type Order = z.infer<typeof order>;
export type Invoice = z.infer<typeof invoice>;
export type Security = z.infer<typeof security>;

export interface MoneyData {
  readonly claims: readonly Claim[];
  readonly variations: readonly Variation[];
  readonly contracts: readonly Contract[];
  readonly quantities: readonly Quantity[];
  readonly fines: readonly Fine[];
  readonly project_budget: readonly z.infer<typeof budgetLine>[];
  readonly payment_plan: readonly z.infer<typeof planMonth>[];
  readonly cost_lines: readonly CostLine[];
  readonly subcontracts: readonly z.infer<typeof subcontract>[];
  readonly orders: readonly Order[];
  readonly invoices: readonly Invoice[];
  readonly cash_flow: readonly z.infer<typeof cashMonth>[];
  readonly securities: readonly Security[];
}

/**
 * The records of what people did fall on their working days; contract dates and the plan stay as
 * written, so that the handover day is the same on every page of the demo.
 */
function dated(file: unknown, today: string): unknown {
  const office = ['claims', 'variations', 'invoices', 'fines'];
  const rows = Object.entries(file as Readonly<Record<string, unknown>>).map(([name, list]) => [
    name,
    office.includes(name)
      ? onWorkingDays(list, today, 'office')
      : name === 'orders'
        ? onWorkingDays(list, today, 'site')
        : name === 'securities'
          ? (list as readonly Readonly<Record<string, unknown>>[]).map((row) => ({
              ...row,
              // A request is something a person did; the policy's own dates stay.
              ...(onWorkingDays(
                {
                  extension_asked_day: row['extension_asked_day'],
                  renewal_asked_day: row['renewal_asked_day'],
                },
                today,
                'office',
              ) as object),
            }))
          : list,
  ]);
  return resolveSeed(Object.fromEntries(rows), today, (each) => each);
}

const byId = <T extends { readonly id: string }>(rows: readonly T[]): readonly T[] => [
  ...new Map(rows.map((row) => [row.id, row])).values(),
];

/** One picture of the money from the files a viewer loaded. */
export function mergeMoney(
  files: {
    readonly shared: unknown;
    readonly developer?: unknown;
    readonly contractors?: readonly unknown[];
  },
  today: string = uaeToday(),
): MoneyData {
  const shared = sharedFile.parse(dated(files.shared, today));
  const developer =
    files.developer === undefined ? undefined : developerFile.parse(dated(files.developer, today));
  const own = (files.contractors ?? []).map((file) => contractorFile.parse(dated(file, today)));
  const all = [...(developer ? [developer] : []), ...own];
  const sums = all.flatMap((file) => file.contract_sums);
  const prices = [...own, ...(developer ? [developer] : [])].flatMap((f) => f.variation_prices);
  const fineAmounts = all.flatMap((file) => file.fine_amounts);
  const amounts = own.flatMap((file) => file.claim_amounts);
  return {
    claims: shared.claims.map((each) => {
      const found = amounts.find((a) => a.claim === each.id);
      return found ? { ...each, amounts: found } : each;
    }),
    variations: shared.variations.map((each) => {
      const found = prices.find((p) => p.variation === each.id);
      return found ? { ...each, price: found } : each;
    }),
    contracts: shared.contracts.map((each) => {
      const found = sums.find((s) => s.contract === each.id);
      return found ? { ...each, sum: found } : each;
    }),
    fines: shared.fines.map((each) => {
      const found = fineAmounts.find((a) => a.fine === each.id);
      return found ? { ...each, amount_aed: found.amount_aed } : each;
    }),
    quantities: shared.quantities,
    project_budget: developer?.project_budget ?? [],
    payment_plan: developer?.payment_plan ?? [],
    cost_lines: own.flatMap((file) => file.cost_lines),
    subcontracts: own.flatMap((file) => file.subcontracts),
    orders: own.flatMap((file) => file.orders),
    invoices: own.flatMap((file) => file.invoices),
    cash_flow: own.flatMap((file) => file.cash_flow),
    securities: byId(all.flatMap((file) => file.securities)),
  };
}

const CONTRACTOR_FILES: Readonly<Record<string, () => Promise<{ default: unknown }>>> = {
  'gc-ironbark': () => import('./data/gc-ironbark.yaml'),
  'mep-palmcool': () => import('./data/mep-palmcool.yaml'),
};

/** Only the files this viewer may have are ever requested. */
export async function loadMoney(viewer: Viewer, today: string = uaeToday()): Promise<MoneyData> {
  const own = viewer.side === 'contractor' ? CONTRACTOR_FILES[viewer.companyId ?? ''] : undefined;
  const [shared, developer, contractor] = await Promise.all([
    import('./data/shared.yaml'),
    viewer.partyType === 'developer' ? import('./data/developer.yaml') : undefined,
    own?.(),
  ]);
  return mergeMoney(
    {
      shared: shared.default,
      ...(developer ? { developer: developer.default } : {}),
      ...(contractor ? { contractors: [contractor.default] } : {}),
    },
    today,
  );
}

/** `undefined` while it loads. */
export function useMoney(viewer: Viewer | undefined): MoneyData | undefined {
  const today = uaeToday();
  return useQuery({
    queryKey: ['showcase-money', viewer?.partyType, viewer?.companyId, today],
    queryFn: () => (viewer ? loadMoney(viewer, today) : Promise.reject(new Error('no viewer'))),
    enabled: viewer !== undefined,
    staleTime: Infinity,
  }).data;
}

const companies = z
  .object({ companies: z.array(z.object({ id: z.string(), name: z.string() })) })
  .parse(partiesSeed).companies;

export const companyName = (id: string): string =>
  companies.find((company) => company.id === id)?.name ?? id;
