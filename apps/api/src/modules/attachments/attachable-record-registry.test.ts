import { describe, expect, it } from 'vitest';
import {
  type AttachableRecordType,
  AttachableRecordRegistry,
} from './attachable-record-registry.js';
import { AttachmentRecordTypeNotRegisteredError } from './attachment.errors.js';

type WshRecordType = Extract<AttachableRecordType, { recordClass: 'WSH' }>;

const entry = (overrides: Partial<WshRecordType> = {}): WshRecordType => ({
  recordType: 'rfi',
  recordClass: 'WSH',
  parentViewPermission: 'rfi:view',
  parentWritePermission: 'rfi:edit',
  resolve: () => undefined,
  ...overrides,
});

describe('AttachableRecordRegistry', () => {
  it('serves what a module registered, and lists the types sorted', () => {
    const registry = new AttachableRecordRegistry();

    registry.register(entry({ recordType: 'snag' }));
    registry.register(entry({ recordType: 'rfi' }));

    expect(registry.get('rfi')?.parentWritePermission).toBe('rfi:edit');
    expect(registry.types()).toEqual(['rfi', 'snag']);
  });

  it('answers undefined for a type nobody registered, so it cannot carry attachments', () => {
    expect(new AttachableRecordRegistry().get('rfi')).toBeUndefined();
  });

  it.each(['RFI', 'r', '1rfi', 'rfi-record', '', 'x'.repeat(64)])(
    'refuses the malformed record type %j',
    (recordType) => {
      expect(() => {
        new AttachableRecordRegistry().register(entry({ recordType }));
      }).toThrow(AttachmentRecordTypeNotRegisteredError);
    },
  );

  it('refuses a second registration of the same type', () => {
    const registry = new AttachableRecordRegistry();
    registry.register(entry());

    expect(() => {
      registry.register(entry());
    }).toThrow(/already registered/);
  });

  it.each(['CON', 'PRV', 'TEN'])(
    'refuses class %s until its sibling table exists (a JavaScript caller can still pass it)',
    (recordClass) => {
      expect(() => {
        new AttachableRecordRegistry().register(
          entry({ recordClass: recordClass as unknown as 'WSH' }),
        );
      }).toThrow(/do not support yet/);
    },
  );

  it('refuses a class GRT type that cannot say whether it takes files', () => {
    expect(() => {
      new AttachableRecordRegistry().register(entry({ recordClass: 'GRT' as unknown as 'WSH' }));
    }).toThrow(/admitFile/);
  });
});
