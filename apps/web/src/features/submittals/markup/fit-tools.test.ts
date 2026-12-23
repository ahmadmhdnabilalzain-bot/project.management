import { describe, expect, it } from 'vitest';
import { fitTools } from './fit-tools';
import { TOOLS } from './tools';

const all = TOOLS.map((entry) => entry.tool);

describe('the tools in the bar', () => {
  it('are all there when there is room', () => {
    expect(fitTools(all, true, 800)).toEqual({ inBar: all, underMore: [], hasHistory: true });
  });

  it('give up the rarely used shapes first, in the order of the bar', () => {
    const { inBar, underMore } = fitTools(all, true, 480);
    expect(underMore).toContain('highlight');
    expect(underMore).toContain('rectangle');
    expect(inBar).toEqual(all.filter((tool) => !underMore.includes(tool)));
  });

  it('never take more than the room, and lose none', () => {
    for (let width = 230; width < 700; width += 10) {
      const { inBar, underMore, hasHistory } = fitTools(all, true, width);
      const buttons = inBar.length + (underMore.length > 0 ? 1 : 0) + (hasHistory ? 3 : 1);
      expect(buttons * 46 + 24).toBeLessThanOrEqual(Math.max(width, 4 * 46 + 24));
      expect([...inBar, ...underMore].sort()).toEqual([...all].sort());
    }
  });
});
