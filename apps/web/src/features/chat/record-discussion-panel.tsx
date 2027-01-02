/** The discussion as another feature puts it on its page: with its strings, and only where it may be. */
import ar from '../../locales/ar/chat.json';
import en from '../../locales/en/chat.json';
import { withNamespace } from '../../i18n/lazy-namespace';
import { useIsModuleEnabled } from '../../shell/module-switches';
import { useCan } from '../../shell/permissions';
import { CHAT_PERMISSIONS } from './permissions';
import { RecordDiscussion } from './record-discussion';
import type { RecordRef } from './record-thread-queries';

const Translated = withNamespace('chat', { en, ar }, RecordDiscussion);

export function RecordDiscussionPanel(record: RecordRef & { readonly userId: string | null }) {
  const isEnabled = useIsModuleEnabled();
  const can = useCan();
  if (!isEnabled('chat') || !CHAT_PERMISSIONS.view.some((permission) => can(permission)))
    return null;
  // Made anew for each record: text not yet sent must never appear under another one.
  return <Translated key={record.recordId} {...record} />;
}
