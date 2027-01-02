import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { definition, serial, step } from '../src/modules/platform/workflow/domain/fixtures.js';
import type { ActorContext, WorkflowSnapshot } from '../src/modules/platform/workflow/index.js';
import {
  actor,
  createHarness,
  type Harness,
  inScope,
  publishTemplate,
  seedWorld,
  stepByKey,
} from './support/workflow-harness.js';
import { startWorkflowPostgres, type WorkflowPostgres } from './support/workflow-postgres.js';

/**
 * Every row of the blocker table (docs/design/blocker-register.md §4) and the RFI table
 * (docs/design/02-document-control.md §3.6) run against the real engine. The row names are read
 * from the documents, so a row added, renamed or removed there fails here.
 */

let postgres: WorkflowPostgres;
let harness: Harness;

const BLOCKER = '01.blocker';
const RFI = '02.rfi';
const DAY = 86_400_000;

/** The raising side (submits and confirms) and the blocking side (clears). */
const raiser = actor.author;
const blocker = actor.reviewer;
const rfiRaiser = actor.author;
const addressee = actor.reviewer;

beforeAll(async () => {
  postgres = await startWorkflowPostgres();
  await seedWorld(postgres);
  harness = createHarness(postgres);
  await publishTemplate(
    harness,
    BLOCKER,
    definition(
      serial(
        step('clear', {
          permission: 'blocker:edit',
          outcomes: ['approved', 'rejected'],
          sla: {
            due: { unit: 'working_days', amount: 2 },
            reminders: [],
            escalation: [{ role: 'lead', after: { unit: 'working_days', amount: 1 } }],
          },
        }),
        step('confirm', {
          permission: 'blocker:close',
          outcomes: ['approved', 'rejected'],
          sla: {
            due: { unit: 'working_days', amount: 5 },
            reminders: [{ fraction: 0.8 }],
            escalation: [],
          },
        }),
      ),
    ),
  );
  await publishTemplate(
    harness,
    RFI,
    definition(
      serial(
        step('answer', {
          permission: 'rfi:respond',
          outcomes: ['approved'],
          clarification: { max: 1 },
          sla: {
            due: { unit: 'working_days', amount: 7 },
            reminders: [],
            escalation: [],
            pauseOn: ['request_clarification'],
          },
        }),
        step('accept', {
          permission: 'rfi:close',
          outcomes: ['approved', { outcome: 'rejected', permission: 'rfi:reopen' }],
          allowDeemed: true,
          sla: {
            due: { unit: 'working_days', amount: 4 },
            reminders: [],
            escalation: [],
            deemedAfter: { unit: 'working_days', amount: 1 },
          },
        }),
      ),
      { deemedBasis: 'template' },
    ),
  );
});

afterAll(async () => {
  await postgres.stop();
});

beforeEach(() => {
  harness.candidates.clear();
  harness.candidates.set('clear', [blocker]);
  harness.candidates.set('confirm', [raiser]);
  harness.candidates.set('answer', [addressee]);
  harness.candidates.set('accept', [rfiRaiser]);
});

const open = (
  templateKey: string,
  recordId: string = randomUUID(),
  previousInstanceId?: string,
): Promise<WorkflowSnapshot> =>
  inScope(harness, raiser, (tx) =>
    harness.engine.submit(tx, {
      actor: raiser,
      record: { type: templateKey === RFI ? 'rfi' : 'blocker', id: recordId },
      templateKey,
      factsPublic: {},
      previousInstanceId,
    }),
  );

const decide = (
  snapshot: WorkflowSnapshot,
  stepKey: string,
  who: ActorContext,
  outcome = 'approved',
): Promise<WorkflowSnapshot> =>
  inScope(harness, who, (tx) =>
    harness.engine.decide(tx, {
      actor: who,
      instanceId: snapshot.state.id,
      stepId: stepByKey(snapshot.state, stepKey).id,
      outcome: outcome as 'approved',
      comment: 'As noted.',
    }),
  );

