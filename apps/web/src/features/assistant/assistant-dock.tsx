import { Suspense, useRef, useState, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui/button';
import { ensureNamespace } from '../../i18n/lazy-namespace';
import { lazyPart } from '../../shell/lazy-part';
import { useSignedInUser } from '../auth/session-context';
import type { AssistantPanel, Conversation } from './assistant-panel';
import { assistantStrings } from './namespace';
import { useAsk, useAssistantStatus } from './queries';

// The panel comes with its first opening; the launcher alone is on the screen until then.
const Panel = lazyPart<ComponentProps<typeof AssistantPanel>>(
  async () => (await import('./assistant-panel')).AssistantPanel,
  () => null,
);

const EMPTY: Conversation = { turns: [], draft: '' };

/** The launcher, and the panel once asked for. Absent wherever the assistant cannot be asked. */
export function AssistantDock({ projectId }: { readonly projectId: string }) {
  const { t, i18n } = useTranslation();
  ensureNamespace(i18n, 'assistant', assistantStrings);
  const user = useSignedInUser();
  const status = useAssistantStatus(user, projectId);
  // Held here, so that an answer on its way outlives a closed panel.
  const ask = useAsk(projectId);
  const launcher = useRef<HTMLButtonElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [conversation, setConversation] = useState(EMPTY);

  if (status?.available !== true) return null;

  const close = () => {
    setIsOpen(false);
    launcher.current?.focus();
  };

  return (
    <>
      {/* Room below the page, so that the launcher covers none of it. */}
      <div aria-hidden="true" className="h-16 shrink-0" />
      <Button
        ref={launcher}
        variant="primary"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        className="fixed end-4 bottom-4 z-20 min-h-11 min-w-11 shadow-elev-2"
        onClick={() => {
          setIsOpen((was) => !was);
        }}
      >
        {t('launcher', { ns: 'assistant' })}
      </Button>
      {isOpen && (
        <Suspense fallback={null}>
          <Panel
            ask={ask}
            keepsConversations={status.retentionDays > 0}
            conversation={conversation}
            onChange={setConversation}
            onClose={close}
          />
        </Suspense>
      )}
    </>
  );
}
