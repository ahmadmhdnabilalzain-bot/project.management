import { describe, expect, it } from 'vitest';
import { type Appointment, PlantCompanies } from './plant.companies.js';

const appointment = (organisationId: string, partyType: string, signsIn = true): Appointment => ({
  organisationId,
  partyType,
  signsIn,
});
const companies = new PlantCompanies(
  [
    appointment('main', 'main_contractor'),
    appointment('other-main', 'main_contractor'),
    appointment('consultant', 'lead_consultant'),
    appointment('sub', 'domestic_subcontractor', false),
    appointment('supplier', 'supplier', false),
    appointment('nominated', 'nominated_subcontractor', true),
    appointment('client-on-record', 'developer', false),
  ],
  new Map(
    ['main', 'other-main', 'consultant', 'sub', 'supplier', 'nominated', 'client-on-record'].map(
      (organisationId) => [organisationId, { organisationId, name: organisationId, nameAr: null }],
    ),
  ),
);

describe('PlantCompanies.mayActFor', () => {
  it('lets a company record its own machines', () => {
    expect(companies.mayActFor('main', 'main')).toBe(true);
    expect(companies.mayActFor('stranger', 'stranger')).toBe(false);
  });

  it('lets a main contractor record for a company without a login', () => {
    expect(companies.mayActFor('main', 'sub')).toBe(true);
    expect(companies.mayActFor('main', 'supplier')).toBe(true);
  });

  it.each([
    ['another main contractor', 'main', 'other-main'],
    ['a company that signs in', 'main', 'nominated'],
    ['a client on record', 'main', 'client-on-record'],
    ['a consultant recording for a subcontractor', 'consultant', 'sub'],
  ])('refuses %s', (_label, actor, user) => {
    expect(companies.mayActFor(actor, user)).toBe(false);
  });
});
