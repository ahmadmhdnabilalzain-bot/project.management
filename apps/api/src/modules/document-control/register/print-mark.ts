/** The words of a controlled print copy (design 02 R-19, R-20). English, as drawings are. */
import { CALENDAR_TIME_ZONE } from '../../../platform/calendar/civil-date.js';
import type { PrintMark } from '../../../platform/documents/overlay/print-copy.js';

export interface PrintFacts {
  readonly drawingNumber: string;
  readonly code: string;
  readonly container: 'published' | 'archived';
  readonly archiveReason: 'superseded' | 'withdrawn' | 'project_closed' | null;
  /** The revision that replaced this one, when the company may see it. */
  readonly supersededByCode: string | null;
  readonly voided: boolean;
  /** For construction, with no contract revision published yet. */
  readonly contractRevisionPending: boolean;
  readonly printedAt: Date;
  readonly personName: string;
  readonly companyName: string;
  readonly url: string;
}

const uaeTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: CALENDAR_TIME_ZONE,
  dateStyle: 'short',
  timeStyle: 'short',
});

/** Said above the other lines, in both languages: the sheet is read on site. */
const CONTRACT_PENDING = [
  'Issued for construction, no contract revision published yet',
  'صدر للتنفيذ، ولم تُنشر مراجعة تعاقدية بعد',
] as const;

function state(facts: PrintFacts): {
  said: string;
  across?: string;
  notices?: readonly string[];
} {
  if (facts.voided) return { said: 'VOID DRAWING', across: 'VOID' };
  if (facts.container === 'published') {
    return facts.contractRevisionPending
      ? { said: 'Preliminary revision', notices: CONTRACT_PENDING }
      : { said: 'Current when printed' };
  }
  switch (facts.archiveReason) {
    case 'withdrawn':
      return { said: 'WITHDRAWN', across: 'WITHDRAWN' };
    case 'project_closed':
      return { said: 'ARCHIVED AT PROJECT CLOSEOUT', across: 'ARCHIVED' };
    default: {
      const by = facts.supersededByCode === null ? '' : ` BY ${facts.supersededByCode}`;
      return { said: `SUPERSEDED${by}`, across: 'SUPERSEDED' };
    }
  }
}

export function printMark(facts: PrintFacts): PrintMark {
  const { said, across, notices } = state(facts);
  return {
    lines: [
      `UNCONTROLLED WHEN PRINTED · ${facts.drawingNumber} · Rev ${facts.code} · ${said}`,
      `Printed ${uaeTime.format(facts.printedAt)} (UAE) by ${facts.personName}, ${facts.companyName}`,
    ],
    ...(notices === undefined ? {} : { notices }),
    watermark: across,
    qrText: facts.url,
  };
}
