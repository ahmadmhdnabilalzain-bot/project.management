/**
 * Raises the demo decisions through the module's own commands, so that numbering, grants and the
 * approval chain apply as for a user. Each is written and sent in one transaction, and one that is
 * there already is left alone. The seed decides none: an approval needs a signature of the client.
 */
import type { Principal } from '@pm/policy';
import { and, eq } from 'drizzle-orm';
import { addDays, dubaiDateOf } from '../../platform/calendar/civil-date.js';
import { DEMO_DECISIONS, type DemoDecision } from './demo-decisions.js';
import type { DecisionLifecycle } from './decision-lifecycle.service.js';
import type { DecisionPartsService } from './decision-parts.service.js';
import { clientDecisions } from './decision.schema.js';
import type { DecisionService, DecisionScope } from './decision.service.js';

export { DEMO_DECISIONS, type DemoDecision };

export interface DemoDecisionServices {
  readonly decisions: Pick<DecisionService, 'createIn' | 'inScope'>;
  readonly parts: Pick<DecisionPartsService, 'addOptionIn'>;
  readonly lifecycle: Pick<DecisionLifecycle, 'submit'>;
}

export interface DemoDecisionsContext {
  readonly projectId: string;
  /** Who raises them, in the main contractor. */
  readonly raiser: Principal;
  /** The client company that is asked. */
  readonly clientOrgId: string;
  /** Demo company reference (`gc-ironbark`) to organisation id. */
  readonly organisationIds: ReadonlyMap<string, string>;
  readonly today: Date;
}

/** The seed acts for the person it names; their own rights are the seed data's business. */
const seedingScope = ({ raiser, projectId }: DemoDecisionsContext): DecisionScope => ({
  caller: { tenantId: raiser.tenantId, userId: raiser.userId, orgId: raiser.orgId },
  principal: raiser,
  projectId,
  access: {
    organisationId: raiser.orgId,
    mayView: () => true,
    mayCreate: () => true,
    mayEdit: () => true,
    maySubmit: () => true,
    mayWithdraw: () => true,
    maySupersede: () => true,
    mayAnswer: () => false,
  },
});

export async function seedDemoDecisions(
  services: DemoDecisionServices,
  context: DemoDecisionsContext,
): Promise<void> {
  for (const demo of DEMO_DECISIONS) await seedOne(services, context, demo);
}

async function seedOne(
  { decisions, parts, lifecycle }: DemoDecisionServices,
  context: DemoDecisionsContext,
  demo: DemoDecision,
): Promise<void> {
  const scope = seedingScope(context);
  const affectedOrgId = context.organisationIds.get(demo.affected);
  if (affectedOrgId === undefined) {
    throw new Error(`Demo decision ${demo.id}: unknown company "${demo.affected}"`);
  }
  await decisions.inScope(scope.caller, scope.projectId, async (tx) => {
    const [existing] = await tx
      .select({ id: clientDecisions.id })
      .from(clientDecisions)
      .where(
        and(
          eq(clientDecisions.projectId, scope.projectId),
          eq(clientDecisions.titleEn, demo.titleEn),
        ),
      );
    if (existing !== undefined) return;
    let { decision } = await decisions.createIn(tx, scope, {
      titleEn: demo.titleEn,
      titleAr: demo.titleAr,
      category: 'finish_selection',
      responseKind: 'choice',
      lang: 'en',
      addressedOrganisationId: context.clientOrgId,
      affectedOrganisationId: affectedOrgId,
      dueDate: addDays(dubaiDateOf(context.today), demo.dueDay),
      dueReasonCode: demo.dueReasonCode,
      description: demo.description,
      effectAreas: demo.effectAreas,
      lateEffectText: demo.lateEffectText,
      lateEffectLang: 'en',
    });
    const target = { ...scope, id: decision.id };
    for (const option of demo.options) {
      ({ decision } = await parts.addOptionIn(tx, target, { ...option, lang: 'en' }));
    }
    await lifecycle.submit(tx, target, decision.rowVersion);
  });
}
