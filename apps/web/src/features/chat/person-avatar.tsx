import { ChatIcon } from '../../components/ui';

const TINTS = [
  'bg-avatar-1 text-avatar-ink-1',
  'bg-avatar-2 text-avatar-ink-2',
  'bg-avatar-3 text-avatar-ink-3',
  'bg-avatar-4 text-avatar-ink-4',
  'bg-avatar-5 text-avatar-ink-5',
  'bg-avatar-6 text-avatar-ink-6',
  'bg-avatar-7 text-avatar-ink-7',
  'bg-avatar-8 text-avatar-ink-8',
] as const;

const graphemes = new Intl.Segmenter();

/** The first letter of the first and of the last word, whole graphemes in any script. */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/u);
  const picked = words.length > 1 ? [words[0], words.at(-1)] : [words[0]];
  const letters = picked.map((word) => [...graphemes.segment(word ?? '')][0]?.segment ?? '');
  // A zero-width non-joiner keeps two Arabic letters from joining into a word.
  return letters.join('‌').toLocaleUpperCase();
}

/** The same person keeps the same tint everywhere. */
const tintOf = (id: string): string => {
  let sum = 0;
  for (const character of id) sum = (sum * 31 + (character.codePointAt(0) ?? 0)) % 9973;
  return TINTS[sum % TINTS.length] ?? TINTS[0];
};

/** Decorative: the name stands beside it. */
export function PersonAvatar({ id, name }: { readonly id: string; readonly name: string }) {
  return (
    <span
      aria-hidden="true"
      className={`grid size-9 shrink-0 place-items-center rounded-full text-xs font-semibold ${tintOf(id)}`}
    >
      {initialsOf(name)}
    </span>
  );
}

/** A channel is a subject, not a person: a square with the chat mark. */
export function ChannelMark() {
  return (
    <span
      aria-hidden="true"
      className="grid size-9 shrink-0 place-items-center rounded-control border border-card-line bg-surface-2 text-text-muted"
    >
      <ChatIcon className="size-4" />
    </span>
  );
}
