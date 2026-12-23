/** An inspection and the approval it serves open each other. */
import approvalsData from './data/approvals.yaml';
import inspectionsData from './data/inspections.yaml';
import type { RecordLink } from '../define-area';
import { parseApprovals, parseInspections } from './model';
import { resolveSeed, uaeToday } from '../seed';

const read = (data: unknown) => resolveSeed(data, uaeToday(), (day) => day);
const words = (record: { title: string; title_ar: string }) => ({
  en: record.title,
  ar: record.title_ar,
});

export function authorityLinks(): RecordLink[] {
  const { approvals } = parseApprovals(read(approvalsData));
  const { inspections } = parseInspections(read(inspectionsData));
  return inspections.flatMap((inspection) => {
    const approval = approvals.find((each) => each.id === inspection.approval);
    if (!approval) return [];
    return [
      {
        from: { ref: `authority/inspections/${inspection.id}`, title: words(inspection) },
        to: { ref: `authority/register/${approval.id}`, title: words(approval) },
      },
    ];
  });
}
