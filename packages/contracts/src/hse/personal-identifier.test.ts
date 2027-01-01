import { describe, expect, it } from 'vitest';
import { containsPersonalIdentifier } from './personal-identifier.js';

// Invented numbers that only have the shape of the real ones.
describe('a personal identifier in free text', () => {
  it.each([
    'ID 784-1990-1234567-1 of the worker',
    '784 1990 1234567 1',
    '784199012345671',
    'رقم الهوية ٧٨٤-١٩٩٠-١٢٣٤٥٦٧-١',
    '۷۸۴-۱۹۹۰-۱۲۳۴۵۶۷-۱',
    '784–1990–1234567–1',
    '784-1990-\u200f1234567-1',
    'Passport no. N1234567',
    'passport: 12345678',
    'جواز السفر رقم ١٢٣٤٥٦٧',
  ])('is found in %j', (text) => {
    expect(containsPersonalIdentifier(text)).toBe(true);
  });

  it.each([
    'A hand tool fell from level 12; nobody was hurt.',
    'Crane 784 lifted 1990 kg.',
    'Serial 9784199012345671 of the harness.',
    'The passport office is on level 2.',
    'Permit PTW-HT1-0001 was suspended at 10:30 on 2027-01-01.',
    'سقطت أداة يدوية من الطابق ١٢',
  ])('is not seen in %j', (text) => {
    expect(containsPersonalIdentifier(text)).toBe(false);
  });
});
