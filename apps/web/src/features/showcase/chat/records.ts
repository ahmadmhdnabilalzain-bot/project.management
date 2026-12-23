/** What a conversation is on: its number, its title and, when there is a screen for it, the way there. */
import type { ChatData } from './data';

export type Target =
  /** A screen of the real app, found by a search in its register. */
  | { readonly screen: 'submittals' | 'drawings'; readonly search: string }
  /** A page of the showcase, `<area>/<page>[/<id>]`; shown only if that area is there. */
  | { readonly screen: 'showcase'; readonly ref: string };

export interface RecordOfChat {
  readonly kind:
    | 'submittal'
    | 'rfi'
    | 'document'
    | 'inspection'
    | 'blocker'
    | 'meeting'
    | 'permit'
    | 'payment'
    | 'decision';
  readonly number: string | undefined;
  readonly title: string;
  readonly titleAr?: string | undefined;
  readonly target: Target | undefined;
}

/**
 * The submittals of the example data that the demo really enters into the register. Any other one
 * is named without a link, since a search would find nothing.
 */
export const ENTERED_SUBMITTALS = new Set(
  ['002', '003', '005', '006', '007', '010', '011', '012', '013', '014', '015', '016'].map(
    (n) => `sub-${n}`,
  ),
);

const page = (ref: string): Target => ({ screen: 'showcase', ref });

export function recordOf(data: ChatData, reference: string): RecordOfChat | undefined {
  const [collection = '', id = ''] = reference.split(':');
  const byId = <T extends { readonly id: string }>(rows: readonly T[]) =>
    rows.find((row) => row.id === id);
  switch (collection) {
    case 'submittals': {
      const row = byId(data.documents.submittals);
      // The real register gives its own numbers, so the way there is by title.
      return (
        row && {
          kind: 'submittal',
          number: row.number,
          title: row.title,
          titleAr: row.title_ar,
          target: ENTERED_SUBMITTALS.has(row.id)
            ? { screen: 'submittals', search: row.title }
            : undefined,
        }
      );
    }
    case 'documents': {
      const row = byId(data.documents.documents);
      return (
        row && {
          kind: 'document',
          number: row.number,
          title: row.title,
          target: row.number ? { screen: 'drawings', search: row.number } : undefined,
        }
      );
    }
    case 'rfis': {
      const row = byId(data.documents.rfis);
      return (
        row && {
          kind: 'rfi',
          number: row.number,
          title: row.subject,
          target: page(`communication/rfis/${row.id}`),
        }
      );
    }
    case 'meetings': {
      const row = byId(data.operations.meetings);
      return (
        row && {
          kind: 'meeting',
          number: row.number,
          title: row.title,
          titleAr: row.title_ar,
          target: page(`communication/minutes/${row.id}`),
        }
      );
    }
    case 'decisions': {
      const row = byId(data.decisions.decisions);
      return (
        row && {
          kind: 'decision',
          number: row.ref,
          title: row.title,
          titleAr: row.title_ar,
          target: page(`communication/decisions/${row.id}`),
        }
      );
    }
    case 'inspections': {
      const row = byId(data.operations.inspections);
      return row && { kind: 'inspection', number: row.number, title: row.title, target: undefined };
    }
    case 'blockers': {
      const row = byId(data.operations.blockers);
      return row && { kind: 'blocker', number: undefined, title: row.title, target: undefined };
    }
    case 'permits': {
      // The authority register holds approvals, not these permits: there is nothing to link to.
      const row = byId(data.money.permits);
      return row && { kind: 'permit', number: row.number, title: row.title, target: undefined };
    }
    case 'payments': {
      const row = byId(data.money.payments);
      return (
        row && {
          kind: 'payment',
          number: undefined,
          title: row.period,
          target: page('money/claims'),
        }
      );
    }
    default:
      return undefined;
  }
}
