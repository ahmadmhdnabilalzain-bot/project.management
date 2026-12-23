import { render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useStacked } from './use-stacked';

function Table({ needs }: { readonly needs: number }) {
  const region = useRef<HTMLDivElement | null>(null);
  const isStacked = useStacked(region);
  return (
    <div
      ref={(box) => {
        if (box) {
          Object.defineProperty(box, 'scrollWidth', { value: needs, configurable: true });
          Object.defineProperty(box, 'clientWidth', { value: 560, configurable: true });
        }
        region.current = box;
      }}
    >
      {isStacked ? 'stacked' : 'in columns'}
    </div>
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

/** jsdom lays nothing out: the observer reports as soon as it is asked to look. */
class Observer {
  constructor(private report: () => void) {}
  observe() {
    this.report();
  }
  disconnect() {
    this.report = () => undefined;
  }
}

describe('a table that does not fit', () => {
  it.each([
    [834, 700, 'stacked'],
    [834, 560, 'in columns'],
    [1440, 1500, 'in columns'],
  ])('at %i px needing %i is shown %s', (window_, needs, shown) => {
    vi.stubGlobal('innerWidth', window_);
    vi.stubGlobal('ResizeObserver', Observer);
    render(<Table needs={needs} />);
    expect(screen.getByText(shown)).toBeInTheDocument();
  });
});
