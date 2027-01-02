/** Only what other code calls; the browser tests build their part with the converter's own writer. */
export function toGlb(
  elements: readonly {
    readonly about: readonly (string | null)[];
    readonly shapes: readonly {
      readonly color: readonly [number, number, number, number];
      readonly positions: Float32Array;
      readonly indices: Uint32Array;
    }[];
  }[],
): Buffer;
