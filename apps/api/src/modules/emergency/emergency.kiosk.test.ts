import type { EmergencyEntryView } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { kioskProjection } from './emergency.kiosk.js';

const entry = (more: Partial<EmergencyEntryView>): EmergencyEntryView => ({
  id: '0190c7a1-0000-7000-8000-000000000001',
  emergencyKind: 'fire',
  entryKind: 'position',
  status: 'active',
  labelEn: 'HSE manager',
  labelAr: null,
  instructionEn: 'Raise the alarm first',
  instructionAr: null,
  showNameOnKiosk: false,
  positionId: '0190c7a1-0000-7000-8000-000000000002',
  participantId: null,
  externalId: null,
  name: 'Rana Invented',
  phone: '+971000000111',
  phoneBasis: 'work',
  verification: 'tenant_entered',
  vacant: false,
  recheck: false,
  rowVersion: 1,
  ...more,
});

describe('what a kiosk shows', () => {
  it('keeps a name back unless the line says it may be shown', () => {
    const { fire } = kioskProjection({
      entries: [entry({}), entry({ showNameOnKiosk: true, name: 'Sami Invented' })],
    });
    expect(fire.map((one) => one.name)).toEqual([null, 'Sami Invented']);
    expect(JSON.stringify(fire)).not.toContain('Rana');
  });

  it('carries the label, number, instruction and mark, and nothing else', () => {
    const { fire, security } = kioskProjection({
      entries: [entry({ verification: 'unverified' })],
    });
    expect(fire).toEqual([
      {
        labelEn: 'HSE manager',
        labelAr: null,
        phone: '+971000000111',
        instructionEn: 'Raise the alarm first',
        instructionAr: null,
        unverified: true,
        name: null,
      },
    ]);
    expect(security).toEqual([]);
  });
});
