/** The dots and the line of a measurement, drawn over the model so that no wall hides them. */
import {
  BufferGeometry,
  Group,
  Line,
  LineBasicMaterial,
  Points,
  PointsMaterial,
  Vector3,
} from 'three';
import type { Point } from './model-tools';

/** Stands out against the greys of a model. */
const COLOUR = 0xd4380d;
const DOT_PX = 12;

export function createMarks(pixelRatio: number) {
  const object = new Group();
  // `sizeAttenuation: false` keeps a dot the same size however far away it is.
  const dot = new PointsMaterial({
    color: COLOUR,
    size: DOT_PX * pixelRatio,
    sizeAttenuation: false,
    depthTest: false,
  });
  const stroke = new LineBasicMaterial({ color: COLOUR, depthTest: false });
  let geometry: BufferGeometry | undefined;

  const clear = () => {
    object.clear();
    geometry?.dispose();
    geometry = undefined;
  };

  return {
    object,
    show(points: readonly Point[]) {
      clear();
      if (points.length === 0) return;
      geometry = new BufferGeometry().setFromPoints(points.map((point) => new Vector3(...point)));
      const shapes = [new Points(geometry, dot)];
      for (const shape of points.length > 1 ? [...shapes, new Line(geometry, stroke)] : shapes) {
        shape.renderOrder = 1;
        object.add(shape);
      }
    },
    dispose() {
      clear();
      dot.dispose();
      stroke.dispose();
    },
  };
}
