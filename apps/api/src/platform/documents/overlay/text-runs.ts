/**
 * A line of mixed Arabic and Latin, cut into the runs that are drawn one after the other from the
 * left. A font shapes and orders an Arabic run by itself, but not digits or Latin inside it, so
 * those are runs of their own. Enough for names; it is not the whole Unicode algorithm.
 */

/** Arabic letters and marks, without the Arabic-Indic digits. */
const LETTER = '[\\u0600-\\u065F\\u066A-\\u06EF\\u06FA-\\u06FF\\u0750-\\u077F\\u08A0-\\u08FF]';
const ARABIC = new RegExp(`${LETTER}+(?:\\s+${LETTER}+)*`, 'gu');
const STRONG = new RegExp(`${LETTER}|\\p{Script=Latin}`, 'u');

export interface TextRun {
  readonly text: string;
  readonly arabic: boolean;
}

/** Neighbours in one script are one run. */
function joined(runs: readonly TextRun[]): TextRun[] {
  return runs.reduce<TextRun[]>((all, run) => {
    const last = all.at(-1);
    if (last?.arabic !== run.arabic) return [...all, run];
    return [...all.slice(0, -1), { text: last.text + run.text, arabic: run.arabic }];
  }, []);
}

export function visualRuns(line: string): TextRun[] {
  const runs: TextRun[] = [];
  // Spaces are runs of their own, so that they stay between their neighbours when turned round.
  const add = (text: string, arabic: boolean): void => {
    const parts = arabic ? [text] : (/^(\s*)(.*?)(\s*)$/su.exec(text)?.slice(1) ?? [text]);
    for (const part of parts) if (part !== '') runs.push({ text: part, arabic });
  };
  let done = 0;
  for (const match of line.matchAll(ARABIC)) {
    add(line.slice(done, match.index), false);
    add(match[0], true);
    done = match.index + match[0].length;
  }
  add(line.slice(done), false);
  const first = STRONG.exec(line)?.[0];
  const rightToLeft = first?.match(new RegExp(LETTER, 'u')) != null;
  return rightToLeft ? runs.reverse() : joined(runs);
}
