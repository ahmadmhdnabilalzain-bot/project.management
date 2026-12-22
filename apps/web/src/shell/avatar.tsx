import { PersonIcon } from '../components/ui';

/** The first letter as a reader sees it: a whole grapheme, in any script. */
export function initialOf(name: string | null): string | undefined {
  const trimmed = name?.trim();
  if (!trimmed) return undefined;
  const [first] = new Intl.Segmenter().segment(trimmed);
  return first?.segment.toLocaleUpperCase();
}

/** Decorative: the control around it carries the person's name. */
export function Avatar({ name }: { readonly name: string | null }) {
  const initial = initialOf(name);
  return (
    <span
      aria-hidden="true"
      className="grid size-7 shrink-0 place-items-center rounded-full bg-avatar-1 text-xs font-medium text-avatar-ink-1"
    >
      {initial ?? <PersonIcon className="size-4" />}
    </span>
  );
}
