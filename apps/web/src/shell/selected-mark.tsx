import { CheckIcon } from '../components/ui';
import { cx } from '../components/ui/class-names';

/**
 * The check at the end of the chosen row of a list, so the choice does not rest on colour alone.
 * Decorative: the row says it with `aria-current`. An unchosen row keeps the space, so names and
 * codes line up.
 */
export function SelectedMark({ isSelected }: { readonly isSelected: boolean }) {
  return <CheckIcon className={cx('size-4 shrink-0', !isSelected && 'invisible')} />;
}
