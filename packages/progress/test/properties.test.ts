import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  NANO_TOTAL,
  buildTree,
  computeEffectiveWeights,
  distributeLargestRemainder,
  rollUp,
  type WbsNodeInput,
  type WbsTree,
} from '../src/index.js';

/** A random weighted tree: node i (i >= 1) hangs under a random earlier node. */
interface Scenario {
  readonly nodes: WbsNodeInput[];
  readonly weights: Map<string, number>;
  readonly leafPpm: Map<string, number>;
}

const MAX_NODES = 14;

const scenario = fc
  .record({
    parents: fc.array(fc.nat(), { minLength: 1, maxLength: MAX_NODES }),
    rawWeights: fc.array(fc.integer({ min: 1, max: 1000 }), {
      minLength: MAX_NODES,
      maxLength: MAX_NODES,
    }),
    ppm: fc.array(fc.integer({ min: 0, max: 1_000_000 }), {
      minLength: MAX_NODES + 1,
      maxLength: MAX_NODES + 1,
    }),
  })
  .map(({ parents, rawWeights, ppm }): Scenario => {
    const nodes: WbsNodeInput[] = [{ id: 'n0', parentId: null, code: 'N0', sortOrder: 0 }];
    parents.forEach((parent, i) => {
      const id = `n${i + 1}`;
      nodes.push({ id, parentId: `n${parent % (i + 1)}`, code: id.toUpperCase(), sortOrder: i });
    });
    const tree = buildTree(nodes);
    const weights = new Map<string, number>();
    for (const id of tree.preorder) {
      const kids = tree.children.get(id) ?? [];
      if (kids.length === 0) continue;
      const shares = distributeLargestRemainder(kids.map((_, i) => rawWeights[i] ?? 1));
      kids.forEach((kid, i) => weights.set(kid, shares[i] ?? 0));
    }
    const leafPpm = new Map<string, number>();
    tree.preorder.forEach((id, i) => {
      if ((tree.children.get(id) ?? []).length === 0) leafPpm.set(id, ppm[i] ?? 0);
    });
    return { nodes, weights, leafPpm };
  });

function setup(s: Scenario): { tree: WbsTree; nano: ReadonlyMap<string, bigint> } {
  const tree = buildTree(s.nodes);
  return { tree, nano: computeEffectiveWeights(tree, s.weights).nanoByLeaf };
}

function leavesUnder(tree: WbsTree, id: string): string[] {
  const kids = tree.children.get(id) ?? [];
  return kids.length === 0 ? [id] : kids.flatMap((kid) => leavesUnder(tree, kid));
}

describe('effective weights (property)', () => {
  it('nano_weights_sum_to_exactly_one_billion', () => {
    fc.assert(
      fc.property(scenario, (s) => {
        const { nano } = setup(s);
        expect([...nano.values()].reduce((a, b) => a + b, 0n)).toBe(NANO_TOTAL);
      }),
    );
  });

  it('is within one nano of the exact path product, and the extra nano goes to the largest fractions', () => {
    fc.assert(
      fc.property(scenario, (s) => {
        const { tree, nano } = setup(s);
        // Independent oracle: exact rational weight of each leaf as numerator / 10^(4 * depth).
        const exact = (id: string): { num: bigint; den: bigint } => {
          let num = 1n;
          let den = 1n;
          for (let at: string | null = id; at !== null; at = tree.nodes.get(at)?.parentId ?? null) {
            if (at === tree.rootId) break;
            num *= BigInt(s.weights.get(at) ?? 0);
            den *= 10_000n;
          }
          return { num: num * NANO_TOTAL, den };
        };
        const winners: string[] = [];
        const losers: string[] = [];
        for (const [id, value] of nano) {
          const { num, den } = exact(id);
          const floor = num / den;
          expect([floor, floor + 1n]).toContain(value);
          (value === floor ? losers : winners).push(id);
        }
        // Largest remainder: every winner's fraction is at least every loser's; on equal fractions
        // the winner comes earlier in tree order.
        const order = new Map(tree.preorder.map((id, i) => [id, i]));
        for (const w of winners) {
          for (const l of losers) {
            const a = exact(w);
            const b = exact(l);
            const left = (a.num % a.den) * b.den;
            const right = (b.num % b.den) * a.den;
            expect(
              left > right || (left === right && (order.get(w) ?? 0) < (order.get(l) ?? 0)),
            ).toBe(true);
          }
        }
      }),
    );
  });
});

