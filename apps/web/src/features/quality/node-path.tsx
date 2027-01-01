import type { InspectionNode } from '@pm/contracts';
import { useNames } from './names';

/**
 * "AR · Architecture / L1 · Slab": what it is part of, then the thing itself. Each code and name is
 * isolated on its own, so that an Arabic line wraps in reading order.
 */
export function NodePath({ node: { parents, ...node } }: { readonly node: InspectionNode }) {
  const { name } = useNames();
  return [...parents, node].map((part, index) => (
    <span key={part.code}>
      {index > 0 && ' / '}
      <bdi dir="ltr">{part.code}</bdi> · <bdi>{name(part)}</bdi>
    </span>
  ));
}
