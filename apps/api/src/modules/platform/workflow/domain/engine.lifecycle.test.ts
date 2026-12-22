import { describe, expect, it } from 'vitest';
import { definition, serial, step } from './fixtures.js';
import { recallWorkflow, withdrawReturned } from './recall.js';
import { resubmitWorkflow } from './start.js';
import { decide, makeDeps, start, statusOf, stepOf, by } from './testing.js';

const chain = definition(serial(step('contractor'), step('consultant')));

describe('returns and resubmission', () => {
  it.each(['revise_and_resubmit', 'rejected'] as const)(
    '%s ends the cycle: the instance awaits resubmission and open steps are cancelled',
    async (outcome) => {
      let { state } = await start(chain);
      ({ state } = await decide(state, chain, 'contractor'));
      const returned = await decide(state, chain, 'consultant', { outcome });
      expect(returned.state.status).toBe('awaiting_resubmission');
      expect(returned.state.closeOutcome).toBeNull();
      expect(returned.effects.at(-1)).toEqual({ type: 'returned', outcome });
      expect(statusOf(returned.state)).toEqual({ contractor: 'decided', consultant: 'decided' });
    },
  );

  it('a step decided after the cycle ended is refused as STEP_NOT_OPEN', async () => {
    let { state } = await start(chain);
    ({ state } = await decide(state, chain, 'contractor', { outcome: 'rejected' }));
    await expect(decide(state, chain, 'consultant')).rejects.toMatchObject({
      code: 'STEP_NOT_OPEN',
    });
    expect(statusOf(state)).toEqual({ contractor: 'decided', consultant: 'cancelled' });
  });

  it('resubmit opens cycle n+1 with new steps, new facts and the new template version, keeping every earlier decision', async () => {
    let { state } = await start(chain);
    ({ state } = await decide(state, chain, 'contractor', { outcome: 'revise_and_resubmit' }));
    const before = state.decisions.length;
    const next = await resubmitWorkflow(
      state,
      chain,
      {
        templateVersion: 2,
        submitterId: 'author',
        submitterOrganisationId: 'org-a',
        factsPublic: { round: 2 },
      },
      makeDeps(),
    );
    expect(next.state.cycle).toBe(2);
    expect(next.state.status).toBe('open');
    expect(next.state.templateVersion).toBe(2);
    expect(next.state.factsPublic).toEqual({ round: 2 });
    expect(next.state.steps.every((s) => s.cycle === 2)).toBe(true);
    expect(statusOf(next.state)).toEqual({ contractor: 'open', consultant: 'pending' });
    expect(next.state.decisions).toHaveLength(before);
    expect(next.state.decisions[0]?.cycle).toBe(1);
    expect(next.state.rowVersion).toBe(state.rowVersion + 1);
  });

  it('refuses a resubmission when the instance is not waiting for one (422)', async () => {
    const { state } = await start(chain);
    await expect(
      resubmitWorkflow(
        state,
        chain,
        {
          templateVersion: 1,
          submitterId: 'author',
          submitterOrganisationId: 'org-a',
          factsPublic: {},
        },
        makeDeps(),
      ),
    ).rejects.toMatchObject({ code: 'INSTANCE_NOT_AWAITING_RESUBMISSION', status: 422 });
  });

  it('a decision of cycle 1 is never edited by cycle 2 (the earlier decisions stay byte for byte)', async () => {
    let { state } = await start(chain);
    ({ state } = await decide(state, chain, 'contractor', { outcome: 'rejected' }));
    const cycleOne = structuredClone(state.decisions);
    const { state: next } = await resubmitWorkflow(
      state,
      chain,
      {
        templateVersion: 1,
        submitterId: 'author',
        submitterOrganisationId: 'org-a',
        factsPublic: {},
      },
      makeDeps(),
    );
    expect(next.decisions.slice(0, cycleOne.length)).toEqual(cycleOne);
  });

  it('a closed instance cannot be resubmitted', async () => {
    const one = definition(serial(step('only')));
    let { state } = await start(one);
    ({ state } = await decide(state, one, 'only'));
    await expect(
      resubmitWorkflow(
        state,
        one,
        {
          templateVersion: 1,
          submitterId: 'author',
          submitterOrganisationId: 'org-a',
          factsPublic: {},
        },
        makeDeps(),
      ),
    ).rejects.toMatchObject({ code: 'INSTANCE_NOT_AWAITING_RESUBMISSION' });
  });
});