const resubmit = (snapshot: WorkflowSnapshot, who: ActorContext): Promise<WorkflowSnapshot> =>
  inScope(harness, who, (tx) =>
    harness.engine.resubmit(tx, { actor: who, instanceId: snapshot.state.id, factsPublic: {} }),
  );

const systemWithdraw = (
  snapshot: WorkflowSnapshot,
  reasonCode: string,
): Promise<WorkflowSnapshot> =>
  inScope(harness, raiser, (tx) =>
    harness.engine.systemWithdraw(tx, { instanceId: snapshot.state.id, reasonCode }),
  );

const read = (instanceId: string): Promise<WorkflowSnapshot> =>
  inScope(harness, raiser, (tx) => harness.engine.get(tx, instanceId));

/** Moves the clock forward and fires every timer of the instance that is due. */
async function after(days: number, snapshot: WorkflowSnapshot): Promise<WorkflowSnapshot> {
  harness.clock.at = new Date(harness.clock.at.getTime() + days * DAY);
  const due = await postgres.adminPool.query<{ id: string; party_org_id: string }>(
    `select id, party_org_id from workflow_timer
      where instance_id = $1 and status = 'pending' and fire_at <= $2 order by fire_at`,
    [snapshot.state.id, harness.clock.at],
  );
  for (const timer of due.rows) {
    await inScope(harness, raiser, (tx) =>
      harness.engine.fireTimer(tx, timer.id, { accessLost: false }),
    );
  }
  return read(snapshot.state.id);
}

const openSteps = (snapshot: WorkflowSnapshot): string[] =>
  snapshot.state.steps.filter((s) => s.status === 'open').map((s) => s.key);

const shape = (snapshot: WorkflowSnapshot) => ({
  status: snapshot.state.status,
  cycle: snapshot.state.cycle,
  open: openSteps(snapshot),
  outcome: snapshot.state.closeOutcome,
});

const at = (status: string, openKeys: string[], cycle = 1, outcome: string | null = null) => ({
  status,
  cycle,
  open: openKeys,
  outcome,
});

const codeOf = (promise: Promise<unknown>): Promise<string> =>
  promise.then(
    () => 'no error',
    (error: unknown) => (error as { code?: string }).code ?? String(error),
  );

const question = (snapshot: WorkflowSnapshot): Promise<WorkflowSnapshot> =>
  inScope(harness, addressee, (tx) =>
    harness.engine.requestClarification(tx, {
      actor: addressee,
      instanceId: snapshot.state.id,
      stepId: stepByKey(snapshot.state, 'answer').id,
      comment: 'Which drawing?',
    }),
  );

// Named as whole literals: scripts/ci_changes.py lists the documents that tests read.
const BLOCKER_REGISTER = new URL('../../../docs/design/blocker-register.md', import.meta.url);
const DOCUMENT_CONTROL = new URL('../../../docs/design/02-document-control.md', import.meta.url);

/** The first column of the first table after `heading`. */
function tableRows(document: URL, heading: string): string[] {
  const text = readFileSync(fileURLToPath(document), 'utf8');
  const lines = text.slice(text.indexOf(`\n${heading}\n`)).split('\n');
  const head = lines.findIndex((line) => line.startsWith('| Transition |'));
  const rows: string[] = [];
  for (const line of lines.slice(head + 2)) {
    if (!line.startsWith('|')) break;
    rows.push(line.split('|')[1]?.trim() ?? '');
  }
  return rows;
}

/** A row the module performs alone: no engine command exists for it, so there is nothing to run. */
const MODULE_ONLY = null;
type Row = (() => Promise<void>) | typeof MODULE_ONLY;

