import type { ResponsibilityKind, ResponsibilityStatus } from './responsibility.model.js';

/**
 * The rows of `docs/design/demo-seed/12-provisional-responsibility.yaml`, in its order: kind,
 * work package, company, status. A test fails when the two differ.
 */
export const DEMO_RESPONSIBILITIES: readonly (readonly [
  ResponsibilityKind,
  string,
  string,
  ResponsibilityStatus,
])[] = [
  ['blocker_holder', 'wp-ceilings', 'dom-meadowlark-ceilings', 'active'],
  ['blocker_holder', 'wp-mep-first-fix', 'mep-palmcool', 'active'],
  ['blocker_holder', 'wp-security-elv', 'nsc-sentinel-vision', 'active'],
  ['blocker_holder', 'wp-facade', 'dom-glasswing-facade', 'active'],
  ['blocker_holder', 'wp-blockwork', 'gc-ironbark', 'active'],
  ['escalation_contact', 'wp-ceilings', 'gc-ironbark', 'active'],
  ['escalation_contact', 'wp-security-elv', 'mep-palmcool', 'active'],
  ['default_reviewer', 'wp-ceilings', 'sup-keystone', 'active'],
  ['blocker_holder', 'wp-ceilings', 'dom-meadowlark-ceilings', 'retired'],
];
