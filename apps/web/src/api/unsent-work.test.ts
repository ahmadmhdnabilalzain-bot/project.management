import { afterEach, describe, expect, it, vi } from 'vitest';
import { forgetOthers, forgetUnsent, holdUnsent, sendUnsent } from './unsent-work';

const ME = '0190c7a1-0000-7000-8000-000000000001';
const THEM = '0190c7a1-0000-7000-8000-000000000002';

afterEach(() => {
  sessionStorage.clear();
});

describe('unsent work on a shared computer', () => {
  it('is forgotten in every other tab when a person signs out', async () => {
    const otherTab = new BroadcastChannel('pm.unsent');
    const heard = new Promise((resolve) => {
      otherTab.onmessage = (event: MessageEvent) => {
        resolve(event.data);
      };
    });
    forgetUnsent();
    await expect(heard).resolves.toBe('forget');
    otherTab.close();
  });

  it('is forgotten here when another tab signs out', async () => {
    const drop = vi.fn();
    holdUnsent({ send: () => Promise.resolve(), drop });
    sessionStorage.setItem(`pm.markup:${ME}:org:rev:file`, '{}');
    sessionStorage.setItem('pm.signing.step', '{}');
    sessionStorage.setItem('pm.other', 'stays');
    const otherTab = new BroadcastChannel('pm.unsent');
    otherTab.postMessage('forget');
    await vi.waitFor(() => {
      expect(drop).toHaveBeenCalled();
    });
    expect(Object.keys(sessionStorage)).toEqual(['pm.other']);
    otherTab.close();
  });

  it('of another person is removed when someone signs in', () => {
    const mine = [`pm.markup:${ME}:org:rev:file`, `pm.markup-note:${ME}:org:rev`];
    for (const key of mine) sessionStorage.setItem(key, '{}');
    sessionStorage.setItem(`pm.markup:${THEM}:org:rev:file`, '{}');
    sessionStorage.setItem(`pm.markup-note:${THEM}:org:rev`, '{}');
    sessionStorage.setItem('pm.signing.a', JSON.stringify({ identityId: THEM }));
    sessionStorage.setItem('pm.signing.b', JSON.stringify({ identityId: ME }));
    forgetOthers(ME);
    expect(Object.keys(sessionStorage).sort()).toEqual([...mine, 'pm.signing.b'].sort());
  });
});

describe('answers of a form that only this tab holds', () => {
  it('are_counted_as_unsent_so_that_signing_out_asks_first', async () => {
    await expect(sendUnsent()).resolves.toBe(true);
    sessionStorage.setItem(`pm.form-draft.${ME}:a-form`, '{}');
    await expect(sendUnsent()).resolves.toBe(false);
  });
});
