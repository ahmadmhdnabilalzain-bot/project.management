/**
 * The ways a record of a switched-off module could still be reached. Each must ask
 * `ModuleSwitches.isRecordTypeEnabled` before it serves one. `open` is work still to do: keep it
 * listed until a test proves the door asks. `record-doors.test.ts` holds the rules.
 */
export type DoorStatus =
  | { readonly state: 'open'; readonly note: string }
  | { readonly state: 'wired'; readonly test: string };

export const RECORD_DOORS: Readonly<Record<string, DoorStatus>> = {
  attachments: {
    state: 'open',
    note: 'The real access policy (#123) must ask; every request is denied until then.',
  },
  exports: { state: 'open', note: 'Module exports ask. Tenant export and erasure never do.' },
  'my-work': { state: 'open', note: 'Workflow inbox (platform/workflow).' },
  notifications: {
    state: 'wired',
    test: 'src/modules/platform/notifications/feed/present.test.ts',
  },
  'workflow-decision': {
    state: 'wired',
    test: 'test/workflow-step-decision.integration.test.ts',
  },
  search: { state: 'open', note: 'Indexer keeps all; queries filter (ADR-0016).' },
  widgets: { state: 'open', note: 'Dashboard widgets of an off module are not returned.' },
};
