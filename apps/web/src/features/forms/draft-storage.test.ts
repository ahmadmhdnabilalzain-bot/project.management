import { afterEach, describe, expect, it } from 'vitest';
import { formDraftKey, removeFormDrafts } from './draft-storage';

afterEach(() => {
  window.sessionStorage.clear();
});

describe('answers kept in the tab', () => {
  it('belong_to_one_person_and_one_form', () => {
    const storage = window.sessionStorage;
    const mine = formDraftKey('me', 'form-1');
    const theirs = formDraftKey('somebody-else', 'form-1');
    expect(mine).not.toBe(theirs);
    storage.setItem(mine, 'mine');
    storage.setItem(theirs, 'theirs');

    removeFormDrafts(storage, 'me');

    expect(storage.getItem(mine)).toBe('mine');
    expect(storage.getItem(theirs)).toBeNull();
  });
});
