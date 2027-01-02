import { WIDGET_CATALOGUE } from '@pm/contracts';
import type { Permission } from '@pm/policy';
import { describe, expect, it } from 'vitest';
import type { RequestPrincipal } from '../../platform/authz/index.js';
import { switchesWithOff } from '../../../test/support/module-switches.js';
import { mayOpen } from './widget-access.js';

const widget = (id: string) => {
  const found = WIDGET_CATALOGUE.find((entry) => entry.id === id);
  if (!found) throw new Error(`no widget ${id}`);
  return found;
};

const viewer = (partyTypeId: string | undefined, permissions: readonly Permission[]) => ({
  principal: { partyTypeId } as RequestPrincipal,
  permissions: new Set(permissions),
});

const ALL_ON = switchesWithOff();

describe('whether a widget exists for the caller', () => {
  it('needs every permission of the widget', () => {
    expect(mayOpen(widget('W01'), viewer('developer', ['my_work:read']), ALL_ON)).toBe(true);
    expect(mayOpen(widget('W01'), viewer('developer', []), ALL_ON)).toBe(false);
  });

  it('needs one of several where the widget shows a section for each', () => {
    expect(mayOpen(widget('W07'), viewer('developer', ['mir:view']), ALL_ON)).toBe(true);
    expect(mayOpen(widget('W07'), viewer('developer', ['rfi:view']), ALL_ON)).toBe(false);
  });

  it('is gone when its module is switched off, whatever the role holds', () => {
    // Each module that needs document control is switched off with it.
    const off = switchesWithOff('client-decisions', 'document-control', 'quality', 'tendering');

    expect(mayOpen(widget('W06'), viewer('developer', ['submittal:view']), off)).toBe(false);
  });

  it('is not offered before its release', () => {
    expect(mayOpen(widget('W04'), viewer('developer', ['schedule:view']), ALL_ON)).toBe(false);
  });

  it('keeps a commercial widget from a party outside its audience, permission or not', () => {
    const permissions: Permission[] = ['variation:view'];

    expect(mayOpen(widget('W15'), viewer('main_contractor', permissions), ALL_ON)).toBe(true);
    expect(mayOpen(widget('W15'), viewer('supervision_consultant', permissions), ALL_ON)).toBe(
      false,
    );
  });

  it('keeps a commercial widget from a caller whose party type is not known', () => {
    expect(mayOpen(widget('W15'), viewer(undefined, ['variation:view']), ALL_ON)).toBe(false);
  });
});
