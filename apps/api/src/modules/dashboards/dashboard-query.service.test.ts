import { DASHBOARD_TEMPLATES } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import type { RequestPrincipal } from '../../platform/authz/index.js';
import { switchesWithOff } from '../../../test/support/module-switches.js';
import { recordingLogger } from '../../../test/events/support.js';
import { DashboardQueryService } from './dashboard-query.service.js';
import type { WidgetProvider } from './widget-provider.js';

const PROJECT = '11111111-1111-4111-8111-111111111111';
const principal: RequestPrincipal = {
  tenantId: '22222222-2222-4222-8222-222222222222',
  userId: '33333333-3333-4333-8333-333333333333',
  orgId: '44444444-4444-4444-8444-444444444444',
  partyType: 'developer',
  partyTypeId: 'developer',
  assignments: [
    { roleId: 'developer_representative', scope: { level: 'project', projectId: PROJECT } },
  ],
};

const source = (widgetId: 'W01', answer: unknown): WidgetProvider => ({
  widgetId,
  accepts: [],
  read: () => Promise.resolve(answer),
});

const service = (providers: readonly WidgetProvider[], logger = recordingLogger()) =>
  new DashboardQueryService({
    providers,
    switches: switchesWithOff(),
    logger,
    clock: { now: () => new Date('2026-03-01T08:00:00Z') },
  });

const CALLER = { principal, participantId: undefined };

describe('the dashboard query service', () => {
  it('sends nothing that the widget does not name, and logs no value', async () => {
    const logger = recordingLogger();
    const leaking = source('W01', { items: [], hasMore: false, amountMinor: 987654 });

    await expect(service([leaking], logger).widget(CALLER, PROJECT, 'W01', {})).rejects.toThrow(
      'outside its shape',
    );
    expect(JSON.stringify(logger.lines)).toContain('WIDGET_RESULT_INVALID');
    expect(JSON.stringify(logger.lines)).not.toContain('987654');
  });

  it('answers with the data and when it was read', async () => {
    const answer = { items: [], hasMore: false };

    await expect(
      service([source('W01', answer)]).widget(CALLER, PROJECT, 'W01', {}),
    ).resolves.toEqual({
      widgetId: 'W01',
      widgetVersion: 2,
      status: 'ready',
      data: answer,
      meta: { source: 'live', computedAt: '2026-03-01T08:00:00.000Z', durationMs: 0 },
    });
  });

  it('refuses at start-up two sources for one widget', () => {
    expect(() => service([source('W01', {}), source('W01', {})])).toThrow('two sources');
  });

  it('refuses at start-up a source for a widget that is not in the catalogue', () => {
    expect(() => service([{ ...source('W01', {}), widgetId: 'W99' }])).toThrow('No widget W99');
  });
});

describe('the landing rule', () => {
  const ids = (caller: RequestPrincipal) =>
    service([])
      .dashboard(caller, PROJECT)
      .widgets.map((widget) => widget.id);

  it('is the template of the party, in its order, without what the caller may not open', () => {
    const shown = ids(principal);
    const template = DASHBOARD_TEMPLATES.developer ?? [];

    expect(shown).toEqual(template.filter((id) => shown.includes(id)));
    // W43 and W36 come before W02 in the template, though not by number.
    expect(shown.indexOf('W36')).toBeLessThan(shown.indexOf('W02'));
    // In the template for a later release, and so not there.
    expect(template).toContain('W13');
    expect(shown).not.toContain('W13');
  });

  it('leaves out a widget the caller may open when the party has no use for it', () => {
    const consultant: RequestPrincipal = { ...principal, partyTypeId: 'cost_consultant' };

    expect(ids(consultant)).not.toContain('W02');
  });

  it('is empty for a party with no template', () => {
    expect(ids({ ...principal, partyTypeId: 'hotel_operator' })).toEqual([]);
  });
});
