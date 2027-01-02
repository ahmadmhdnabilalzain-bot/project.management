import type * as Three from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createModelView } from './model-view';

const made = vi.hoisted(() => ({ cameras: [] as { position: { length(): number } }[] }));
// jsdom has no graphics card: the renderer is replaced, and the camera it is given is kept.
vi.mock('three', async (actual) => ({
  ...(await actual<typeof Three>()),
  WebGLRenderer: class {
    setPixelRatio = vi.fn();
    setSize = vi.fn();
    dispose = vi.fn();
    forceContextLoss = vi.fn();
    render = (_: unknown, camera: { position: { length(): number } }) => {
      made.cameras.push(camera);
    };
  },
}));
const geometry = vi.hoisted(() => ({ disposed: vi.fn() }));
vi.mock('three/examples/jsm/loaders/GLTFLoader.js', async () => {
  const three = await vi.importActual<typeof Three>('three');
  return {
    GLTFLoader: class {
      parseAsync(bytes: ArrayBuffer) {
        const size = new Uint8Array(bytes)[0] ?? 1;
        const shape = new three.BufferGeometry();
        shape.setAttribute(
          'position',
          new three.BufferAttribute(new Float32Array([0, 0, 0, size, 0, 0, 0, size, size]), 3),
        );
        shape.addEventListener('dispose', geometry.disposed);
        const scene = new three.Group();
        scene.add(new three.Mesh(shape, new three.MeshBasicMaterial()));
        scene.userData['elements'] = [[`id-${String(size)}`, 'IfcWall', null, null]];
        return Promise.resolve({ scene });
      }
    },
  };
});

const bytes = (size: number) => new Uint8Array([size]).buffer;
const distance = () => made.cameras.at(-1)?.position.length() ?? 0;

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => {
    run();
    return 0;
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('the drawing of a model', () => {
  it('stops moving the view once one was chosen, and zooms from there', async () => {
    const view = createModelView(document.createElement('canvas'));
    await view.add(0, bytes(1));
    view.look('top');
    const chosen = distance();

    await view.add(1, bytes(200));
    expect(distance()).toBe(chosen);
    view.zoom(2);

    expect(distance()).toBeLessThan(chosen);
    view.dispose();
  });

  it('still frames the first part when a button was pressed before it arrived', async () => {
    const view = createModelView(document.createElement('canvas'));
    view.look('top');
    view.zoom(2);

    await view.add(0, bytes(50));

    expect(distance()).toBeGreaterThan(50);
    view.dispose();
  });

  it('frees a part that is hidden, and lists only what is shown', async () => {
    const view = createModelView(document.createElement('canvas'));
    await view.add(0, bytes(1));
    await view.add(1, bytes(2));

    view.show(new Set([1]));

    expect(geometry.disposed).toHaveBeenCalledTimes(1);
    expect(view.elements(new Set([1])).map((element) => element.globalId)).toEqual(['id-2']);
    view.dispose();
  });
});