describe('recall and withdraw', () => {
  it('the author recalls a record in review before any decision', async () => {
    const { state } = await start(chain);
    const next = recallWorkflow(state, chain, by('author'), makeDeps());
    expect(next.state.status).toBe('closed');
    expect(next.state.closeOutcome).toBe('withdrawn');
    expect(next.state.closedBy).toBe('user');
    expect(statusOf(next.state)).toEqual({ contractor: 'cancelled', consultant: 'cancelled' });
    expect(next.effects.map((e) => e.type)).toEqual(['step_cancelled', 'closed']);
  });

  it('refuses a recall after any decision, even for_information (422)', async () => {
    const info = definition(serial(step('read', { outcomes: ['for_information'] }), step('next')));
    let { state } = await start(info);
    ({ state } = await decide(state, info, 'read', { outcome: 'for_information' }));
    expect(() => recallWorkflow(state, info, by('author'), makeDeps())).toThrow(
      expect.objectContaining({ code: 'RECALL_NOT_ALLOWED', status: 422 }),
    );
  });

  it('only the author may recall (403)', async () => {
    const { state } = await start(chain);
    expect(() => recallWorkflow(state, chain, by('someone'), makeDeps())).toThrow(
      expect.objectContaining({ code: 'FORBIDDEN', status: 403 }),
    );
  });

  it('a recall of a closed or returned instance is refused', async () => {
    let { state } = await start(chain);
    ({ state } = await decide(state, chain, 'contractor', { outcome: 'rejected' }));
    expect(() => recallWorkflow(state, chain, by('author'), makeDeps())).toThrow(
      expect.objectContaining({ code: 'RECALL_NOT_ALLOWED' }),
    );
  });

  it('the author withdraws a returned record, which closes it as withdrawn', async () => {
    let { state } = await start(chain);
    ({ state } = await decide(state, chain, 'contractor', { outcome: 'rejected' }));
    const next = withdrawReturned(state, chain, by('author'), makeDeps());
    expect(next.state.closeOutcome).toBe('withdrawn');
    expect(next.state.decisiveOutcome).toBeNull();
  });

  it.each([
    ['recall', recallWorkflow],
    ['withdrawReturned', withdrawReturned],
  ])('%s refuses the submitter once they act for another organisation', async (_, command) => {
    const { state } = await start(chain);
    expect(() => command(state, chain, by('author', 'org-b'), makeDeps())).toThrow(
      expect.objectContaining({ rule: 'NOT_SUBMITTER' }),
    );
  });

  it('withdrawReturned refuses an instance that is still in review', async () => {
    const { state } = await start(chain);
    expect(() => withdrawReturned(state, chain, by('author'), makeDeps())).toThrow(
      expect.objectContaining({ code: 'INSTANCE_NOT_AWAITING_RESUBMISSION' }),
    );
  });

  it('recall cancels the pending timers of the steps it cancels', async () => {
    const timed = definition(
      serial(
        step('a', {
          sla: { due: { unit: 'calendar_days', amount: 3 }, reminders: [], escalation: [] },
        }),
      ),
    );
    const { state } = await start(timed);
    expect(state.timers.some((t) => t.status === 'pending')).toBe(true);
    const next = recallWorkflow(state, timed, by('author'), makeDeps());
    expect(next.state.timers.every((t) => t.status === 'cancelled')).toBe(true);
    expect(stepOf(next.state, 'a').status).toBe('cancelled');
  });
});
