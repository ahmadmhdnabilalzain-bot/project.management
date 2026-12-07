import { describe, expect, it, vi } from 'vitest';
import { createStub } from './create-stub.js';

interface Greeter {
  greet(name: string): string;
  farewell(name: string): string;
}

describe('createStub', () => {
  it('returns the stubbed implementation', () => {
    const greet = vi.fn((name: string) => `hi ${name}`);

    const stub = createStub<Greeter>({ greet });

    expect(stub.greet('Ada')).toBe('hi Ada');
    expect(greet).toHaveBeenCalledWith('Ada');
  });

  it('throws, naming the member, when code touches something that was not stubbed', () => {
    const stub = createStub<Greeter>({ greet: () => 'hi' });

    expect(() => stub.farewell('Ada')).toThrow('"farewell" was used but not stubbed');
  });

  it('can be awaited without being mistaken for a thenable', async () => {
    const stub = createStub<Greeter>({ greet: () => 'hi' });

    await expect(Promise.resolve(stub)).resolves.toBe(stub);
  });
});
