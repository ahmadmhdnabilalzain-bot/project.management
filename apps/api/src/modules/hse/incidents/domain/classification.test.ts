import { describe, expect, it } from 'vitest';
import { classFits, gravestInjury, isSerious } from './classification.js';

describe('the class of an event', () => {
  it('follows the gravest case', () => {
    expect(gravestInjury(['first_aid', 'lost_time', 'medical_treatment'])).toBe('lost_time');
    expect(classFits('lost_time', ['first_aid', 'lost_time'])).toBe(true);
    expect(classFits('first_aid', ['first_aid', 'lost_time'])).toBe(false);
    expect(classFits('fatality', ['lost_time'])).toBe(false);
  });

  it('names no injury when nobody was hurt', () => {
    expect(gravestInjury([])).toBeNull();
    expect(classFits('near_miss', [])).toBe(true);
    expect(classFits('lost_time', [])).toBe(false);
    expect(classFits('near_miss', ['first_aid'])).toBe(false);
  });

  it.each(['lost_time', 'fatality', 'dangerous_occurrence'] as const)('%s is serious', (one) => {
    expect(isSerious(one)).toBe(true);
  });

  it('a near miss is not', () => {
    expect(isSerious('near_miss')).toBe(false);
  });
});
