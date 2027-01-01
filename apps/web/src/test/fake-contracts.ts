import type { ContractListItem, ContractPartyView } from '@pm/contracts';
import { TEST_ORGANISATION_ID, TEST_PROJECT } from './fake-api';

/** Synthetic contracts only. */
export const id = (tail: string) => `0190c7a1-0000-7000-8000-000000c${tail.padStart(5, '0')}`;

export function party(changes: Partial<ContractPartyView> = {}): ContractPartyView {
  return {
    participantId: id('a1'),
    role: 'employer',
    organisationId: TEST_ORGANISATION_ID,
    organisationName: 'Gulf Build',
    organisationNameAr: 'بناء الخليج',
    ...changes,
  };
}

export function contractRow(changes: Partial<ContractListItem> = {}): ContractListItem {
  return {
    id: id('1'),
    projectId: TEST_PROJECT.projectId,
    kind: 'main',
    contractForm: 'fidic_red',
    pricingBasis: 'measured',
    parentContractId: null,
    isPrimary: false,
    reference: 'MT-CTR-001',
    title: 'Main works',
    createdByParticipantId: id('a1'),
    rowVersion: 3,
    parties: [party()],
    ...changes,
  };
}
