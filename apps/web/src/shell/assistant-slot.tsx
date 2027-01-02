import { Suspense, type ComponentProps } from 'react';
import type { AssistantDock } from '../features/assistant/assistant-dock';
import { lazyPart } from './lazy-part';
import { useIsModuleEnabled } from './module-switches';
import { useCan, useConfirmedProjectId } from './permissions';

// Apart from the first load: a person who may not ask never downloads it.
const Dock = lazyPart<ComponentProps<typeof AssistantDock>>(
  async () => (await import('../features/assistant/assistant-dock')).AssistantDock,
  () => null,
);

/** The place of the assistant in the frame: on every screen of a project whose caller may ask. */
export function AssistantSlot() {
  const projectId = useConfirmedProjectId();
  const can = useCan();
  const isEnabled = useIsModuleEnabled();
  if (projectId === undefined || !can('ai_assistant:use') || !isEnabled('assistant')) return null;
  return (
    <Suspense fallback={null}>
      {/* A change of project starts the dock afresh, with no words of the other project. */}
      <Dock key={projectId} projectId={projectId} />
    </Suspense>
  );
}
