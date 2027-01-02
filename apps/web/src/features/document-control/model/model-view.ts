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
  Plane,
  Raycaster,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { createMarks } from './model-marks';
import { elementAt, fitDistance, type PickedElement } from './model-parts';
import { AXIS_INDEX, nearestWithin, type Cut, type Point } from './model-tools';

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
  /** The place of the model under that point, caught by a corner beside it. */
  point(x: number, y: number): Point | undefined;
  /** Draws the model up to the cut, or whole. What is cut away cannot be pressed. */
  cut(at: Cut | undefined): void;
  /** Dots for these places, joined when there are two. */
  mark(points: readonly Point[]): void;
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
/** How near a press must be to a corner to be taken as that corner: a fingertip, in CSS pixels. */
const SNAP_PX = 24;
/** A hit on the face of the cut itself counts as kept. */
const CUT_SLACK_M = 0.001;

const isMesh = (object: Object3D): object is Mesh => (object as Partial<Mesh>).isMesh === true;

/** Throws where the browser cannot draw in three dimensions. */
export function createModelView(canvas: HTMLCanvasElement): ModelView {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO));
  const scene = new Scene();
  const sun = new DirectionalLight(0xffffff, 1.6);
  sun.position.set(1, 2, 1.5);
  const marks = createMarks(Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO));
  scene.add(new HemisphereLight(0xffffff, 0x606060, 1.4), sun, marks.object);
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
  let section: Cut | undefined;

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

  const isKept = (place: Vector3) =>
    section === undefined ||
    place.getComponent(AXIS_INDEX[section.axis]) <= section.value + CUT_SLACK_M;

  // What is seen under a point of the canvas: nothing that is hidden or cut away.
  const hitAt = (x: number, y: number) => {
    // A view asked for a moment ago may not have been drawn yet.
    camera.updateMatrixWorld();
    const ray = new Raycaster();
    ray.setFromCamera(
      new Vector2((x / canvas.clientWidth) * 2 - 1, 1 - (y / canvas.clientHeight) * 2),
      camera,
    );
    // The ray knows neither: both are left out here.
    const shown = [...parts.values()].filter((part) => part.visible);
    return ray.intersectObjects(shown).find((hit) => isKept(hit.point));
  };

  // The corners of the triangle that was hit, with where each is on the picture.
  const cornersOf = ({ object, face }: Intersection) => {
    if (!isMesh(object) || !face) return [];
    const positions = object.geometry.getAttribute('position');
    return [face.a, face.b, face.c]
      .map((index) =>
        new Vector3().fromBufferAttribute(positions, index).applyMatrix4(object.matrixWorld),
      )
      .filter(isKept)
      .map((corner) => {
        const seen = corner.clone().project(camera);
        return {
          point: corner.toArray(),
          x: ((seen.x + 1) / 2) * canvas.clientWidth,
          y: ((1 - seen.y) / 2) * canvas.clientHeight,
        };
      });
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
      const hit = hitAt(x, y);
      return hit && elementHit(hit);
    },
    point(x, y) {
      const hit = hitAt(x, y);
      return hit && (nearestWithin(cornersOf(hit), { x, y }, SNAP_PX) ?? hit.point.toArray());
    },
    cut(at) {
      section = at;
      const normal = new Vector3();
      if (at) normal.setComponent(AXIS_INDEX[at.axis], -1);
      // Keeps what lies on the near side: -value along the axis plus the constant is not negative.
      renderer.clippingPlanes = at ? [new Plane(normal, at.value + CUT_SLACK_M)] : [];
      draw();
    },
    mark(points) {
      marks.show(points);
      draw();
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
      marks.dispose();
      renderer.dispose();
      // Frees the graphics context now: a browser keeps only a few.
      renderer.forceContextLoss();
    },
  };
}
