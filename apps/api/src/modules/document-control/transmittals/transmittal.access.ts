/**
 * Who reads and acknowledges a transmittal. Row security shows a company those it sent and those
 * addressed to it; a person's discipline and location limits then apply to what was passed on.
 */
import { decide, type Permission, type Principal } from '@pm/policy';

/** The discipline and location of one record a transmittal lists. */
export interface TransmittalScope {
  readonly disciplineCode: string | null;
  readonly locationPath: string | null;
}

/** A person reads or acknowledges one whose every record is within their limits. */
export interface TransmittalAccess {
  readonly mayView: (records: readonly TransmittalScope[]) => boolean;
  readonly mayAcknowledge: (records: readonly TransmittalScope[]) => boolean;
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
    mayView: (records) => records.every((record) => allows('transmittal:view', record)),
    // The policy engine itself refuses a suspended company's writes.
    mayAcknowledge: (records) =>
      records.every((record) => allows('transmittal:acknowledge', record)),
  };
}
