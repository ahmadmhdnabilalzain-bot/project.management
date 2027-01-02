export const CHAT_PERMISSIONS = {
  view: ['chat_dm:view', 'chat_channel:view'],
  startDirect: 'chat_dm:create',
  openChannel: 'chat_channel:create',
  write: 'chat_message:create',
} as const;
