import { describe, expect, it } from 'vitest';
import {
  certificateState,
  certificationOf,
  eligibilityOf,
  needsCertificate,
} from './certification.js';

const TODAY = '2027-03-01';
const certificate = (
  over: Partial<Parameters<typeof certificationOf>[1][number]> = {},
): Parameters<typeof certificationOf>[1][number] => ({
  certificateType: 'third_party_examination',
  id: 'c-1',
  status: 'verified',
  serialNoOnCertificate: 'SN-1',
  validFrom: '2027-01-01',
  validTo: '2027-12-31',
  ...over,
});
const crane = { category: 'tower_crane', certRequired: true, serialNo: 'SN-1' } as const;
const of = (...certificates: ReturnType<typeof certificate>[]) =>
  certificationOf(crane, certificates, TODAY);

describe('needsCertificate', () => {
  it('asks it of lifting machines, pressure vessels and scaffolds only', () => {
    expect(
      (['tower_crane', 'hoist', 'scaffold', 'pressure_vessel'] as const).map(needsCertificate),
    ).toEqual([true, true, true, true]);
    expect((['excavator', 'truck', 'generator', 'other'] as const).map(needsCertificate)).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });
});

describe('certificateState', () => {
  it('is valid on its last day and expired the day after', () => {
    expect(certificateState(certificate({ validTo: TODAY }), TODAY)).toBe('expiring');
    expect(certificateState(certificate({ validTo: '2027-02-28' }), TODAY)).toBe('expired');
  });

  it('is expiring from 60 days before the last day', () => {
    expect(certificateState(certificate({ validTo: '2027-04-30' }), TODAY)).toBe('expiring');
    expect(certificateState(certificate({ validTo: '2027-05-01' }), TODAY)).toBe('verified');
  });

  it('keeps what was decided when the certificate was never verified', () => {
    const old = { validTo: '2027-02-01' };
    expect(certificateState(certificate({ ...old, status: 'rejected' }), TODAY)).toBe('rejected');
    expect(certificateState(certificate({ ...old, status: 'pending_verification' }), TODAY)).toBe(
      'pending_verification',
    );
  });
});

describe('certificationOf', () => {
  it('asks nothing of a machine that needs no certificate', () => {
    expect(
      certificationOf({ category: 'truck', certRequired: false, serialNo: null }, [], TODAY),
    ).toEqual({
      state: 'not_required',
      validTo: null,
    });
  });

  it('is certified by a verified examination in date', () => {
    expect(of(certificate())).toEqual({ state: 'certified', validTo: '2027-12-31' });
  });

  it('takes the latest of two verified examinations', () => {
    expect(
      of(certificate({ validTo: '2027-03-10' }), certificate({ validTo: '2027-11-30' })),
    ).toEqual({ state: 'certified', validTo: '2027-11-30' });
  });

  it('is missing without one', () => {
    expect(of().state).toBe('missing');
  });

  it.each([
    ['insurance', { certificateType: 'insurance' as const }],
    ['a registration', { certificateType: 'registration' as const }],
    ['a scaffold inspection', { certificateType: 'scaffold_inspection' as const }],
    ['a pressure vessel certificate', { certificateType: 'pressure_vessel' as const }],
    ['another serial number', { serialNoOnCertificate: 'SN-2' }],
    ['a rejected one', { status: 'rejected' as const }],
    ['a replaced one', { status: 'superseded' as const }],
    ['one that starts tomorrow', { validFrom: '2027-03-02' }],
  ])('is not certified by %s', (_label, over) => {
    expect(of(certificate(over)).state).toBe('missing');
  });

  it.each([
    ['scaffold', 'scaffold_inspection'],
    ['pressure_vessel', 'pressure_vessel'],
    ['hoist', 'load_test'],
    ['forklift', 'third_party_examination'],
  ] as const)('certifies a %s by its own kind of examination, %s', (category, certificateType) => {
    const asset = { ...crane, category };
    expect(certificationOf(asset, [certificate({ certificateType })], TODAY).state).toBe(
      'certified',
    );
  });

  it('does not certify a scaffold by a crane examination', () => {
    const scaffold = { ...crane, category: 'scaffold' as const };
    expect(certificationOf(scaffold, [certificate()], TODAY).state).toBe('missing');
  });

  it('says a recorded certificate still waits for its verification', () => {
    expect(of(certificate({ status: 'pending_verification' })).state).toBe('unverified');
    expect(
      of(certificate({ validTo: '2027-02-01' }), certificate({ status: 'pending_verification' }))
        .state,
    ).toBe('unverified');
  });

  it('says it ran out, with the day', () => {
    expect(of(certificate({ validTo: '2027-02-01' }))).toEqual({
      state: 'expired',
      validTo: '2027-02-01',
    });
  });
});

describe('eligibilityOf', () => {
  const on = (date: string, ...certificates: ReturnType<typeof certificate>[]) =>
    eligibilityOf(crane, certificates, date);

  it('names the certificate that covers the day', () => {
    expect(on(TODAY, certificate({ id: 'c-9' }))).toEqual({
      ok: true,
      reason: null,
      certificateId: 'c-9',
      validTo: '2027-12-31',
    });
  });

  it('asks nothing of a category that needs no examination', () => {
    const truck = { category: 'truck', certRequired: false, serialNo: null } as const;
    expect(eligibilityOf(truck, [], TODAY)).toEqual({
      ok: true,
      reason: null,
      certificateId: null,
      validTo: null,
    });
  });

  it('says why not: none, run out, or not yet confirmed', () => {
    expect(on(TODAY)).toMatchObject({ ok: false, reason: 'missing' });
    expect(on(TODAY, certificate({ validTo: '2027-02-28' }))).toMatchObject({
      ok: false,
      reason: 'expired',
      validTo: '2027-02-28',
    });
    expect(on(TODAY, certificate({ status: 'pending_verification' }))).toMatchObject({
      ok: false,
      reason: 'unverified',
    });
  });

  it('answers for the day asked, not for today', () => {
    expect(on('2028-01-01', certificate())).toMatchObject({ ok: false, reason: 'expired' });
    expect(on('2026-12-31', certificate())).toMatchObject({ ok: false });
  });

  it('still counts a certificate that was later replaced, for the days it ran', () => {
    const replaced = certificate({ id: 'old', status: 'superseded', validTo: '2027-02-15' });
    const newer = certificate({ id: 'new', validFrom: '2027-02-10', validTo: '2028-02-09' });
    expect(on('2027-01-20', replaced, newer)).toMatchObject({ ok: true, certificateId: 'old' });
    expect(on(TODAY, replaced, newer)).toMatchObject({ ok: true, certificateId: 'new' });
  });
});