const BLOCKER_TABLE: Record<string, Row> = {
  Raise: async () => {
    const raised = await open(BLOCKER);
    expect(shape(raised)).toEqual(at('open', ['clear']));
  },
  Acknowledge: MODULE_ONLY,
  'Set or change the clear date': MODULE_ONLY,
  'Edit description, impact, location': MODULE_ONLY,
  'Reassign the blocking organisation': async () => {
    const recordId = randomUUID();
    for (const notOurs of [false, true]) {
      const id = notOurs ? randomUUID() : recordId;
      let current = await open(BLOCKER, id);
      if (notOurs) current = await decide(current, 'clear', blocker, 'rejected');
      const withdrawn = await systemWithdraw(current, 'reassigned');
      expect(shape(withdrawn)).toEqual(at('closed', [], 1, 'withdrawn'));
      const next = await open(BLOCKER, id, current.state.id);
      expect(shape(next)).toEqual(at('open', ['clear']));
      expect(next.state.previousInstanceId).toBe(current.state.id);
    }
    // Someone outside the raising side reassigns. The raising side stays the submitter, so it can
    // still answer "not cleared".
    const reassigner = actor.client;
    const id = randomUUID();
    const first = await open(BLOCKER, id);
    await systemWithdraw(first, 'reassigned');
    let next = await inScope(harness, reassigner, (tx) =>
      harness.engine.submit(tx, {
        actor: reassigner,
        submitter: raiser,
        record: { type: 'blocker', id },
        templateKey: BLOCKER,
        factsPublic: {},
        previousInstanceId: first.state.id,
      }),
    );
    expect(next.state.submitterOrganisationId).toBe(raiser.organisationId);
    next = await decide(next, 'clear', blocker);
    next = await decide(next, 'confirm', raiser, 'rejected');
    expect(shape(await resubmit(next, raiser))).toEqual(at('open', ['clear'], 2));
  },
  Resolve: async () => {
    const resolved = await decide(await open(BLOCKER), 'clear', blocker);
    expect(shape(resolved)).toEqual(at('open', ['confirm']));
  },
  'Resolve from the source': async () => {
    const cleared = await systemWithdraw(await open(BLOCKER), 'source_cleared');
    expect(shape(cleared)).toEqual(at('closed', [], 1, 'withdrawn'));
  },
  'Not ours': async () => {
    const returned = await decide(await open(BLOCKER), 'clear', blocker, 'rejected');
    expect(shape(returned)).toEqual(at('awaiting_resubmission', []));
  },
  'Confirm cleared': async () => {
    const resolved = await decide(await open(BLOCKER), 'clear', blocker);
    const closed = await decide(resolved, 'confirm', raiser);
    expect(shape(closed)).toEqual(at('closed', [], 1, 'approved'));
  },
  'Confirm not cleared': async () => {
    const opened = await open(BLOCKER);
    let current = await decide(opened, 'clear', blocker);
    current = await decide(current, 'confirm', raiser, 'rejected');
    current = await resubmit(current, raiser);
    expect(current.state.id).toBe(opened.state.id);
    expect(shape(current)).toEqual(at('open', ['clear'], 2));
    // And round again: the second cycle runs to closure.
    current = await decide(current, 'clear', blocker);
    current = await decide(current, 'confirm', raiser);
    expect(shape(current)).toEqual(at('closed', [], 2, 'approved'));
  },
  'Confirm after a source cleared': async () => {
    // Cleared: module only. Not cleared: the instance is closed, so a new linked one starts.
    const recordId = randomUUID();
    const cleared = await systemWithdraw(await open(BLOCKER, recordId), 'source_cleared');
    expect(await codeOf(resubmit(cleared, raiser))).toBe('INSTANCE_NOT_AWAITING_RESUBMISSION');
    const again = await open(BLOCKER, recordId, cleared.state.id);
    expect(shape(again)).toEqual(at('open', ['clear']));
  },
  Cancel: async () => {
    const whileOpen = await systemWithdraw(await open(BLOCKER), 'cancelled');
    expect(shape(whileOpen)).toEqual(at('closed', [], 1, 'withdrawn'));
    const returned = await decide(await open(BLOCKER), 'clear', blocker, 'rejected');
    expect(shape(await systemWithdraw(returned, 'cancelled'))).toEqual(
      at('closed', [], 1, 'withdrawn'),
    );
  },
  Escalate: async () => {
    const escalated = await after(3, await open(BLOCKER));
    expect(shape(escalated)).toEqual(at('open', ['clear']));
    expect(stepByKey(escalated.state, 'clear').breachLevel).toBe(2);
    expect(escalated.state.decisions).toEqual([]);
  },
};

