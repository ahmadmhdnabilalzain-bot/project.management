/**
 * Who reads and acknowledges a transmittal. Row security shows a company those it sent and those
 * addressed to it; a person's discipline and location limits then apply to what was passed on.
 */
import { decide, type Permission, type Principal } from '@pm/policy';

export interface TransmittalScope {
  /** Those of the submittal revision passed on, when there is one. */
  readonly disciplineCode: string | null;
  readonly locationPath: string | null;
}

export interface TransmittalAccess {
  readonly mayView: (record: TransmittalScope) => boolean;
  readonly mayAcknowledge: (record: TransmittalScope) => boolean;
}

export function transmittalAccess(principal: Principal, projectId: string): TransmittalAccess {
  const allows = (permission: Permission, { disciplineCode, locationPath }: TransmittalScope) =>
    decide({
      principal,
      permission,
      resource: {
        tenantId: principal.tenantId,
        projectId,
        ownerOrgId: principal.orgId,
        assignedOrgId: principal.orgId,
        ...(disciplineCode === null ? {} : { discipline: disciplineCode }),
        ...(locationPath === null ? {} : { locationPath }),
      },
    }).effect === 'allow';
  return {
    mayView: (record) => allows('transmittal:view', record),
    // The policy engine itself refuses a suspended company's writes.
    mayAcknowledge: (record) => allows('transmittal:acknowledge', record),
  };
}
