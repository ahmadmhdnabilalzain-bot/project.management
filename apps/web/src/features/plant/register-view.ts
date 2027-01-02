import { PLANT_CATEGORIES, type PlantAsset, type PlantCertificationState } from '@pm/contracts';
import { z } from 'zod';

export const READINESS = ['not_ready', 'expiring', 'ready'] as const;
export type Readiness = (typeof READINESS)[number];

/** Which of the three piles a machine is in. */
export function readinessOf(state: PlantCertificationState): Readiness {
  if (state === 'expiring') return 'expiring';
  return state === 'certified' || state === 'not_required' ? 'ready' : 'not_ready';
}

const MAX_SEARCH_LENGTH = 100;

/** The filters live in the address, so a view can be bookmarked and sent. */
const viewSchema = z.object({
  q: z.string().trim().min(1).max(MAX_SEARCH_LENGTH).optional().catch(undefined),
  category: z.enum(PLANT_CATEGORIES).optional().catch(undefined),
  readiness: z.enum(READINESS).optional().catch(undefined),
});
export type RegisterView = z.infer<typeof viewSchema>;

/** Anything in the address that is not a filter value is ignored. */
export function readView(search: unknown): RegisterView {
  const parsed = viewSchema.safeParse(search);
  const entries = Object.entries(parsed.data ?? {}).filter(([, value]) => value !== undefined);
  return Object.fromEntries(entries);
}

export const isNarrowed = ({ q, category, readiness }: RegisterView): boolean =>
  q !== undefined || category !== undefined || readiness !== undefined;

export function narrow(assets: readonly PlantAsset[], view: RegisterView): PlantAsset[] {
  const words = view.q?.toLocaleLowerCase();
  const found = (asset: PlantAsset) =>
    words === undefined ||
    [asset.ref, asset.makeModel, asset.serialNo, asset.plateNo].some((value) =>
      value?.toLocaleLowerCase().includes(words),
    );
  return assets.filter(
    (asset) =>
      found(asset) &&
      (view.category === undefined || asset.category === view.category) &&
      (view.readiness === undefined || readinessOf(asset.certification) === view.readiness),
  );
}
