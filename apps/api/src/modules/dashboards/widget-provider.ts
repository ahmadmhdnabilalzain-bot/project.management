import type { WidgetId, WidgetParams } from '@pm/contracts';
import type { Permission } from '@pm/policy';
import type { RequestPrincipal } from '../../platform/authz/index.js';

/** Everything a source may know about the question. There is no way to ask without the caller. */
export interface WidgetRequest {
  /** The caller's seat on the project, as the policy sees it. */
  readonly principal: RequestPrincipal;
  readonly projectId: string;
  /** The seat's participation on the project, which the row rules of a record may ask for. */
  readonly participantId?: string;
  /** What the seat holds here, for a widget that shows a section only to some. */
  readonly permissions: ReadonlySet<Permission>;
  readonly params: WidgetParams;
  readonly language: 'en' | 'ar' | undefined;
}

/**
 * The source of one widget, written and owned by the module that owns the data. It counts and
 * lists only what the caller may open, and a count of people goes through the roster's headcount,
 * which folds small cells (RULINGS section 22).
 */
export interface WidgetProvider {
  readonly widgetId: WidgetId;
  /** The filters it applies. Any other one is refused. */
  readonly accepts: readonly (keyof WidgetParams)[];
  /**
   * The decision of the screen that lists these records, where holding the permission is not
   * enough for it: a caller it refuses is not offered the widget. Absent: the permission decides.
   */
  readonly admits?: (principal: RequestPrincipal, projectId: string) => boolean;
  /** The shape of the widget's `resultSchema`. It is checked before it leaves. */
  read(request: WidgetRequest): Promise<unknown>;
}

export const WIDGET_PROVIDERS = Symbol('WIDGET_PROVIDERS');
