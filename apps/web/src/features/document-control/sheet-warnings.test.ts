import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { logger } from '../../observability/logger';
import { LIBRARY_WARNING } from './sheet-dropped';
import { watchWarnings } from './sheet-warnings';

/* eslint-disable no-console -- what is tested is the listening to the console */
const port = () => new EventTarget() as unknown as Worker;
const tell = (to: Worker, warning: string) =>
  to.dispatchEvent(new MessageEvent('message', { data: { type: LIBRARY_WARNING, warning } }));

describe('watchWarnings', () => {
  const original = vi.fn();
  let real: typeof console.warn;
  beforeEach(() => {
    real = console.warn;
    console.warn = original;
  });
  afterEach(() => {
    console.warn = real;
    vi.restoreAllMocks();
  });

  it('hears the worker and the page, and logs each kind once without what it quotes', () => {
    const logged = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const onProblem = vi.fn();
    const worker = port();
    const stop = watchWarnings(worker, onProblem);

    tell(worker, 'Warning: Unknown command "Tower A".');
    tell(worker, 'Warning: Unknown command "Tower B".');
    console.warn("Warning: Dependent image isn't ready yet");
    console.warn('something the app itself says');

    expect(onProblem).toHaveBeenCalledTimes(3);
    expect(logged.mock.calls.map(([, fields]) => fields)).toEqual([
      { kind: 'Unknown command' },
      { kind: "Dependent image isn't ready yet" },
    ]);
    expect(original).toHaveBeenCalledTimes(2);
    stop();
  });

  it('logs a colour fallback once and reports nothing missing', () => {
    const logged = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const onProblem = vi.fn();
    const worker = port();
    const stop = watchWarnings(worker, onProblem);

    tell(worker, 'Warning: CMYK fallback: DeviceCMYK');
    tell(worker, 'Warning: CMYK fallback: DeviceCMYK');

    expect(onProblem).not.toHaveBeenCalled();
    expect(logged.mock.calls.map(([message]) => message)).toEqual([
      'The sheet’s colours are approximate.',
    ]);
    stop();
  });

  it('leaves the console and the worker as they were', () => {
    const onProblem = vi.fn();
    const worker = port();
    watchWarnings(worker, onProblem)();

    tell(worker, 'Warning: late');
    console.warn('Warning: late');

    expect(console.warn).toBe(original);
    expect(onProblem).not.toHaveBeenCalled();
  });
});
