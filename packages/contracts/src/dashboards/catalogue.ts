import { COMMERCIAL_WIDGETS } from './catalogue-commercial.js';
import { DELIVERY_WIDGETS } from './catalogue-delivery.js';
import { OVERSIGHT_WIDGETS } from './catalogue-oversight.js';
import type { WidgetDefinition } from './widget-definition.js';

/**
 * The widget catalogue: W01 to W45 from dashboards design §2.3 (W16, W25 and W31 are
 * unused ids and stay unused). Definitions only. No data provider exists in this slice.
 *
 * Reading the design table:
 * - A row listing several classes ("tile, table") registers its first class. The widget
 *   frame (S3) renders the rest from the same payload.
 * - CON widgets are class L. Design §3.4 says CON money has no read model, so the
 *   "R" in the §2.3 table for W13, W14, W17, W18, W20, W26 and W30 is registered as L.
 *   UNVERIFIED against the design owner: raised in the PR as an open question.
 * - W41 reads live and read-model sources. It is registered as R, its slower source.
 * - `a8` is `per_user` for lists, USER, CON and PRV widgets, and `split` for WSH
 *   aggregates. `none` is not used until the aggregate-leak suite exists (design §4.2).
 * - Result shapes are the shared class shapes of `result-shapes.ts`. The owning module's
 *   slice refines a shape and bumps `version`.
 * - Arabic titles are drafts for an Arabic reviewer (UNVERIFIED), as in PARTIES.md.
 * - Provider module and port names are proposals except where the design names the
 *   port (Blockers, OrgChart, LatestMinutes, ApprovedSamples). UNVERIFIED until each
 *   owning slice confirms its name.
 */
export const WIDGET_CATALOGUE: readonly WidgetDefinition[] = [
  ...DELIVERY_WIDGETS,
  ...OVERSIGHT_WIDGETS,
  ...COMMERCIAL_WIDGETS,
].sort((a, b) => a.id.localeCompare(b.id));
