import { type ComponentType, lazy, type LazyExoticComponent } from 'react';
import { describeError, logger } from '../observability/logger';

/**
 * A part of a page that travels apart. If it does not arrive, as without a signal, `missing`
 * stands in its place and the rest of the page stays, with whatever was being written on it. The
 * browser does not ask for a failed module again: only loading the page afresh brings it.
 */
export function lazyPart<Props extends object>(
  load: () => Promise<ComponentType<Props>>,
  missing: ComponentType<Props>,
): LazyExoticComponent<ComponentType<Props>> {
  return lazy(async () => ({
    default: await load().catch((error: unknown) => {
      logger.warn('A part of the page could not be loaded.', describeError(error));
      return missing;
    }),
  }));
}
