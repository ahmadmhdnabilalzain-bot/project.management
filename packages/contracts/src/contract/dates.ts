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

/** A completion date outside these years is a typing error. The database holds the same bounds. */
export const CONTRACT_DATE_MIN = '2000-01-01';
export const CONTRACT_DATE_MAX = '2100-12-31';

const calendarDate = z.iso.date();
const enteredDate = calendarDate.refine(
  (day) => day >= CONTRACT_DATE_MIN && day <= CONTRACT_DATE_MAX,
  `A date from ${CONTRACT_DATE_MIN} to ${CONTRACT_DATE_MAX}.`,
);
const seq = z.int().min(1);

const READ_BY_ALL = 'Every company on the project reads it, with the completion date.';

const reason = moneyFreeText(typedTitle(CONTRACT_DATE_REASON_MAX)).describe(
  `Why the date is recorded or changed. ${READ_BY_ALL} Write no amount.`,
);

export const appendContractDateSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('initial'),
    dateAfter: enteredDate.describe(`The contract completion date. ${READ_BY_ALL}`),
    reason,
  }),
  z.strictObject({
    kind: z.literal('correction'),
    dateAfter: enteredDate.describe(
      `The date the corrected entry should have given. Days accepted after it are added again. ${READ_BY_ALL}`,
    ),
    reason,
    correctsSeq: seq.describe(
      'The `seq` of the first date or of the accepted extension this corrects, never of a correction.',
    ),
    lastSeq: seq.describe('`lastSeq` of the answer you read: a later entry refuses the request.'),
  }),
]);

export const contractDateEntrySchema = z.object({
  seq,
  kind: z.enum(CONTRACT_DATE_KINDS),
  dateAfter: calendarDate.describe('The completion date from this entry on.'),
  /** What a correction stated for the entry it names; `null` on every other entry. */
  dateStated: calendarDate.nullable(),
  daysDelta: z.int(),
  correctsSeq: seq.nullable(),
  eotClaimId: z.uuid().nullable(),
  reason: z.string().describe(READ_BY_ALL),
  decidedAt: z.iso.datetime(),
});

export const contractDatesSchema = z.object({
  /** `null` when the project has no primary main contract yet. */
  contractId: z.uuid().nullable(),
  /** The number of the latest entry, 0 before the first date. */
  lastSeq: z.int().min(0),
  initialCompletionDate: calendarDate.nullable().describe(READ_BY_ALL),
  currentCompletionDate: calendarDate.nullable().describe(READ_BY_ALL),
  adjustments: z.array(contractDateEntrySchema),
});

export type AppendContractDate = z.infer<typeof appendContractDateSchema>;
export type ContractDateEntry = z.infer<typeof contractDateEntrySchema>;
export type ContractDatesView = z.infer<typeof contractDatesSchema>;
