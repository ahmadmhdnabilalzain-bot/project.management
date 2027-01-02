/** A drawing whose model is ready: one storey that holds one box, by the converter's own writer. */
import type { Page } from '@playwright/test';
import { toGlb } from '../../api/model-converter/write-parts.mjs';
import { PROJECT, fakeServer } from './support';

export const HOME = `/projects/${PROJECT.projectId}`;
export const MODEL = `${HOME}/document-control/drawings/d/model/r`;
/** Metres along x, y (up) and z. */
export const BOX = [4, 3, 2] as const;

// Corner `i` takes the far side of x, y and z where bit 0, 1 and 2 of `i` is set.
const CORNERS = Array.from({ length: 8 }, (_, i) =>
  BOX.map((length, axis) => ((i >> axis) & 1) * length),
).flat();
/** Two triangles a face. The front and back faces are split from the lower left corner. */
const FACES = [
  [4, 5, 7, 4, 7, 6],
  [0, 3, 1, 0, 2, 3],
  [1, 3, 7, 1, 7, 5],
  [0, 4, 6, 0, 6, 2],
  [2, 6, 7, 2, 7, 3],
  [0, 1, 5, 0, 5, 4],
].flat();

const glb = toGlb([
  {
    about: ['0000000000000000000001', 'IFCWALL', 'Box', null],
    shapes: [
      {
        color: [0.7, 0.72, 0.75, 1],
        positions: Float32Array.from(CORNERS),
        indices: Uint32Array.from(FACES),
      },
    ],
  },
]);

const manifest = {
  version: 1,
  offset: [0, 0, 0],
  elements: 1,
  triangles: 12,
  parts: [
    {
      storey: 'Ground',
      level: 0,
      elements: 1,
      triangles: 12,
      bytes: glb.length,
      min: [0, 0, 0],
      max: BOX,
    },
  ],
};

/** A signed-in person whose drawing has a model that is ready. */
export async function readyModel(page: Page) {
  await fakeServer(page, { signedIn: true });
  const answers: readonly [string, object][] = [
    [
      '/revisions/r/model',
      { model: { status: 'ready', failureCode: null, mayPrepareAgain: false, manifest } },
    ],
    [
      '/revisions/r/model/parts/0',
      { url: 'http://127.0.0.1:5173/e2e-model-part.glb', expiresAt: '2099-01-01T00:00:00Z' },
    ],
  ];
  for (const [path, json] of answers) {
    await page.route(
      (url) => url.pathname.endsWith(path),
      (route) => route.fulfill({ json }),
    );
  }
  await page.route('**/e2e-model-part.glb', (route) =>
    route.fulfill({ body: glb, contentType: 'model/gltf-binary' }),
  );
}
