/**
 * Who is looking. This decides what a screen shows of the example data; it is presentation, not a
 * security boundary, since all of that data is invented and travels to the browser.
 */
import { partyTypeSchema, type PartyType } from '@pm/contracts';
import seed from 'demo-seed:02-parties.yaml';
import { z } from 'zod';
import { useSignedInUser } from '../auth/session-context';
import { useShownProject } from '../../shell/projects';

export type Side = 'client' | 'consultant' | 'contractor' | 'other';

export interface Viewer {
  readonly side: Side;
  readonly partyType: PartyType;
  /** The company of `02-parties.yaml` whose eyes these are. */
  readonly companyId: string | undefined;
}

const companies = z
  .object({
    companies: z.array(z.object({ id: z.string(), name: z.string(), party_type: z.string() })),
  })
  .parse(seed).companies;

const CLIENT: readonly PartyType[] = ['developer', 'pmc', 'cost_consultant'];

export function sideOf(partyType: PartyType): Side {
  if (CLIENT.includes(partyType)) return 'client';
  if (partyType === 'main_contractor') return 'contractor';
  return partyType.endsWith('consultant') ? 'consultant' : 'other';
}

export function viewerFor(partyType: string, companyName: string | undefined): Viewer | undefined {
  const parsed = partyTypeSchema.safeParse(partyType);
  if (!parsed.success) return undefined;
  const company =
    companies.find((c) => c.name === companyName && c.party_type === parsed.data) ??
    companies.find((c) => c.party_type === parsed.data);
  return { side: sideOf(parsed.data), partyType: parsed.data, companyId: company?.id };
}

/** `undefined` until the server has said what the person is on this project: show nothing then. */
export function useViewer(): Viewer | undefined {
  const user = useSignedInUser();
  const project = useShownProject();
  if (!project) return undefined;
  const companyName = user.organisations.find(
    (o) => o.organisationId === project.organisationId,
  )?.name;
  return viewerFor(project.partyType, companyName);
}
