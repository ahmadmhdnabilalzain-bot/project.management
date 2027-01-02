import type { INVITATION_STATUSES } from '../../../platform/database/schema/index.js';

export interface Invitation {
  readonly id: string;
  readonly bidderOrgId: string;
  readonly nameEn: string;
  readonly nameAr: string | null;
  readonly status: (typeof INVITATION_STATUSES)[number];
  readonly invitedAt: Date;
}
