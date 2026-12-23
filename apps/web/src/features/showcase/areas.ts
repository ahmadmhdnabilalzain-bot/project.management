import type { Area } from './define-area';
import type { Viewer } from './viewer';

/** Every `<folder>/area.ts`, in menu order. `_example` is for tests and for reading. */
export const AREAS: readonly Area[] = Object.values(
  import.meta.glob<Area>(['./*/area.ts', '!./_*/area.ts'], { eager: true, import: 'area' }),
).sort((a, b) => a.order - b.order);

export const pagesFor = (area: Area, viewer: Viewer) =>
  area.pages.filter((page) => page.isFor?.(viewer) ?? true);
