import type { AreaTableClasses } from '../../platform/database/table-class.js';

/** The tables this module owns (ADR-0020 D2): those of class MBR are read by members only. */
export const tableClasses: AreaTableClasses = {
  chat_conversation: 'MBR',
  chat_member: 'MBR',
  chat_message: 'MBR',
  chat_message_revision: 'MBR',
  chat_company_window: 'MBR',
  chat_mac_key: 'TEN',
  chat_rate_window: 'TEN',
  chat_chain_check: 'TEN',
  // Record threads carry their record's class (ADR-0020 D3a); read state is its person's own.
  chat_thread_wsh: 'WSH',
  chat_thread_message_wsh: 'WSH',
  chat_thread_message_revision_wsh: 'WSH',
  chat_thread_read_wsh: 'WSH',
  chat_thread_prv: 'PRV',
  chat_thread_message_prv: 'PRV',
  chat_thread_message_revision_prv: 'PRV',
  chat_thread_read_prv: 'PRV',
};
