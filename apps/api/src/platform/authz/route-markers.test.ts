import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { AuthorisedInService } from './authorised-in-service.decorator.js';
import { Public } from './public.decorator.js';
import { RequirePermission, TakesACopy } from './require-permission.decorator.js';
import { conflictingRouteMarkers } from './route-markers.js';

class Routes {
  @AuthorisedInService()
  plain(): string {
    return 'plain';
  }

  @AuthorisedInService()
  @Public()
  alsoPublic(): string {
    return 'alsoPublic';
  }

  @AuthorisedInService()
  @TakesACopy()
  takesACopy(): string {
    return 'takesACopy';
  }

  @AuthorisedInService()
  @RequirePermission('project:view', () => null as never)
  alsoRequiring(): string {
    return 'alsoRequiring';
  }
}

const conflictOf = (route: keyof Routes): string | null =>
  conflictingRouteMarkers(
    Object.getOwnPropertyDescriptor(Routes.prototype, route)?.value as object,
    Routes,
  );

describe('markers of a route its service authorises', () => {
  it('stands alone', () => {
    expect(conflictOf('plain')).toBeNull();
  });

  it.each([
    ['alsoPublic', 'a public marker'],
    ['takesACopy', 'a takes-a-copy marker'],
    ['alsoRequiring', 'a permission'],
  ] as const)('%s is refused: it also carries %s', (route, other) => {
    expect(conflictOf(route)).toContain(other);
  });
});
