import { describe, expect, it } from 'vitest';
import { WORKFLOW_RULES, WorkflowRuleError } from './domain/errors.js';
import type { SignatureVerifier } from './ports.js';
import { IDS, author, build, firstStepId, otherOrg, reviewer } from './service-test-support.js';

/** Resubmission and signature checks of the service layer, with every collaborator replaced by a recorder. */

describe('resubmission and signatures', () => {
  it('lets only a member of the submitting organisation resubmit, and writes nothing otherwise', async () => {
    const { engine, tx, calls, seed } = build();
    await seed();
    await expect(
      engine.resubmit(tx, { actor: otherOrg, instanceId: IDS.instance, factsPublic: {} }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    expect(calls.some((call) => call === 'instance.save' || call.startsWith('audit.'))).toBe(false);
  });

  it('loads the latest published version for a resubmission and the pinned one for a decision', async () => {
    const resubmission = build();
    await resubmission.seed();
    await expect(
      resubmission.engine.resubmit(resubmission.tx, {
        actor: author,
        instanceId: IDS.instance,
        factsPublic: {},
      }),
    ).rejects.toMatchObject({ code: 'INSTANCE_NOT_AWAITING_RESUBMISSION' });
    expect(resubmission.calls).toContain('template.load:latest');
    expect(resubmission.calls).not.toContain('template.load:v1');

    const decision = build();
    const state = await decision.seed();
    await decision.engine.decide(decision.tx, {
      actor: reviewer,
      instanceId: IDS.instance,
      stepId: firstStepId(state),
      outcome: 'approved',
    });
    expect(decision.calls).toContain('template.load:v1');
  });

  it('refuses a decision that carries a signature event when no verifier is configured (fail closed)', async () => {
    const { engine, tx, calls, seed } = build();
    const state = await seed();
    await expect(
      engine.decide(tx, {
        actor: reviewer,
        instanceId: IDS.instance,
        stepId: firstStepId(state),
        outcome: 'approved',
        signatureEventId: IDS.record,
      }),
    ).rejects.toThrow(/no signature verifier/);
    expect(calls.some((call) => call === 'instance.save' || call.startsWith('audit.'))).toBe(false);
  });

  it('asks the verifier about this actor, instance, step and cycle, and stops when it refuses', async () => {
    const seen: unknown[] = [];
    const refusing: SignatureVerifier = {
      verify: (_tx, check) => {
        seen.push(check);
        return Promise.reject(
          new WorkflowRuleError(
            WORKFLOW_RULES.referenceInvalid,
            'The signature event was not found.',
          ),
        );
      },
    };
    const { engine, tx, calls, seed } = build({ signatures: refusing });
    const state = await seed();
    await expect(
      engine.decide(tx, {
        actor: reviewer,
        instanceId: IDS.instance,
        stepId: firstStepId(state),
        outcome: 'approved',
        signatureEventId: IDS.record,
      }),
    ).rejects.toMatchObject({ code: 'REFERENCE_INVALID', status: 422 });
    expect(seen).toEqual([
      {
        signatureEventId: IDS.record,
        actorId: IDS.reviewer,
        instanceId: IDS.instance,
        stepId: firstStepId(state),
        cycle: 1,
        actorOrganisationId: reviewer.organisationId,
        actingForId: null,
        outcome: 'approved',
      },
    ]);
    expect(calls.some((call) => call === 'instance.save' || call.startsWith('audit.'))).toBe(false);
  });

  it('does not ask the verifier for a person who is not even an assignee', async () => {
    let asked = false;
    const { engine, tx, seed } = build({
      signatures: {
        verify: () => {
          asked = true;
          return Promise.resolve();
        },
      },
    });
    const state = await seed();
    await expect(
      engine.decide(tx, {
        actor: author,
        instanceId: IDS.instance,
        stepId: firstStepId(state),
        outcome: 'approved',
        signatureEventId: IDS.record,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(asked).toBe(false);
  });
});
