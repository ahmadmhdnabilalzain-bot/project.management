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
  /** Published to be priced, never to be built from. */
  readonly forTender: boolean;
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

function state(facts: PrintFacts): { said: string; across?: string } {
  if (facts.voided) return { said: 'VOID DRAWING', across: 'VOID' };
  if (facts.container === 'published') return { said: 'Current when printed' };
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

// Both languages: whoever finds the sheet on a site must be able to read that it is not for building.
const TENDER_LINE = 'ISSUED FOR TENDER - NOT FOR CONSTRUCTION / صادر للمناقصة - ليس للتنفيذ';
const TENDER_ACROSS = 'NOT FOR CONSTRUCTION · ليس للتنفيذ';

export function printMark(facts: PrintFacts): PrintMark {
  const { said, across } = state(facts);
  const saidAll = facts.forTender ? `${TENDER_LINE} · ${said}` : said;
  return {
    lines: [
      `UNCONTROLLED WHEN PRINTED · ${facts.drawingNumber} · Rev ${facts.code} · ${saidAll}`,
      `Printed ${uaeTime.format(facts.printedAt)} (UAE) by ${facts.personName}, ${facts.companyName}`,
    ],
    watermark: across ?? (facts.forTender ? TENDER_ACROSS : undefined),
    qrText: facts.url,
  };
}
