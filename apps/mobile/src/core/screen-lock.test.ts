import { describe, expect, it } from 'vitest';
import { MemoryStore } from './memory-store';
import type { Store } from './ports';
import { LEFT_KEY, LOCK_AFTER_MS, ScreenLock, type DeviceLock } from './screen-lock';

function phone({ set = true, store = new MemoryStore() }: { set?: boolean; store?: Store } = {}) {
  let time = 1_000_000;
  const device = { set, answer: true, asked: 0, broken: false };
  const reports: string[] = [];
  const port: DeviceLock = {
    isSet: () =>
      device.broken ? Promise.reject(new Error('no answer')) : Promise.resolve(device.set),
    ask: () => {
      device.asked += 1;
      return Promise.resolve(device.answer);
    },
  };
  const start = () =>
    new ScreenLock({
      store,
      device: port,
      now: () => time,
      report: (message) => reports.push(message),
    });
  return {
    device,
    store,
    reports,
    start,
    wait: (ms: number) => {
      time += ms;
    },
  };
}

/** An app that is open: started, asked and answered. */
async function opened(given = phone()) {
  const lock = given.start();
  await lock.comeBack();
  await lock.unlock('Unlock');
  return { ...given, lock };
}

describe('the screen lock', () => {
  it('asks when the app starts and nothing says when it was left', async () => {
    const lock = phone().start();
    expect(lock.current()).toBe('checking');

    await lock.comeBack();

    expect(lock.current()).toBe('locked');
  });

  it('stays locked until the phone accepts the person', async () => {
    const { device, start } = phone();
    const lock = start();
    await lock.comeBack();
    device.answer = false;
    await lock.unlock('Unlock');
    expect(lock.current()).toBe('locked');

    device.answer = true;
    await lock.unlock('Unlock');
    expect(lock.current()).toBe('open');
  });

  it('asks again after fifteen minutes away, and not before', async () => {
    const { lock, wait } = await opened();

    await lock.leave();
    wait(LOCK_AFTER_MS - 1);
    await lock.comeBack();
    expect(lock.current()).toBe('open');

    await lock.leave();
    wait(LOCK_AFTER_MS);
    await lock.comeBack();
    expect(lock.current()).toBe('locked');
  });

  it('covers the app as soon as it is left, before anything is asked', async () => {
    const { lock } = await opened();

    await lock.leave();

    expect(lock.current()).toBe('away');
  });

  it('counts the time away from a sign-in that finished behind the background', async () => {
    const { start, wait } = phone();
    const lock = start();
    await lock.comeBack();
    await lock.leave();

    await lock.signedIn();
    expect(lock.current()).toBe('away');
    wait(LOCK_AFTER_MS);
    await lock.comeBack();

    expect(lock.current()).toBe('locked');
  });

  it('opens on return when the phone accepted the person while the app was behind', async () => {
    const { start, wait } = phone();
    const lock = start();
    await lock.comeBack();
    // The phone's own code screen sends the app to the background.
    await lock.leave();
    await lock.unlock('Unlock');
    expect(lock.current()).toBe('away');

    wait(1);
    await lock.comeBack();

    expect(lock.current()).toBe('open');
  });

  it('opens at once when it is unlocked after having been away and back', async () => {
    const { start } = phone();
    const lock = start();
    await lock.comeBack();
    await lock.leave();
    await lock.comeBack();

    await lock.unlock('Unlock');

    expect(lock.current()).toBe('open');
  });

  it('asks when the clock was turned back', async () => {
    const { lock, wait } = await opened();
    await lock.leave();
    wait(-1);

    await lock.comeBack();

    expect(lock.current()).toBe('locked');
  });

  it('is not opened by leaving a locked app and coming straight back', async () => {
    const { start, store } = phone();
    const lock = start();
    await lock.comeBack();

    await lock.leave();
    await lock.comeBack();

    expect(lock.current()).toBe('locked');
    expect(await store.read(LEFT_KEY)).toBeNull();
  });

  it('is not opened by leaving a locked app and starting it again', async () => {
    const { start } = phone();
    const lock = start();
    await lock.comeBack();
    await lock.leave();

    const restarted = start();
    await restarted.comeBack();

    expect(restarted.current()).toBe('locked');
  });

  it('stays locked once locked, however recently it was left', async () => {
    const { lock, device } = await opened();
    await lock.leave();
    device.broken = true;
    await lock.comeBack();
    device.broken = false;

    await lock.comeBack();

    expect(lock.current()).toBe('locked');
  });

  it('remembers across a restart when an open app was left', async () => {
    const { lock, start, wait } = await opened();
    await lock.leave();
    wait(LOCK_AFTER_MS - 1);

    const restarted = start();
    await restarted.comeBack();

    expect(restarted.current()).toBe('open');
  });

  it('asks after a restart of an app that was never left, as after a crash', async () => {
    const { lock, start, wait } = await opened();
    await lock.leave();
    await lock.comeBack();
    wait(1);

    const restarted = start();
    await restarted.comeBack();

    expect(restarted.current()).toBe('locked');
  });

  it('stays open when the phone only reports the app active again', async () => {
    const { lock } = await opened();

    await lock.comeBack();

    expect(lock.current()).toBe('open');
  });

  it('counts the time away even when the moment could not be stored', async () => {
    const store = new MemoryStore();
    store.write = () => Promise.reject(new Error('keystore'));
    const { lock, wait, reports } = await opened(phone({ store }));

    await lock.leave();
    wait(LOCK_AFTER_MS);
    await lock.comeBack();

    expect(lock.current()).toBe('locked');
    expect(reports).toHaveLength(1);

    await lock.unlock('Unlock');
    await lock.leave();
    wait(1);
    await lock.comeBack();
    expect(lock.current()).toBe('open');
  });

  it('shows nothing on a phone without a screen lock, until one is set', async () => {
    const { device, start } = phone({ set: false });
    const lock = start();
    await lock.comeBack();
    await lock.signedIn();
    await lock.unlock('Unlock');
    expect(lock.current()).toBe('no-lock');
    expect(device.asked).toBe(0);

    device.set = true;
    await lock.comeBack();
    expect(lock.current()).toBe('locked');
  });

  it('notices that the screen lock was taken off', async () => {
    const { lock, device } = await opened();
    await lock.leave();
    device.set = false;

    await lock.comeBack();

    expect(lock.current()).toBe('no-lock');
  });

  it('does not ask somebody who has just signed in', async () => {
    const { start, store } = phone();
    const lock = start();
    await lock.comeBack();

    await lock.signedIn();

    expect(lock.current()).toBe('open');
    expect(await store.read(LEFT_KEY)).toBeNull();
  });

  it('locks, and says why, when the phone cannot answer', async () => {
    const { lock, device, reports } = await opened();
    device.broken = true;

    await lock.comeBack();

    expect(lock.current()).toBe('locked');
    expect(reports).toEqual(['The screen lock could not be checked']);
  });

  it('asks once however often it is pressed', async () => {
    const { device, start } = phone();
    const lock = start();
    await lock.comeBack();

    await Promise.all([lock.unlock('Unlock'), lock.unlock('Unlock')]);

    expect(device.asked).toBe(1);
  });

  it('tells whoever listens when it changes, until they stop listening', async () => {
    const lock = phone().start();
    const seen: string[] = [];
    const stop = lock.subscribe(() => seen.push(lock.current()));
    await lock.comeBack();
    stop();
    await lock.unlock('Unlock');

    expect(seen).toEqual(['locked']);
  });
});
