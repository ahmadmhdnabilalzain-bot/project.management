/**
 * ADR-0015 D4 "Grouping": optional, unhurried notices of one type on one record read as one in the
 * feed while each follows the last within 5 minutes. The newest stands for the run. It is decided
 * when the feed is read, so nothing is stored and no row is ever merged away.
 */
import { sql, type SQL } from 'drizzle-orm';
import { NOTIFICATION_CLASSES } from '../domain/notification-class.js';
import { notifications as row } from './notification.schema.js';

export const GROUP_WINDOW_MINUTES = 5;

/** Mandatory classes are never held or merged. */
const OPTIONAL_CLASSES = Object.entries(NOTIFICATION_CLASSES)
  .filter(([, channel]) => !channel.inAppLocked)
  .map(([name]) => name);

const WINDOW = sql.raw(`interval '${String(GROUP_WINDOW_MINUTES)} minutes'`);

const groupable = sql`(${row.class} in ${OPTIONAL_CLASSES} and ${row.urgency} <> 'urgent')`;

/** The other rows a row can run together with, under the alias `name`. */
const sameRun = (name: SQL, of: SQL): SQL => sql`
  ${name}.tenant_id = ${of}.tenant_id and ${name}.recipient_user_id = ${of}.recipient_user_id
  and ${name}.group_key = ${of}.group_key and ${name}.type_key = ${of}.type_key`;

/** True of the rows the feed shows: those no newer notice of the same run has followed. */
export const standsForItsRun = (): SQL => sql`not (${groupable} and exists (
  select 1 from ${row} as newer
   where ${sameRun(sql`newer`, sql`${row}`)} and newer.seq > ${row.seq}
     and newer.created_at <= ${row.createdAt} + ${WINDOW}))`;

/**
 * True of the row with this id and of the older rows its entry stands for. A notice that arrived
 * after it is not among them: the person has not seen it.
 */
export const inRunUpTo = (id: string): SQL => sql`(${row.id} = ${id} or exists (
  select 1 from ${row} as shown
   where shown.id = ${id} and shown.class in ${OPTIONAL_CLASSES} and shown.urgency <> 'urgent'
     and ${sameRun(sql`shown`, sql`${row}`)} and ${row.seq} < shown.seq
     -- No quiet spell between this row and the one shown.
     and not exists (
       select 1 from ${row} as start
        where ${sameRun(sql`start`, sql`shown`)}
          and start.seq > ${row.seq} and start.seq <= shown.seq
          and not exists (
            select 1 from ${row} as previous
             where ${sameRun(sql`previous`, sql`start`)} and previous.seq < start.seq
               and previous.created_at >= start.created_at - ${WINDOW}))))`;
