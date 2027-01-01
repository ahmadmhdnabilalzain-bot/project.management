/**
 * While something fills the window, the rest of the page takes no focus and is not read out: what
 * is covered must not be reached by keyboard.
 */
import { useEffect, type RefObject } from 'react';

export function useOnlyHere(ref: RefObject<HTMLElement | null>, isOn: boolean): void {
  useEffect(() => {
    if (!isOn) return undefined;
    const made: Element[] = [];
    for (let node = ref.current; node && node !== document.body; node = node.parentElement) {
      for (const other of node.parentElement?.children ?? []) {
        if (other === node || other.hasAttribute('inert')) continue;
        other.setAttribute('inert', '');
        made.push(other);
      }
    }
    return () => {
      for (const element of made) element.removeAttribute('inert');
    };
  }, [ref, isOn]);
}
