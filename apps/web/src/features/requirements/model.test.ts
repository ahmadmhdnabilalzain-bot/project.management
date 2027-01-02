import type { RequirementBody } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { emptyClause, formOf, saveOf, type DraftForm } from './model';

const SECTION = '5ec5ec00-0000-4000-8000-000000000001';
const text = { en: 'Head', ar: 'الضغط' };
const clause = (number: string) => ({ clause: number, text, mandatory: true });

const body: RequirementBody = {
  orEqual: true,
  clauses: [
    { ...clause('1'), kind: 'at_least', value: 85.5, unit: 'dB' },
    { ...clause('2'), kind: 'between', min: -5, max: 55, unit: '°C' },
    { ...clause('3'), kind: 'one_of', options: ['White', 'Red'] },
    { ...clause('4'), kind: 'yes_no', expected: false },
    { ...clause('5'), kind: 'standard', standards: ['EN 54-7', 'ISO 1'], match: 'any' },
    { ...clause('6'), kind: 'judged' },
  ],
  makers: [{ name: 'Northwind', origin: null, note: 'Addressable only' }],
  certificates: [{ kind: 'civil_defence', label: { en: 'Civil Defence', ar: 'الدفاع المدني' } }],
};
const header = {
  nameEn: 'Pumps',
  nameAr: 'المضخات',
  disciplineCode: 'MEC',
  specSectionId: SECTION,
};
const form = (): DraftForm => formOf({ ...header, body });

describe('the form of a draft', () => {
  it('saves what it was filled from, whatever the kinds of its clauses', () => {
    expect(saveOf(form())).toEqual({ ok: true, save: { ...header, body } });
  });

  it('names every field that cannot be saved', () => {
    const wrong = form();
    const result = saveOf({
      ...wrong,
      nameEn: ' ',
      specSectionId: '',
      clauses: [
        { ...emptyClause(), clause: '1', textEn: 'a', textAr: 'ا', value: '', unit: 'm' },
        { ...emptyClause(), clause: '2', textEn: 'b', textAr: 'ب', value: '1,5', unit: '' },
      ],
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect([...result.errors.keys()].sort()).toEqual(
      [
        'body.clauses.0.value',
        'body.clauses.1.unit',
        'body.clauses.1.value',
        'nameEn',
        'specSectionId',
      ].sort(),
    );
    expect(result.errors.get('nameEn')).toBe('required');
    expect(result.errors.get('body.clauses.1.value')).toBe('invalid');
  });

  it('tells an amount of money apart', () => {
    const result = saveOf({ ...form(), nameEn: 'Pumps at AED 4,500' });

    expect(result.ok ? undefined : result.errors.get('nameEn')).toBe('money');
  });

  it('refuses a clause number or a maker that is there twice', () => {
    const doubled = form();
    const result = saveOf({
      ...doubled,
      clauses: [...doubled.clauses, ...doubled.clauses.slice(0, 1)],
      makers: [...doubled.makers, ...doubled.makers],
    });

    expect(result.ok ? [] : [...result.errors]).toEqual([
      ['body.clauses', 'twice'],
      ['body.makers', 'twice'],
    ]);
  });
});
