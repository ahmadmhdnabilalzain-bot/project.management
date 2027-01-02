import { describe, expect, it } from 'vitest';
import { decide } from './decide.js';
import { TYPES_WITHOUT_DIMENSIONS, type DimensionlessType } from './dimensionless.js';
import { assignment, principal, PROJECT, resource } from './fixtures.js';
import { PERMISSIONS, type Permission } from './generated/catalogue.js';
import { ReasonCode, type Principal, type ResourceContext } from './model.js';

const wholeSite = (extra: Partial<ResourceContext> = {}): ResourceContext => {
  const { discipline: _trade, locationPath: _area, ...record } = resource();
  return { ...record, dimensions: 'none', resourceType: 'weather_observation', ...extra };
};

const consultant = (extra = {}): Principal =>
  principal([assignment('resident_engineer', extra)], 'consultant');
const siteEngineer = principal([assignment('site_engineer')]);
const foreman = principal([assignment('foreman')]);

const run = (p: Principal, r: ResourceContext, permission: Permission = 'dsr:view') =>
  decide({ principal: p, permission, resource: r });

describe('the list of record types without dimensions', () => {
  it('holds exactly these, so that adding one is a reviewed change', () => {
    expect(Object.keys(TYPES_WITHOUT_DIMENSIONS).sort()).toEqual([
      'attendance_headcount',
      'authority_requirement',
      'closeout_item',
      'code_basis_reference',
      'dashboard',
      'drawing_options',
      'drawing_register',
      'form_submission',
      'form_template',
      'meeting',
      'meeting_action_file',
      'milestone',
      'progress_plan',
      'project_position',
      'responsibility_row',
      'site_settings',
      'tender',
      'toc',
      'weather_entry',
      'weather_observation',
    ]);
  });

  /** A write skips discipline and area only where a person types a fact about the whole site. */
  const WRITES: Partial<Record<string, readonly Permission[]>> = {
    // One register for the whole project: filing, answering, waiving and accepting.
    authority_requirement: [
      'noc:create',
      'noc:edit',
      'noc:approve',
      'noc:accept',
      'attachment:add',
    ],
    // The form's choices only; nothing is written through it.
    drawing_options: ['drawing:create'],
    // A company's own form; the place is judged wherever one is chosen.
    form_submission: [
      'form_submission:create',
      'form_submission:edit',
      'form_submission:submit',
      'attachment:add',
    ],
    meeting: [
      'meeting:create',
      'meeting:edit',
      'minutes:create',
      'minutes:issue',
      'meeting_action:edit',
      'meeting_action:close',
      'meeting_action:assign',
    ],
    meeting_action_file: ['meeting_action:edit', 'attachment:add'],
    milestone: ['milestone:edit', 'milestone:certify'],
    progress_plan: [
      'wbs:edit',
      'schedule:import',
      'schedule:baseline',
      'baseline:approve',
      'baseline:acknowledge',
    ],
    project_position: ['position:create', 'position:edit', 'position:remove'],
    weather_entry: ['dsr:edit'],
    site_settings: ['project:edit_site_settings'],
    responsibility_row: ['responsibility:edit'],
    tender: ['tender_package:create', 'tender_package:edit'],
  };

  it.each(Object.entries(TYPES_WITHOUT_DIMENSIONS))(
    '%s gives a reason, and lists only reads and the writes pinned here',
    (type, { permissions, reason }) => {
      expect(reason.length).toBeGreaterThan(20);
      expect(permissions.length).toBeGreaterThan(0);
      for (const permission of permissions) expect(PERMISSIONS).toContain(permission);
      expect(permissions.filter((permission) => !permission.endsWith(':view'))).toEqual(
        WRITES[type] ?? [],
      );
    },
  );
});

