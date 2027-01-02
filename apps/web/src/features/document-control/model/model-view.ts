/**
 * The drawing of a model on the screen: the one place that touches three.js. It draws only when
 * something changed, so an idle model costs a tablet no battery.
 */
import {
  Box3,
  DirectionalLight,
  HemisphereLight,
  type BufferAttribute,
  type Intersection,
  type Mesh,
  type Object3D,
  PerspectiveCamera,
  Raycaster,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { elementAt, fitDistance, type PickedElement } from './model-parts';

export type Viewpoint = 'corner' | 'top' | 'front' | 'side';

export interface ModelView {
  add(part: number, bytes: ArrayBuffer): Promise<void>;
  /** Shows these parts alone; what is hidden gives its graphics memory back. */
  show(parts: ReadonlySet<number>): void;
  /** A view somebody chose: parts that arrive later do not move it. */
  look(from: Viewpoint): void;
  /** Steps closer (above 1) or further away (below 1). */
  zoom(factor: number): void;
  /** The elements of these parts, of those that have arrived. */
  elements(parts: ReadonlySet<number>): readonly PickedElement[];
  /** The element under a point of the canvas, in its own pixels. */
  pick(x: number, y: number): PickedElement | undefined;
  resize(width: number, height: number): void;
  dispose(): void;
}

const DIRECTIONS: Record<Viewpoint, readonly [number, number, number]> = {
  corner: [1, 0.8, 1],
  // A hair off the axis: straight down leaves the camera without a defined "up".
  top: [0, 1, 0.001],
  front: [0, 0, 1],
  side: [1, 0, 0],
};
const FIELD_OF_VIEW = 45;
const MAX_PIXEL_RATIO = 2;

const isMesh = (object: Object3D): object is Mesh => (object as Partial<Mesh>).isMesh === true;

/** Throws where the browser cannot draw in three dimensions. */
export function createModelView(canvas: HTMLCanvasElement): ModelView {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO));
  const scene = new Scene();
  const sun = new DirectionalLight(0xffffff, 1.6);
  sun.position.set(1, 2, 1.5);
  scene.add(new HemisphereLight(0xffffff, 0x606060, 1.4), sun);
  const camera = new PerspectiveCamera(FIELD_OF_VIEW, 1, 0.1, 100_000);
  const controls = new OrbitControls(camera, canvas);
  // Arrows move the model and Shift with them turns it, for whoever uses no pointer.
  controls.listenToKeyEvents(canvas);
  const loader = new GLTFLoader();
  const parts = new Map<number, Object3D>();
  const elements = new Map<Object3D, unknown>();
  const everything = new Box3();
  let frame = 0;
  let isDisposed = false;
  let isTurned = false;
  // A button may be pressed before there is anything to frame.
  let isFramed = false;
  let chosen: Viewpoint = 'corner';

  // The depth that is drawn follows the camera: a zoom, a move or a narrow picture takes it far.
  const clip = () => {
    if (everything.isEmpty()) return;
    const size = everything.getSize(new Vector3()).length() || 1;
    camera.far = camera.position.distanceTo(everything.getCenter(new Vector3())) + size;
    camera.near = camera.far / 10_000;
    camera.updateProjectionMatrix();
  };

  const draw = () => {
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      clip();
      renderer.render(scene, camera);
    });
  };
  controls.addEventListener('change', draw);
  // From the first touch on, the view is the reader's: parts that arrive later do not move it.
  controls.addEventListener('start', () => {
    isTurned = true;
  });
  // The keys do not announce themselves that way.
  canvas.addEventListener('keydown', ({ code }) => {
    if (code.startsWith('Arrow')) isTurned = true;
  });

  // How far away the whole model just fits a picture of this shape.
  const fitting = (aspect: number) => {
    const radius = everything.getSize(new Vector3()).length() / 2 || 1;
    return fitDistance(radius, FIELD_OF_VIEW, aspect);
  };

  const look = (from: Viewpoint) => {
    if (everything.isEmpty()) return;
    const centre = everything.getCenter(new Vector3());
    const distance = fitting(camera.aspect);
    camera.position.copy(
      new Vector3(...DIRECTIONS[from]).normalize().multiplyScalar(distance).add(centre),
    );
    controls.target.copy(centre);
    controls.update();
    isFramed = true;
    draw();
  };

  const elementHit = ({ object, face }: Intersection): PickedElement | undefined => {
    if (!isMesh(object) || !face) return undefined;
    // The loader gives custom attributes in lower case.
    const ids = object.geometry.getAttribute('_element') as BufferAttribute | undefined;
    const owner = [...elements.keys()].find((part) => part.getObjectById(object.id) !== undefined);
    return ids && owner ? elementAt(elements.get(owner), ids.getX(face.a)) : undefined;
  };

  const release = (root: Object3D) => {
    root.traverse((object) => {
      if (!isMesh(object)) return;
      // Frees the graphics memory only: three uploads it again when the part is next drawn.
      object.geometry.dispose();
      for (const material of [object.material].flat()) material.dispose();
    });
  };

  return {
    async add(part, bytes) {
      const gltf = await loader.parseAsync(bytes, '');
      if (isDisposed) return;
      parts.set(part, gltf.scene);
      elements.set(gltf.scene, gltf.scene.userData['elements']);
      scene.add(gltf.scene);
      everything.expandByObject(gltf.scene);
      if (!isTurned || !isFramed) look(chosen);
      draw();
    },
    show(shown) {
      for (const [part, object] of parts) {
        const isShown = shown.has(part);
        if (object.visible && !isShown) release(object);
        object.visible = isShown;
      }
      draw();
    },
    look(from) {
      isTurned = true;
      chosen = from;
      look(from);
    },
    zoom(factor) {
      isTurned = true;
      camera.position.sub(controls.target).divideScalar(factor).add(controls.target);
      controls.update();
      draw();
    },
    elements(wanted) {
      return [...parts]
        .filter(([index]) => wanted.has(index))
        .flatMap(([, part]) => {
          const rows = elements.get(part);
          return Array.isArray(rows) ? rows.map((_, index) => elementAt(rows, index)) : [];
        })
        .filter((element) => element !== undefined);
    },
    pick(x, y) {
      const size = new Vector2(canvas.clientWidth, canvas.clientHeight);
      // A view asked for a moment ago may not have been drawn yet.
      camera.updateMatrixWorld();
      const ray = new Raycaster();
      ray.setFromCamera(new Vector2((x / size.x) * 2 - 1, 1 - (y / size.y) * 2), camera);
      // The ray does not know what is hidden: parts switched off are left out here.
      const hit = ray.intersectObjects([...parts.values()].filter((part) => part.visible))[0];
      return hit && elementHit(hit);
    },
    resize(width, height) {
      if (width === 0 || height === 0) return;
      renderer.setSize(width, height, false);
      // Keeps in the picture what was in it: the reader's angle and zoom, scaled to the new shape.
      if (isFramed) {
        const scale = fitting(width / height) / fitting(camera.aspect);
        camera.position.sub(controls.target).multiplyScalar(scale).add(controls.target);
        controls.update();
      }
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      draw();
    },
    dispose() {
      isDisposed = true;
      cancelAnimationFrame(frame);
      controls.dispose();
      release(scene);
      renderer.dispose();
      // Frees the graphics context now: a browser keeps only a few.
      renderer.forceContextLoss();
    },
  };
}
