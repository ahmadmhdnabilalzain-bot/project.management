/**
 * What a tool of the catalogue is (design §4.1): a read through a module's own read port, as the
 * asking user. The model supplies only the arguments, never who is asking or which project.
 */
import type { z } from 'zod';

export interface Bilingual {
  readonly en: string;
  readonly ar: string;
}

export const DATA_CLASSES = ['S0', 'S1', 'S2'] as const;
export type DataClass = (typeof DATA_CLASSES)[number];

/** Taken from the session. */
export interface AskContext {
  readonly tenantId: string;
  readonly projectId: string;
  readonly userId: string;
  readonly orgId: string;
  readonly may: (permission: string) => boolean;
  /** The tenant's ceiling: a record above it is counted, never sent to the model. */
  readonly maxClass: 'S1' | 'S2';
}

export interface ToolRecord {
  readonly recordType: string;
  readonly recordId: string;
  /** The human reference, such as `WIR-AZR-0042`. */
  readonly ref: string;
  readonly title?: string | undefined;
  readonly status?: string | undefined;
  /** Further values of the list view: dates and company names. */
  readonly facts?: readonly { readonly label: Bilingual; readonly value: string }[] | undefined;
  /** The record's page in the app, built by our code. */
  readonly path: string;
  readonly dataClass: DataClass;
}

export interface ToolReading {
  /** What was looked at, in words: "open inspections of this project". */
  readonly scope: Bilingual;
  readonly records: readonly ToolRecord[];
  /** All that match, which may be more than were returned. */
  readonly total: number;
}

export interface AssistantTool<Args = unknown> {
  readonly name: string;
  readonly description: string;
  readonly argsSchema: z.ZodType<Args>;
  /** The permissions the screen's own route needs, all of them. */
  readonly requires: readonly string[];
  /** Opens its own short read-only transaction; none is held across a model call (AS-3). */
  read(context: AskContext, args: Args): Promise<ToolReading>;
}
