import type {
  AskContext,
  AssistantTool,
  ToolReading,
  ToolRecord,
} from '../../../src/platform/assistant-tools/tool.js';
import { z } from 'zod';

export const AS_OF = new Date('2027-01-05T08:00:00Z');

export const context = (overrides: Partial<AskContext> = {}): AskContext => ({
  tenantId: '00000000-0000-4000-8000-000000000001',
  projectId: '00000000-0000-4000-8000-000000000002',
  userId: '00000000-0000-4000-8000-000000000003',
  orgId: '00000000-0000-4000-8000-000000000004',
  principal: {
    tenantId: '00000000-0000-4000-8000-000000000001',
    userId: '00000000-0000-4000-8000-000000000003',
    orgId: '00000000-0000-4000-8000-000000000004',
    partyType: 'contractor',
    assignments: [],
  },
  scope: { tenantId: '00000000-0000-4000-8000-000000000001' },
  may: () => true,
  maxClass: 'S1',
  ...overrides,
});

export const record = (id: string, overrides: Partial<ToolRecord> = {}): ToolRecord => ({
  recordType: 'rfi',
  recordId: id,
  ref: `RFI-TWR-${id}`,
  title: `Question ${id}`,
  status: 'open',
  path: `/projects/p/rfis/${id}`,
  dataClass: 'S1',
  ...overrides,
});

export const reading = (records: readonly ToolRecord[], more = false): ToolReading => ({
  scope: { en: 'open requests for information', ar: 'طلبات المعلومات المفتوحة' },
  records,
  more,
});

export const tool = (
  read: AssistantTool['read'],
  overrides: Partial<AssistantTool> = {},
): AssistantTool => ({
  name: 'list_rfis',
  description: 'The requests for information of this project.',
  argsSchema: z.strictObject({ status: z.string().optional() }),
  requires: ['rfi:view'],
  read,
  ...overrides,
});
