import { describe, expect, it, vi } from 'vitest';
import { VariationCommands, type VariationCommand } from './variation.commands.js';

describe('a variation command', () => {
  it('is refused before its key is looked up, so a replay tells nothing', () => {
    const execute = vi.fn();
    const commands = new VariationCommands({ execute }, { may: () => false });
    const command = { caller: {}, scope: {}, headers: {} } as unknown as VariationCommand;
    const route = { template: '/', params: {}, status: 200, permission: 'variation:submit' };

    expect(() => commands.run(command, route as never, vi.fn())).toThrow(
      expect.objectContaining({ code: 'FORBIDDEN' }) as Error,
    );
    expect(execute).not.toHaveBeenCalled();
  });
});
