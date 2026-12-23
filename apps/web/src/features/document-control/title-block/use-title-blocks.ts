import { useEffect, useRef, useState } from 'react';
import type { FileGroup } from '../drawing-files';
import { readTitleBlock, type TitleBlock } from './read';

/** The title block of each chosen drawing, by the name of its group; each set of files read once. */
export function useTitleBlocks(groups: readonly FileGroup[]) {
  const [blocks, setBlocks] = useState<Readonly<Record<string, TitleBlock | null>>>({});
  const readFiles = useRef(new Map<string, readonly File[]>());

  useEffect(() => {
    for (const group of groups) {
      const id = group.stem.toLowerCase();
      const last = readFiles.current.get(id);
      const isSame =
        last?.length === group.files.length && group.files.every((file, i) => last[i] === file);
      if (isSame) continue;
      readFiles.current.set(id, group.files);
      void readTitleBlock(group.files).then((block) => {
        // Files chosen meanwhile have a reading of their own.
        if (readFiles.current.get(id) === group.files) {
          setBlocks((current) => ({ ...current, [id]: block }));
        }
      });
    }
  }, [groups]);

  return blocks;
}
