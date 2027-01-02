import { createTurns, type Turns } from '../../process/turns.js';
import type { OverlayCompositor } from './sandbox.js';

/**
 * The compositor, running one file at a time however many jobs ask: each run starts processes
 * that may take hundreds of megabytes. A caller that gave up while it waited starts nothing.
 */
export function oneAtATime(
  compositor: OverlayCompositor,
  inTurn: Turns = createTurns(),
): OverlayCompositor {
  return {
    canonicalize: (source, signal) => inTurn(() => compositor.canonicalize(source, signal)),
    pageFrames: (canonical, signal) => inTurn(() => compositor.pageFrames(canonical, signal)),
    compose: (job, signal) => inTurn(() => compositor.compose(job, signal)),
  };
}