const RFI_TABLE: Record<string, Row> = {
  'create, edit draft': MODULE_ONLY,
  issue: async () => {
    expect(shape(await open(RFI))).toEqual(at('open', ['answer']));
  },
  answer: async () => {
    const answered = await decide(await open(RFI), 'answer', addressee);
    expect(shape(answered)).toEqual(at('open', ['accept']));
  },
  // ER-2: a question is not a decision, so the decision outcome stays refused.
  clarification: async () => {
    const issued = await open(RFI);
    expect(await codeOf(decide(issued, 'answer', addressee, 'request_clarification'))).toBe(
      'OUTCOME_NOT_ALLOWED',
    );
    const asked = await question(issued);
    expect(shape(asked)).toEqual(at('open', ['answer']));
    expect(stepByKey(asked.state, 'answer').awaitingSince).not.toBeNull();
    expect(asked.state.decisions).toEqual([]);
  },
  reply: async () => {
    const asked = await question(await open(RFI));
    const replied = await inScope(harness, rfiRaiser, (tx) =>
      harness.engine.reply(tx, {
        actor: rfiRaiser,
        instanceId: asked.state.id,
        stepId: stepByKey(asked.state, 'answer').id,
        replyRef: randomUUID(),
      }),
    );
    expect(shape(replied)).toEqual(at('open', ['answer']));
    expect(stepByKey(replied.state, 'answer').awaitingSince).toBeNull();
  },
  accept: async () => {
    const answered = await decide(await open(RFI), 'answer', addressee);
    const closed = await decide(answered, 'accept', rfiRaiser);
    expect(shape(closed)).toEqual(at('closed', [], 1, 'approved'));
  },
  reject: async () => {
    let current = await decide(await open(RFI), 'answer', addressee);
    current = await decide(current, 'accept', rfiRaiser, 'rejected');
    expect(shape(current)).toEqual(at('awaiting_resubmission', []));
    current = await resubmit(current, rfiRaiser);
    expect(shape(current)).toEqual(at('open', ['answer'], 2));
  },
  'auto-close': async () => {
    const answered = await decide(await open(RFI), 'answer', addressee);
    const early = await after(4, answered);
    expect(shape(early)).toEqual(at('open', ['accept']));
    const closed = await after(1, early);
    expect(shape(closed)).toEqual(at('closed', [], 1, 'deemed_accepted'));
    expect(closed.state.closedBy).toBe('system');
  },
  overdue: async () => {
    const overdue = await after(8, await open(RFI));
    expect(shape(overdue)).toEqual(at('open', ['answer']));
    expect(stepByKey(overdue.state, 'answer').breachLevel).toBe(1);
    // A late answer is still accepted.
    expect(shape(await decide(overdue, 'answer', addressee))).toEqual(at('open', ['accept']));
  },
  void: async () => {
    const issued = await open(RFI);
    const overdue = await after(8, await open(RFI));
    let rejected = await decide(await open(RFI), 'answer', addressee);
    rejected = await decide(rejected, 'accept', rfiRaiser, 'rejected');
    for (const current of [issued, overdue, rejected]) {
      expect(shape(await systemWithdraw(current, 'voided'))).toEqual(
        at('closed', [], 1, 'withdrawn'),
      );
    }
  },
};

describe.each([
  ['blocker', BLOCKER_REGISTER, '## 4. State machine and permissions', BLOCKER_TABLE],
  ['RFI', DOCUMENT_CONTROL, '### 3.6 RFI', RFI_TABLE],
] as const)('the %s transition table', (_name, file, heading, table) => {
  it('has a case for every row of the design document, and no other', () => {
    expect(tableRows(file, heading)).toEqual(Object.keys(table));
  });

  const runnable = Object.entries(table).filter(
    (entry): entry is [string, () => Promise<void>] => entry[1] !== MODULE_ONLY,
  );
  it.each(runnable)('runs "%s" against the engine', async (_row, run) => {
    await run();
  });
});
