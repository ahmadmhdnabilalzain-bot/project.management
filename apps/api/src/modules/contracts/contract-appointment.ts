/**
 * Ending an appointment (RULINGS §3): refused while the holder has a role on a contract whose
 * employer is not the one ending it, so that no contract is left with a party that is gone. A
 * suspension, which closes access at once, is never held up by this.
 */
import { CONTRACT_PROBLEM_CODES } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { ContractError } from './contract-errors.js';
import { lockAppointment } from './contract-lock.js';

export interface EndingAppointment {
  readonly projectId: string;
  readonly participantId: string;
  /** Who is ending it. Null for a system action, which speaks for no employer. */
  readonly actorUserId: string | null;
}

export async function assertAppointmentCanEnd(
  tx: TenantTransaction,
  { projectId, participantId, actorUserId }: EndingAppointment,
): Promise<void> {
  await lockAppointment(tx, participantId, 'exclusive');
  // The participations of the actor: the employer side it speaks for.
  const actor = sql`
    select seat.participant_id
      from project_members seat
      join participants p on p.id = seat.participant_id
     where seat.project_id = ${projectId} and seat.user_id = ${actorUserId}
       and seat.deleted_at is null and p.status = 'active' and p.deleted_at is null`;
  const rows = await tx.execute<{ reference: string; actor_is_party: boolean }>(sql`
    select c.reference, exists (${actor}) as actor_is_party
      from contract_party held
      join contract c on c.id = held.contract_id
     where held.participant_id = ${participantId} and c.project_id = ${projectId}
       and not exists (
         select 1 from contract_party employer
          where employer.contract_id = held.contract_id and employer.role = 'employer'
            and employer.participant_id in (${actor}))
     order by c.reference
     limit 1`);
  const [blocking] = rows.rows;
  if (blocking === undefined) return;
  // Headers are the project's: only someone with a part in it is told which contract.
  const named = blocking.actor_is_party ? `contract ${blocking.reference}` : 'a contract';
  throw new ContractError(
    CONTRACT_PROBLEM_CODES.appointmentHasForeignContractRoles,
    422,
    `This appointment still holds a role on ${named} of another employer and cannot be ended. Suspend the company instead: that closes its access at once.`,
  );
}
