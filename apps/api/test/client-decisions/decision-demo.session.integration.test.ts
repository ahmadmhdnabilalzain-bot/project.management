/** The demo decisions (D6): those of the seed file, raised and sent as a user would. */
import { readFileSync } from 'node:fs';
import type { DecisionListResponse } from '@pm/contracts';
import type { Principal } from '@pm/policy';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { DecisionLifecycle } from '../../src/modules/client-decisions/decision-lifecycle.service.js';
import { DecisionPartsService } from '../../src/modules/client-decisions/decision-parts.service.js';
import { DecisionService } from '../../src/modules/client-decisions/decision.service.js';
import { DEMO_DECISIONS, seedDemoDecisions } from '../../src/modules/client-decisions/demo-seed.js';
import {
  call,
  provided,
  startStoryWith,
  stopStory,
  userOf,
} from '../document-control/submittal-story.fixture.js';
import { IDS } from '../grants/grants-fixture.js';

interface YamlDecision {
  id: string;
  title: string;
  title_ar: string;
  affected_company: string;
  due_day: number;
  due_reason_code: string;
  effect_areas: string[];
  late_effect_text: string;
  options: { label: string; label_ar: string; recommended: boolean }[];
}

const yaml = parse(
  readFileSync(
    new URL('../../../../docs/design/demo-seed/19-provisional-decisions.yaml', import.meta.url),
    'utf8',
  ),
) as { provisional_decisions: { decisions: YamlDecision[] } };

const raiser = (): Principal => ({
  tenantId: IDS.tenantA,
  userId: userOf('manager'),
  orgId: IDS.contractor,
  partyType: 'contractor',
  partyTypeId: 'contractor',
  assignments: [],
});

const seed = () =>
  seedDemoDecisions(
    {
      decisions: provided(DecisionService),
      parts: provided(DecisionPartsService),
      lifecycle: provided(DecisionLifecycle),
    },
    {
      projectId: IDS.projectA1,
      raiser: raiser(),
      clientOrgId: IDS.client,
      // The story's contractor stands for both companies the decisions affect.
      organisationIds: new Map(DEMO_DECISIONS.map((demo) => [demo.affected, IDS.contractor])),
      today: new Date(),
    },
  );

beforeAll(() => startStoryWith());
afterAll(stopStory);

describe('the demo decisions', () => {
  it('are those of the seed file', () => {
    const written = new Map(yaml.provisional_decisions.decisions.map((one) => [one.id, one]));
    for (const demo of DEMO_DECISIONS) {
      expect(written.get(demo.id), demo.id).toMatchObject({
        title: demo.titleEn,
        title_ar: demo.titleAr,
        affected_company: demo.affected,
        ...(demo.dueDay < 0 ? { due_day: demo.dueDay } : {}),
        due_reason_code: demo.dueReasonCode,
        effect_areas: demo.effectAreas,
        late_effect_text: demo.lateEffectText,
        options: demo.options.map((option) => ({
          label: option.labelEn,
          label_ar: option.labelAr,
          recommended: option.recommended,
        })),
      });
    }
  });

  it('wait for the client once seeded, and a second run adds nothing', async () => {
    await seed();
    await seed();
    const response = await call('developer', 'GET', '/client-decisions');
    expect(response.statusCode, response.body).toBe(200);
    const { data } = response.json<DecisionListResponse>();
    expect(data.map(({ titleEn, status, overdue }) => ({ titleEn, status, overdue }))).toEqual(
      [...DEMO_DECISIONS]
        .sort((a, b) => a.dueDay - b.dueDay)
        .map(({ titleEn, dueDay }) => ({ titleEn, status: 'open', overdue: dueDay < 0 })),
    );
  });
});
