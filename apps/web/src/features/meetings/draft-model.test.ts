import { describe, expect, it } from 'vitest';
import { blankItem, formOf, inputOf, missingOf } from './draft-model';

const action = {
  ...blankItem('action', 'k1'),
  text: 'Send the method statement',
  company: 'c1',
  dueOn: '2027-01-05',
};

describe('the draft of an item', () => {
  it('names what is still missing', () => {
    expect(missingOf(blankItem('action', 'k'))).toEqual(['text', 'company', 'dueOn']);
    expect(missingOf(blankItem('decision', 'k'))).toEqual(['text', 'side']);
    expect(missingOf(action)).toEqual([]);
  });

  it('keeps Arabic text as Arabic', () => {
    expect(inputOf({ ...action, text: 'أرسلوا بيان الطريقة' })).toMatchObject({
      textEn: null,
      textAr: 'أرسلوا بيان الطريقة',
    });
  });

  it('comes back as it was sent', () => {
    expect(formOf(inputOf(action))).toEqual(action);
  });

  it('sends nothing of an action on a note', () => {
    expect(inputOf({ ...action, kind: 'note' }).action).toBeNull();
  });
});
