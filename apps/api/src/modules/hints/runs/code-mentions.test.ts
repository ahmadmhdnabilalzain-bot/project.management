import { describe, expect, it } from 'vitest';
import { namesACode } from './code-mentions.js';

const CODES = ['FX-FIRE'];

describe('words that name a code, a clause or a standard', () => {
  it.each([
    'Clause 9.9 asks for a rating.',
    'Clauses 9.9 ask for a rating.',
    'See cl. 9.9.',
    'See Sec 9.',
    'Art. 12 applies.',
    'Section no. 5 applies.',
    'Per § 4 of it.',
    'NFPA 13 asks for sprinklers.',
    'Not to BS9999.',
    'FX-FIRE asks for a rating.',
    'Cla\u200Buse 9 applies.',
    'Ｃlause 9 applies.',
    'بند 9 يتطلب تصنيفًا.',
    'المادة رقم ٩ تنطبق.',
    'راجع للبند 9.',
    'البند أ-5 ينطبق.',
    'Section R302.5 applies.',
    'Section A4.2 applies.',
    'Sections 4.2, 9.9 and 12 apply.',
    'See code SBC-201.',
    'Required by the fire code.',
    'Per nfpa no. 13.',
    'BS-EN 1366 is not met.',
    'ASTM E119 rating missing.',
    'المادة رقم (٩) تنطبق.',
    'وفقًا لبند العزل.',
    'وبند العزل ينطبق.',
    'ورد ببند العزل.',
    'فالبند ينطبق.',
    'وللبند ملحق.',
    'وللمادة 9 ملحق.',
    'المَادَّة 9 تنطبق.',
    'البـــند ينطبق.',
    'FX\u2010FIRE asks for a rating.',
    'FX\u2011FIRE asks for a rating.',
    'FX\u2013FIRE asks for a rating.',
    'FX\u2212FIRE asks for a rating.',
    'NFPA\u201313 asks for sprinklers.',
    'Section \u2014 5 applies.',
  ])('are found: %s', (message) => {
    expect(namesACode(message, CODES)).toBe(true);
  });

  it.each([
    'Sheet AR-101 is called out and is not in the set.',
    'Door D 12 has no schedule entry.',
    'The wall is 200 mm on plan and 150 mm in the cut.',
    'The section of the slab is 200 mm.',
    'The external wall material is not named in the legend.',
    'المادة غير مذكورة في مفتاح الرسم.',
  ])('are not seen in words about the drawing: %s', (message) => {
    expect(namesACode(message, CODES)).toBe(false);
  });
});
