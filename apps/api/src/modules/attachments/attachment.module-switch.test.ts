import { describe, expect, it } from 'vitest';
import {
  setup,
  uploadedAndConfirmed,
  type ServiceContext,
} from '../../../test/support/attachment-service-context.js';
import { callerA1, RECORD_ID, RECORD_TYPE } from '../../../test/support/attachments-fixtures.js';

// The `attachments` door of record-doors.ts: the service asks `isRecordTypeEnabled` itself,
// because no guard knows which record a file hangs off (RULINGS section 19).

const record = { recordType: RECORD_TYPE, recordId: RECORD_ID };

async function fileThenSwitchOff() {
  const enabled = { value: true };
  const context = setup({ switches: { isRecordTypeEnabled: () => enabled.value } });
  const file = await uploadedAndConfirmed(context);
  enabled.value = false;
  context.logger.info.mockClear();
  return { context, id: file.id };
}

const doors: readonly [string, (context: ServiceContext, id: string) => Promise<unknown>][] = [
  ['the list', ({ service }) => service.listForRecord(callerA1, record, { limit: 10 })],
  ['one file', ({ service }, id) => service.getAttachment(callerA1, id)],
  ['a download link', ({ service }, id) => service.requestDownload(callerA1, id)],
  ['a confirmation', ({ service }, id) => service.completeUpload(callerA1, id, 'a'.repeat(64))],
  [
    'a new upload',
    ({ service }) =>
      service.requestUpload(callerA1, {
        ...record,
        filename: 'plan.pdf',
        contentType: 'application/pdf',
        sizeBytes: 10,
      }),
  ],
];

const decisionsIn = ({ logger }: ServiceContext) =>
  logger.info.mock.calls
    .filter(([, message]) => message === 'Authorization decision')
    .map(([fields]) => fields as { effect: string; reason: string });

describe('a record type whose module is switched off', () => {
  it.each(doors)('gives out %s to nobody, and says why in the log', async (_door, open) => {
    const { context, id } = await fileThenSwitchOff();

    await expect(open(context, id)).rejects.toMatchObject({ code: 'MODULE_DISABLED' });
    expect(decisionsIn(context)).toEqual([
      expect.objectContaining({ effect: 'deny', reason: 'MODULE_DISABLED' }),
    ]);
  });

  it.each(doors.slice(0, 3))(
    'tells a caller who may not know of the record nothing about the module (%s)',
    async (_door, open) => {
      const { context, id } = await fileThenSwitchOff();
      context.policy.canViewResult = false;

      await expect(open(context, id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
      expect(decisionsIn(context)).toEqual([
        expect.objectContaining({ effect: 'deny', reason: 'NO_GRANT' }),
      ]);
    },
  );
});
