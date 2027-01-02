/**
 * No amount where a contractor and the client side or a consultant both read (L-062). The readers
 * are the companies that are in the conversation at the moment of sending, suspended ones
 * included. A company that joins later reads only from then on, so nothing old opens to it.
 */
import { chatReadersMayBeToldAmounts } from '@pm/policy';
import { and, eq, isNull } from 'drizzle-orm';
import { chatCompanyWindows, participants } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { MoneyGuard } from '../../platform/money-guard/index.js';

/** The caller holds the conversation's lock, under which its companies come and go. */
export async function refuseAmountsTheReadersMayNotSee(
  tx: TenantTransaction,
  moneyGuard: Pick<MoneyGuard, 'checkAll'>,
  conversationId: string,
  body: string,
): Promise<void> {
  // A left join: a company that cannot be named counts, and refuses.
  const readers = await tx
    .select({ partyType: participants.partyType })
    .from(chatCompanyWindows)
    .leftJoin(participants, eq(participants.id, chatCompanyWindows.participantId))
    .where(
      and(eq(chatCompanyWindows.conversationId, conversationId), isNull(chatCompanyWindows.toSeq)),
    );
  if (chatReadersMayBeToldAmounts(readers.map((one) => one.partyType ?? undefined))) return;
  moneyGuard.checkAll({ body });
}
