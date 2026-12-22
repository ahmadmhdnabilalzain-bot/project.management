import { type AbacConditions, abacConditionsSchema } from '@pm/contracts';
import type { RoleAssignment } from '@pm/policy';

export type RoleLists = Pick<RoleAssignment, 'disciplines' | 'locationPrefixes'>;

/** The node ids a role's stored conditions name, for the path lookup. */
export function locationIdsOf(roles: readonly { readonly abacConditions: unknown }[]): string[] {
  const ids = roles.flatMap((role) => {
    const parsed = abacConditionsSchema.safeParse(role.abacConditions);
    const locations = parsed.success ? parsed.data.locations : undefined;
    return Array.isArray(locations) ? locations : [];
  });
  return [...new Set(ids)];
}

/**
 * The lists the policy reads, or null when the stored value cannot be applied safely: an unknown
 * shape, or a location list of which nothing is left (which would otherwise read as no restriction).
 */
export function roleLists(
  stored: unknown,
  locationPaths: ReadonlyMap<string, string>,
): RoleLists | null {
  const parsed = abacConditionsSchema.safeParse(stored);
  if (!parsed.success) return null;
  const { disciplines, locations }: AbacConditions = parsed.data;
  const paths = Array.isArray(locations)
    ? locations.flatMap((id) => locationPaths.get(id) ?? [])
    : locations;
  if (Array.isArray(paths) && paths.length === 0) return null;
  return {
    ...(disciplines === undefined ? {} : { disciplines }),
    ...(paths === undefined ? {} : { locationPrefixes: paths }),
  };
}