describe('a declared record type', () => {
  it.each([
    ['consultant resident engineer', consultant()],
    ['site engineer', siteEngineer],
    ['foreman', foreman],
  ])('lets a %s read it', (_name, who) => {
    expect(run(who, wholeSite()).effect).toBe('allow');
  });

  it('is refused when the same record declares nothing, or only half', () => {
    const { dimensions: _none, ...noDeclaration } = wholeSite();
    const { resourceType: _type, ...noType } = wholeSite();
    for (const half of [noDeclaration, noType]) {
      expect(run(consultant(), half)).toMatchObject({
        effect: 'deny',
        reason: ReasonCode.DisciplineMismatch,
      });
    }
  });

  it('is refused for a type that is not on the list', () => {
    for (const unknown of ['daily_report', 'toString', '__proto__']) {
      const claimed = wholeSite({ resourceType: unknown as DimensionlessType });
      expect(run(consultant(), claimed).effect).toBe('deny');
    }
  });

  it('is judged as usual when the record does carry a discipline or a location', () => {
    expect(run(consultant(), wholeSite({ discipline: 'OTHER' })).reason).toBe(
      ReasonCode.DisciplineMismatch,
    );
    expect(run(consultant(), wholeSite({ locationPath: '/site/b2' })).effect).toBe('deny');
  });

  it('counts an empty discipline or location as a value, and checks it', () => {
    expect(run(consultant(), wholeSite({ discipline: '' })).effect).toBe('deny');
    expect(run(consultant(), wholeSite({ locationPath: '' })).effect).toBe('deny');
  });

  it('is refused to an own-organisation role when the resolver gives no owner', () => {
    const { ownerOrgId: _owner, ...unowned } = wholeSite();
    for (const who of [siteEngineer, foreman]) {
      expect(run(who, unowned)).toMatchObject({ effect: 'deny', reason: ReasonCode.OrgMismatch });
    }
  });

  it('is judged as usual for a permission the type does not list', () => {
    expect(run(siteEngineer, wholeSite(), 'dsr:create').effect).toBe('deny');
  });

  it.each([
    ['another tenant', wholeSite({ tenantId: 'tenant-2' }), ReasonCode.TenantMismatch],
    ['another project', wholeSite({ projectId: `${PROJECT}-2` }), ReasonCode.OutOfScope],
    ['a confidential record', wholeSite({ confidential: true }), ReasonCode.ConfidentialNotListed],
    ['another organisation (A2)', wholeSite({ ownerOrgId: 'org-other' }), ReasonCode.OrgMismatch],
  ])('still refuses %s', (_name, record, reason) => {
    expect(run(siteEngineer, record)).toMatchObject({ effect: 'deny', reason });
  });

  it('still honours an explicit deny, the grant and the party of the role', () => {
    const denied = consultant({ deny: ['dsr:view'] });
    expect(run(denied, wholeSite()).reason).toBe(ReasonCode.ExplicitDeny);
    expect(run(principal([]), wholeSite()).reason).toBe(ReasonCode.NoGrant);
    const wrongParty = principal([assignment('resident_engineer')], 'contractor');
    expect(run(wrongParty, wholeSite()).reason).toBe(ReasonCode.PartyRoleMismatch);
  });
});

describe('a record that has a place and no discipline', () => {
  const civil = principal([
    assignment('site_engineer', { disciplines: ['civil'], locationPrefixes: ['/a'] }),
  ]);
  const placed = (extra: Partial<ResourceContext> = {}): ResourceContext => {
    const { discipline: _trade, ...record } = resource();
    return {
      ...record,
      locationPath: '/a/1',
      dimensions: 'no_discipline',
      resourceType: 'form_submission',
      ...extra,
    };
  };
  const edit = (p: Principal, r: ResourceContext) => run(p, r, 'form_submission:edit');

  it('skips the discipline and still judges the place', () => {
    expect(edit(civil, placed()).effect).toBe('allow');
    expect(edit(civil, placed({ locationPath: '/b' })).reason).toBe(ReasonCode.LocationOutOfScope);
    const { locationPath: _area, ...unplaced } = placed();
    expect(edit(civil, unplaced).reason).toBe(ReasonCode.LocationOutOfScope);
  });

  it('waives nothing for a record that names a discipline, or for a type not on the list', () => {
    expect(edit(civil, placed({ discipline: 'mep' })).reason).toBe(ReasonCode.DisciplineMismatch);
    const { resourceType: _type, ...unknown } = placed();
    expect(edit(civil, unknown).reason).toBe(ReasonCode.DisciplineMismatch);
  });
});
