import { describe, expect, it } from 'vitest';
import { BASELINE_PERMISSIONS, PARTY_CEILINGS, PERMISSIONS } from './generated/catalogue.js';
import { ROLE_GRANTS, ROLE_IDS } from './generated/role-grants.js';

const known = new Set<string>(PERMISSIONS);

describe('generated catalogue and role grants', () => {
  it('has no duplicate permissions', () => {
    expect(new Set(PERMISSIONS).size).toBe(PERMISSIONS.length);
  });

  it('has a role definition for every role id, keyed by its own id', () => {
    expect(Object.keys(ROLE_GRANTS).sort()).toEqual([...ROLE_IDS].sort());
    ROLE_IDS.forEach((id) => {
      expect(ROLE_GRANTS[id].id).toBe(id);
    });
  });

  it('only references permissions that exist in the catalogue', () => {
    ROLE_IDS.forEach((id) => {
      ROLE_GRANTS[id].permissions.forEach((p) => {
        expect(known.has(p), `${id}: ${p}`).toBe(true);
      });
    });
    BASELINE_PERMISSIONS.forEach((p) => {
      expect(known.has(p)).toBe(true);
    });
  });

  it('expands the baseline into every project role but not the platform administrator', () => {
    ROLE_IDS.filter((id) => id !== 'platform_administrator').forEach((id) => {
      // Row "Read-only auditor" of 3.4.3: it reads, and neither adds a file nor signs.
      const without = id === 'read_only_auditor' ? ['attachment:add', 'signature:create'] : [];
      BASELINE_PERMISSIONS.filter((p) => !without.includes(p)).forEach((p) => {
        expect(ROLE_GRANTS[id].permissions, `${id}: ${p}`).toContain(p);
      });
    });
    // Platform staff hold only platform strings: the rule packs and the government AI unlock (P-CAT).
    expect(ROLE_GRANTS.platform_administrator.permissions).toEqual([
      'ai_platform:unlock_government',
      'rulepack:admin',
      'rulepack:view',
    ]);
  });

  it('keeps the Subcontractor foreman identical to the Foreman', () => {
    expect(ROLE_GRANTS.subcontractor_foreman.permissions).toEqual(ROLE_GRANTS.foreman.permissions);
  });

  it('gives the read-only auditor neither permission to add a file nor to sign', () => {
    expect(ROLE_GRANTS.read_only_auditor.permissions).toContain('audit_log:view');
    expect(ROLE_GRANTS.read_only_auditor.permissions).not.toContain('attachment:add');
    expect(ROLE_GRANTS.read_only_auditor.permissions).not.toContain('signature:create');
  });

  it('gives no role a labourer or worker principal type', () => {
    ROLE_IDS.forEach((id) => {
      expect(id.includes('labourer') || id.includes('laborer')).toBe(false);
    });
  });

  it('applies the "(PM only)" qualifier in 3.4.4 to the project manager and not the tenant admin', () => {
    expect(ROLE_GRANTS.project_manager.permissions).toContain('noc:view_fee');
    expect(ROLE_GRANTS.tenant_admin.permissions).not.toContain('noc:view_fee');
  });

  it('exposes the party ceilings as catalogue permissions', () => {
    Object.values(PARTY_CEILINGS).forEach((list) => {
      list.forEach((p) => {
        expect(known.has(p), p).toBe(true);
      });
    });
  });
});
