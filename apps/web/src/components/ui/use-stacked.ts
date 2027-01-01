import { useEffect, useState, type RefObject } from 'react';

/** Below the large screen a table that would scroll sideways shows each row on lines of its own. */
const NARROW = 1024;

export function useStacked(region: RefObject<HTMLDivElement | null>) {
  // The window width the table did not fit in; a wider window shows the columns again.
  const [misfit, setMisfit] = useState(0);
  const [width, setWidth] = useState(() => window.innerWidth);
  const isStacked = width < NARROW && misfit >= width;
  useEffect(() => {
    const resize = () => {
      setWidth(window.innerWidth);
    };
    window.addEventListener('resize', resize);
    return () => {
      window.removeEventListener('resize', resize);
    };
  }, []);
  useEffect(() => {
    const box = region.current;
    if (!box || isStacked || width >= NARROW || typeof ResizeObserver === 'undefined') return;
    // Also when rows arrive later: they may be the ones that do not fit.
    const observer = new ResizeObserver(() => {
      if (box.scrollWidth > box.clientWidth + 1) setMisfit(width);
    });
    observer.observe(box);
    if (box.firstElementChild) observer.observe(box.firstElementChild);
    return () => {
      observer.disconnect();
    };
  }, [region, isStacked, width]);
  return isStacked;
}
