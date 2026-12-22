import { Inject, Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { DiscoveryService, MetadataScanner } from '@nestjs/core';
import { conflictingRouteMarkers } from './route-markers.js';

/** Stops the start when a route's authorisation markers contradict each other. */
@Injectable()
export class RouteMarkerCheck implements OnApplicationBootstrap {
  constructor(
    @Inject(DiscoveryService) private readonly discovery: DiscoveryService,
    @Inject(MetadataScanner) private readonly scanner: MetadataScanner,
  ) {}

  onApplicationBootstrap(): void {
    for (const { instance, metatype } of this.discovery.getControllers()) {
      if (instance === undefined || instance === null || !metatype) {
        continue;
      }
      const prototype = Object.getPrototypeOf(instance) as Record<string, object | undefined>;
      for (const name of this.scanner.getAllMethodNames(prototype)) {
        const handler = prototype[name];
        const conflict = handler === undefined ? null : conflictingRouteMarkers(handler, metatype);
        if (conflict !== null) {
          throw new Error(`${metatype.name}.${name}: ${conflict}`);
        }
      }
    }
  }
}
