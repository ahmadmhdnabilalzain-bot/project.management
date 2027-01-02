import { useState, type DragEvent } from 'react';

const holdsFiles = (event: DragEvent) => [...event.dataTransfer.types].includes('Files');

/** Lets files be dropped on an element, as well as chosen. */
export function useFileDrop(onDrop: (files: readonly File[]) => void, isDisabled: boolean) {
  const [isOver, setOver] = useState(false);
  return {
    isOver,
    dropHandlers: {
      onDragOver: (event: DragEvent) => {
        if (!holdsFiles(event)) return;
        // Without this the browser opens the file and leaves the page, so also when disabled.
        event.preventDefault();
        setOver(!isDisabled);
      },
      onDragLeave: (event: DragEvent) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
      },
      onDrop: (event: DragEvent) => {
        if (!holdsFiles(event)) return;
        event.preventDefault();
        setOver(false);
        if (!isDisabled) onDrop([...event.dataTransfer.files]);
      },
    },
  };
}
