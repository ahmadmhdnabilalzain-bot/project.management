import { SetMetadata } from '@nestjs/common';
import { IS_PUBLIC_KEY } from './public.decorator.js';
import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { AuthorisedInService } from './authorised-in-service.decorator.js';
import { CompanyRoute } from './company-route.decorator.js';
import { Public } from './public.decorator.js';
import { RequireOwnData } from './require-own-data.decorator.js';
import { RequireReference } from './require-reference.decorator.js';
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

  @AuthorisedInService()
  @CompanyRoute()
  alsoCompany(): string {
    return 'alsoCompany';
  }

  @AuthorisedInService()
  @RequireReference('document_type:view')
  alsoReference(): string {
    return 'alsoReference';
  }
}

@SetMetadata(IS_PUBLIC_KEY, true)
class ClassLevel {
  @AuthorisedInService()
  inService(): string {
    return 'inService';
  }

  @RequirePermission('project:view', () => null as never)
  requiring(): string {
    return 'requiring';
  }
}

class PublicWithOther {
  @Public()
  @RequireReference('document_type:view')
  reference(): string {
    return 'reference';
  }

  @Public()
  @RequireOwnData('notification:view')
  ownData(): string {
    return 'ownData';
  }

  @Public()
  @CompanyRoute()
  company(): string {
    return 'company';
  }
}

class PublicWithPermission {
  @Public()
  @RequirePermission('project:view', () => null as never)
  both(): string {
    return 'both';
  }
}

const methodOf = (owner: { prototype: object }, name: string): object =>
  Object.getOwnPropertyDescriptor(owner.prototype, name)?.value as object;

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
    ['alsoCompany', 'a company marker'],
    ['alsoReference', 'a reference permission'],
  ] as const)('%s is refused: it also carries %s', (route, other) => {
    expect(conflictOf(route)).toContain(other);
  });
});

describe('markers on the class and on public routes', () => {
  it('reads the class as well as the handler', () => {
    expect(conflictingRouteMarkers(methodOf(ClassLevel, 'inService'), ClassLevel)).toContain(
      'a public marker',
    );
  });

  it.each([
    [ClassLevel, 'requiring'],
    [PublicWithPermission, 'both'],
  ])('refuses a public route that also needs a permission', (owner, name) => {
    expect(conflictingRouteMarkers(methodOf(owner, name), owner)).toBe(
      'A public route also carries a permission.',
    );
  });
});

describe('a public route with a marker the guard would never read', () => {
  it.each([
    ['reference', 'a reference permission'],
    ['ownData', 'an own-data permission'],
    ['company', 'a company marker'],
  ])('%s is refused: it also carries %s', (name, other) => {
    expect(conflictingRouteMarkers(methodOf(PublicWithOther, name), PublicWithOther)).toBe(
      `A public route also carries ${other}.`,
    );
  });
});
