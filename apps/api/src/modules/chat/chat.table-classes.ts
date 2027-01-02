import type { AreaTableClasses } from '../../platform/database/table-class.js';

/** The tables this module owns (ADR-0020 D2): both are readable by a conversation's members only. */
export const tableClasses: AreaTableClasses = {
  chat_conversation: 'MBR',
  chat_member: 'MBR',
  chat_message: 'MBR',
  chat_message_revision: 'MBR',
  chat_company_window: 'MBR',
  chat_mac_key: 'TEN',
  chat_rate_window: 'TEN',
};
