/**
 * No amount where a contractor and the client side or a consultant both read (L-062). The readers
 * of a new text are the companies that are in the conversation when it is written, suspended ones
 * included. A company that joins later does not read older messages, but it does read the title,
 * and one that left reads its old messages again, as they then stand, when it comes back.
 */
import { chatReadersMayBeToldAmounts } from '@pm/policy';
import { and, eq, gt, isNull, lte, or } from 'drizzle-orm';
import { chatCompanyWindows, participants } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { MoneyGuard } from '../../platform/money-guard/index.js';

export interface WrittenText {
  readonly conversationId: string;
  /** By field name, as the refusal reports it. */
  readonly fields: Readonly<Record<string, string>>;
  /** The number of the message that is edited: whoever ever read it counts. */
  readonly editedSeq?: number;
}

/** The caller holds the conversation's lock, under which its companies come and go. */
export async function refuseAmountsTheReadersMayNotSee(
  tx: TenantTransaction,
  moneyGuard: Pick<MoneyGuard, 'checkAll'>,
  { conversationId, fields, editedSeq }: WrittenText,
): Promise<void> {
  const present = isNull(chatCompanyWindows.toSeq);
  // A window holds the numbers from `fromSeq` up to, and without, `toSeq`.
  const reads =
    editedSeq === undefined
      ? present
      : or(
          present,
          and(lte(chatCompanyWindows.fromSeq, editedSeq), gt(chatCompanyWindows.toSeq, editedSeq)),
        );
  // A left join: a company that cannot be named counts, and refuses.
  const readers = await tx
    .select({ partyType: participants.partyType })
    .from(chatCompanyWindows)
    .leftJoin(participants, eq(participants.id, chatCompanyWindows.participantId))
    .where(and(eq(chatCompanyWindows.conversationId, conversationId), reads));
  if (chatReadersMayBeToldAmounts(readers.map((one) => one.partyType ?? undefined))) return;
  moneyGuard.checkAll(fields);
}