describe('roll-up properties (design §2.5)', () => {
  it('1. every node lies between the smallest and largest weighted leaf under it', () => {
    fc.assert(
      fc.property(scenario, (s) => {
        const { tree, nano } = setup(s);
        const { byNode } = rollUp(tree, nano, s.leafPpm);
        for (const id of tree.preorder) {
          const values = leavesUnder(tree, id)
            .filter((leaf) => (nano.get(leaf) ?? 0n) > 0n)
            .map((leaf) => s.leafPpm.get(leaf) ?? 0);
          const ppm = byNode.get(id)?.ppm ?? null;
          if (values.length === 0) {
            expect(ppm).toBeNull();
            continue;
          }
          expect(ppm).toBeGreaterThanOrEqual(Math.min(...values));
          expect(ppm).toBeLessThanOrEqual(Math.max(...values));
          expect(ppm).toBeGreaterThanOrEqual(0);
          expect(ppm).toBeLessThanOrEqual(1_000_000);
        }
      }),
    );
  });

  it('monotone: raising one leaf never lowers any node', () => {
    fc.assert(
      fc.property(scenario, fc.nat(), fc.integer({ min: 1, max: 1_000_000 }), (s, pick, bump) => {
        const { tree, nano } = setup(s);
        const leaves = [...s.leafPpm.keys()];
        const leaf = leaves[pick % leaves.length] ?? '';
        const raised = new Map(s.leafPpm);
        raised.set(leaf, Math.min(1_000_000, (s.leafPpm.get(leaf) ?? 0) + bump));
        const before = rollUp(tree, nano, s.leafPpm).byNode;
        const after = rollUp(tree, nano, raised).byNode;
        for (const id of tree.preorder) {
          expect(after.get(id)?.ppm ?? 0).toBeGreaterThanOrEqual(before.get(id)?.ppm ?? 0);
        }
      }),
    );
  });

  it('is invariant under reordering the input nodes', () => {
    fc.assert(
      fc.property(scenario, fc.infiniteStream(fc.nat()), (s, stream) => {
        const shuffled = [...s.nodes];
        for (let i = shuffled.length - 1; i > 0; i -= 1) {
          const j = stream.next().value % (i + 1);
          const left = shuffled[i];
          const right = shuffled[j];
          if (left === undefined || right === undefined)
            throw new Error('shuffle index out of range');
          shuffled[i] = right;
          shuffled[j] = left;
        }
        const original = setup(s);
        const reordered = setup({ ...s, nodes: shuffled });
        expect([...reordered.nano]).toEqual([...original.nano]);
        const a = rollUp(original.tree, original.nano, s.leafPpm).byNode;
        const b = rollUp(reordered.tree, reordered.nano, s.leafPpm).byNode;
        expect([...b]).toEqual([...a]);
      }),
    );
  });

  it('3. adding the same constant to every leaf adds it to every node', () => {
    fc.assert(
      fc.property(scenario, fc.integer({ min: 0, max: 1_000_000 }), (s, k) => {
        const { tree, nano } = setup(s);
        const low = new Map([...s.leafPpm].map(([id, ppm]) => [id, Math.min(ppm, 1_000_000 - k)]));
        const high = new Map([...low].map(([id, ppm]) => [id, ppm + k]));
        const a = rollUp(tree, nano, low).byNode;
        const b = rollUp(tree, nano, high).byNode;
        for (const id of tree.preorder) {
          const base = a.get(id)?.ppm;
          expect(b.get(id)?.ppm).toBe(base === null || base === undefined ? null : base + k);
        }
      }),
    );
  });

  it('4. the numerator is exactly linear in the leaf values', () => {
    fc.assert(
      fc.property(scenario, scenario, (s, other) => {
        const { tree, nano } = setup(s);
        const ppmA = new Map<string, number>();
        const ppmB = new Map<string, number>();
        const ppmSum = new Map<string, number>();
        [...s.leafPpm.keys()].forEach((id, i) => {
          const a = Math.floor((s.leafPpm.get(id) ?? 0) / 2);
          const b = Math.floor(([...other.leafPpm.values()][i] ?? 0) / 2);
          ppmA.set(id, a);
          ppmB.set(id, b);
          ppmSum.set(id, a + b);
        });
        const numA = rollUp(tree, nano, ppmA).byNode;
        const numB = rollUp(tree, nano, ppmB).byNode;
        const numSum = rollUp(tree, nano, ppmSum).byNode;
        for (const id of tree.preorder) {
          expect((numA.get(id)?.num ?? 0n) + (numB.get(id)?.num ?? 0n)).toBe(numSum.get(id)?.num);
        }
      }),
    );
  });

  it('2. normalising a draft whose weights share a common factor gives the same bp', () => {
    fc.assert(
      fc.property(
        fc
          .array(fc.integer({ min: 0, max: 1000 }), { minLength: 1, maxLength: 12 })
          .filter((xs) => xs.some((x) => x > 0)),
        fc.integer({ min: 1, max: 1000 }),
        (draft, factor) => {
          expect(distributeLargestRemainder(draft.map((x) => x * factor))).toEqual(
            distributeLargestRemainder(draft),
          );
        },
      ),
    );
  });

  it('5. a package equals the same package treated as its own project, when its weight is large enough', () => {
    // The design says "within 1 ppm". That holds only while each leaf's one-nano rounding is small
    // next to the package weight: error <= leaves × 10^6 / wsub ppm. The precondition below states
    // it. Without it (a very light package) the two can differ by far more than 1 ppm.
    fc.assert(
      fc.property(scenario, (s) => {
        const { tree, nano } = setup(s);
        const whole = rollUp(tree, nano, s.leafPpm).byNode;
        for (const id of tree.preorder) {
          const leaves = leavesUnder(tree, id);
          const wsub = whole.get(id)?.wsub ?? 0n;
          if (id === tree.rootId || leaves.length < 2 || wsub < BigInt(leaves.length) * 2_000_000n)
            continue;
          const subNodes: WbsNodeInput[] = [];
          const collect = (at: string, parent: string | null): void => {
            const node = tree.nodes.get(at);
            if (node === undefined) return;
            subNodes.push({ ...node, parentId: parent });
            (tree.children.get(at) ?? []).forEach((kid) => {
              collect(kid, at);
            });
          };
          collect(id, null);
          const subTree = buildTree(subNodes);
          const subWeights = new Map(
            [...s.weights].filter(([key]) => subTree.nodes.has(key) && key !== id),
          );
          const alone = computeEffectiveWeights(subTree, subWeights).nanoByLeaf;
          const subPpm = new Map([...s.leafPpm].filter(([key]) => subTree.nodes.has(key)));
          const standalone = rollUp(subTree, alone, subPpm).byNode.get(id)?.ppm ?? -10;
          expect(Math.abs(standalone - (whole.get(id)?.ppm ?? 0))).toBeLessThanOrEqual(1);
        }
      }),
    );
  });
});
