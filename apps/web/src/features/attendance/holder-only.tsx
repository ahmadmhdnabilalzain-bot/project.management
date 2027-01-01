import { Navigate } from '@tanstack/react-router';
import type { ComponentType } from 'react';
import { useCan } from '../../shell/permissions';
import { useProjectId } from '../../shell/use-project-id';
import { TODAY_PATH } from './paths';
import { ATTENDANCE_PERMISSIONS } from './permissions';

/** A page of names: whoever may only read counts is taken to the counts. */
export function holderOnly(
  Page: ComponentType,
  permission: string = ATTENDANCE_PERMISSIONS.events,
): ComponentType {
  return function HolderOnly() {
    const can = useCan();
    const projectId = useProjectId() ?? '';
    if (!can(permission)) {
      return <Navigate to={TODAY_PATH} params={{ projectId }} replace />;
    }
    return <Page />;
  };
}
