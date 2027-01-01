/**
 * Table classes of ADR-0005 Amendment 2: the isolation a table needs beyond the tenant.
 * TEN is tenant-wide configuration, WSH is workspace-shared within a project, GRT is shared by
 * record grant, PRV is private to one organisation, CON is scoped to one contract, and TND is
 * the tender class (sealed bids, bidder-only rows; its policies are defined with the tender slice)
 * and MBR is member-scoped: a conversation's rows are readable by its members only (ADR-0020).
 *
 * The type lives in its own file so an area's `<area>.table-classes.ts` can import it without a
 * cycle through the composed registry in `table-classes.ts`.
 */
export type TableClass = 'TEN' | 'WSH' | 'GRT' | 'PRV' | 'CON' | 'TND' | 'MBR';

/** What one area (a module or a platform folder) declares: its own tables, one class each. */
export type AreaTableClasses = Readonly<Record<string, TableClass>>;
