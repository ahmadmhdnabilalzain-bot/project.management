import { useEffect, useRef, useState } from 'react';
import type { FileGroup } from '../drawing-files';
import { READ_AT_ONCE } from './limits';
import { readTitleBlock, type TitleBlock } from './read';

/** Runs what it is given, a few at a time, in the order given. */
function createQueue(width: number) {
  const waiting: (() => Promise<void>)[] = [];
  let running = 0;
  const next = () => {
    while (running < width && waiting.length > 0) {
      const task = waiting.shift();
      if (!task) return;
      running += 1;
      void task().finally(() => {
        running -= 1;
        next();
      });
    }
  };
  return (task: () => Promise<void>) => {
    waiting.push(task);
    next();
  };
}

/** The title block of each chosen drawing, by the name of its group; each set of files read once. */
export function useTitleBlocks(groups: readonly FileGroup[]) {
  const [blocks, setBlocks] = useState<Readonly<Record<string, TitleBlock | null>>>({});
  const readFiles = useRef(new Map<string, readonly File[]>());
  const [enqueue] = useState(() => createQueue(READ_AT_ONCE));

  useEffect(() => {
    for (const group of groups) {
      const id = group.stem.toLowerCase();
      const last = readFiles.current.get(id);
      const isSame =
        last?.length === group.files.length && group.files.every((file, i) => last[i] === file);
      if (isSame) continue;
      readFiles.current.set(id, group.files);
      // What the earlier files said is not said of these.
      setBlocks((current) =>
        Object.fromEntries(Object.entries(current).filter(([name]) => name !== id)),
      );
      // Replaced before or while it is read, a set of files has a reading of its own.
      const isCurrent = () => readFiles.current.get(id) === group.files;
      enqueue(async () => {
        if (!isCurrent()) return;
        const block = await readTitleBlock(group.files);
        if (isCurrent()) setBlocks((current) => ({ ...current, [id]: block }));
      });
    }
  }, [groups, enqueue]);

  return blocks;
}
