import { z } from 'zod';
import { moneyFreeText } from '../money-guard/zod.js';
import { typedTitle } from '../typed-text.js';

/**
 * The contract completion date and every change to it (variations design section 6.3a). Dates and
 * days only: no amount, so every participant of the project reads all of it.
 */
export const CONTRACT_DATE_KINDS = ['initial', 'eot_accepted', 'correction'] as const;
export type ContractDateKind = (typeof CONTRACT_DATE_KINDS)[number];

export const CONTRACT_DATE_REASON_MAX = 1000;

const calendarDate = z.iso.date();
const seq = z.int().min(1);

const READ_BY_ALL = 'Every company on the project reads it, with the completion date.';

const reason = moneyFreeText(typedTitle(CONTRACT_DATE_REASON_MAX)).describe(
  `Why the date is recorded or changed. ${READ_BY_ALL} Write no amount.`,
);

export const appendContractDateSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('initial'),
    dateAfter: calendarDate.describe(`The contract completion date. ${READ_BY_ALL}`),
    reason,
  }),
  z.strictObject({
    kind: z.literal('correction'),
    dateAfter: calendarDate.describe(`The completion date as it should read. ${READ_BY_ALL}`),
    reason,
    correctsSeq: seq.describe('The `seq` of the entry this one corrects.'),
  }),
]);

export const contractDateEntrySchema = z.object({
  seq,
  kind: z.enum(CONTRACT_DATE_KINDS),
  dateAfter: calendarDate,
  daysDelta: z.int(),
  correctsSeq: seq.nullable(),
  eotClaimId: z.uuid().nullable(),
  reason: z.string().describe(READ_BY_ALL),
  decidedAt: z.iso.datetime(),
});

export const contractDatesSchema = z.object({
  /** `null` when the project has no primary main contract yet. */
  contractId: z.uuid().nullable(),
  initialCompletionDate: calendarDate.nullable().describe(READ_BY_ALL),
  currentCompletionDate: calendarDate.nullable().describe(READ_BY_ALL),
  adjustments: z.array(contractDateEntrySchema),
});

export type AppendContractDate = z.infer<typeof appendContractDateSchema>;
export type ContractDateEntry = z.infer<typeof contractDateEntrySchema>;
export type ContractDatesView = z.infer<typeof contractDatesSchema>;
