import type * as Three from 'three';
import { Vector3 } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createModelView } from './model-view';

interface Eye {
  position: { x: number; y: number; z: number; length(): number };
  quaternion: { toArray(): number[] };
  far: number;
}
const made = vi.hoisted(() => ({ cameras: [] as Eye[], planes: [] as unknown[] }));
// jsdom has no graphics card: the renderer is replaced, and the camera it is given is kept.
vi.mock('three', async (actual) => ({
  ...(await actual<typeof Three>()),
  WebGLRenderer: class {
    setPixelRatio = vi.fn();
    setSize = vi.fn();
    dispose = vi.fn();
    forceContextLoss = vi.fn();
    clippingPlanes: unknown[] = [];
    render = (_: unknown, camera: Eye) => {
      made.cameras.push(camera);
      made.planes = this.clippingPlanes;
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
        shape.setAttribute('_element', new three.BufferAttribute(new Float32Array(3), 1));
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

  it('steps back when the picture gets narrow, and returns when it is wide again', async () => {
    const view = createModelView(document.createElement('canvas'));
    view.resize(800, 400);
    await view.add(0, bytes(50));
    view.zoom(2);
    const wide = distance();

    view.resize(200, 400);
    expect(distance()).toBeGreaterThan(wide * 1.5);
    view.resize(800, 400);

    expect(distance()).toBeCloseTo(wide);
    view.dispose();
  });

  it('never cuts the model off behind, however far the camera has gone', async () => {
    const view = createModelView(document.createElement('canvas'));
    view.resize(800, 400);
    await view.add(0, bytes(50));
    // The far corner of the model (50 across) is half its diagonal behind the centre.
    const beyond = () => {
      const { x, y, z } = made.cameras.at(-1)?.position ?? { x: 0, y: 0, z: 0 };
      return (made.cameras.at(-1)?.far ?? 0) - Math.hypot(x - 25, y - 25, z - 25);
    };

    view.resize(32, 400);
    expect(beyond()).toBeGreaterThan(44);
    view.zoom(0.01);

    expect(beyond()).toBeGreaterThan(44);
    view.dispose();
  });

  it('is turned with Shift and the arrow keys, and then stays where it was put', async () => {
    const canvas = document.createElement('canvas');
    Object.defineProperty(canvas, 'clientHeight', { value: 400 });
    const view = createModelView(canvas);
    await view.add(0, bytes(1));
    const angle = () =>
      made.cameras
        .at(-1)
        ?.quaternion.toArray()
        .map((v) => v.toFixed(4));
    const before = angle();

    canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowLeft', shiftKey: true }));
    // Which way it looks, not where it is: moving sideways would change the place alone.
    expect(angle()).not.toEqual(before);
    const turned = made.cameras.at(-1)?.position.x;
    await view.add(1, bytes(200));

    expect(made.cameras.at(-1)?.position.x).toBeCloseTo(turned ?? 0);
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

  // A canvas of a known size: a press is given in its pixels.
  const sized = () => {
    const canvas = document.createElement('canvas');
    Object.defineProperty(canvas, 'clientWidth', { value: 400 });
    Object.defineProperty(canvas, 'clientHeight', { value: 400 });
    return canvas;
  };
  /** Where a point of the model is on the picture, by the camera that drew it. */
  const onScreen = (x: number, y: number, z: number) => {
    const camera = made.cameras.at(-1) as unknown as Three.PerspectiveCamera;
    camera.updateMatrixWorld();
    const seen = new Vector3(x, y, z).project(camera);
    return { x: ((seen.x + 1) / 2) * 400, y: ((1 - seen.y) / 2) * 400 };
  };

  /** The one triangle of `bytes(10)` seen from the front: (0,0,0), (10,0,0), (0,10,10). */
  const front = async () => {
    const view = createModelView(sized());
    view.resize(400, 400);
    await view.add(0, bytes(10));
    view.look('front');
    return view;
  };

  it('snaps a measured point to the corner beside the press', async () => {
    const view = await front();
    // Just inside the lower left corner of the triangle.
    const corner = onScreen(0, 0, 0);

    expect(view.point(corner.x + 6, corner.y - 4)).toEqual([0, 0, 0]);
    view.dispose();
  });

  it('measures where the press is when no corner is near, and nothing beside the model', async () => {
    const view = await front();
    const inside = onScreen(4, 3, 3);

    const [x, y, z] = view.point(inside.x, inside.y) ?? [NaN, NaN, NaN];

    expect([x, y, z]).toEqual([expect.closeTo(4, 1), expect.closeTo(3, 1), expect.closeTo(3, 1)]);
    expect(view.point(1, 1)).toBeUndefined();
    view.dispose();
  });

  it('presses through what was cut away', async () => {
    const view = await front();
    const inside = onScreen(4, 3, 3);

    expect(view.pick(inside.x, inside.y)?.globalId).toBe('id-10');
    view.cut({ axis: 'y', value: 2 });

    expect(made.planes).toHaveLength(1);
    expect(view.pick(inside.x, inside.y)).toBeUndefined();
    expect(view.point(inside.x, inside.y)).toBeUndefined();
    view.cut(undefined);
    expect(made.planes).toHaveLength(0);
    expect(view.pick(inside.x, inside.y)?.globalId).toBe('id-10');
    view.dispose();
  });
});
