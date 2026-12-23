/** Which quality records belong together: a failed check, the report it raised, the cubes. */
import quality from 'demo-seed:22-provisional-quality.yaml';
import operations from 'demo-seed:04-operations.yaml';
import type { LinkedRecord, RecordLink } from '../define-area';
import { parseOperations, parseQuality } from './records';

export function links(): readonly RecordLink[] {
  const { ncrs, register } = parseQuality(quality);
  const inspections = [...parseOperations(operations), ...register.inspections];
  const stories = new Map(register.ncr_details.map((story) => [story.ncr, story]));
  const ncrRecord = (id: string): LinkedRecord | null => {
    const ncr = ncrs.find((candidate) => candidate.id === id);
    const story = stories.get(id);
    if (!ncr || !story) return null;
    return {
      ref: `quality-safety/ncrs/${ncr.id}`,
      title: { en: `${ncr.ref} ${story.title}`, ar: `${ncr.ref} ${story.title_ar}` },
    };
  };

  const fromInspections = ncrs.flatMap((ncr): RecordLink[] => {
    const inspection = inspections.find((i) => ncr.source === `inspections:${i.id}`);
    const to = ncrRecord(ncr.id);
    if (!inspection || !to) return [];
    const isMaterial = inspection.id.startsWith('mir-');
    const from: LinkedRecord = {
      ref: `quality-safety/${isMaterial ? 'material-inspections' : 'inspections'}/${inspection.id}`,
      title: {
        en: `${inspection.number} ${inspection.title}`,
        ar: `${inspection.number} ${arabicTitle(inspection.id)}`,
      },
    };
    return [{ from, to }];
  });

  function arabicTitle(id: string): string {
    return (
      register.inspections.find((i) => i.id === id)?.title_ar ??
      register.existing.find((i) => i.inspection === id)?.title_ar ??
      ''
    );
  }

  const fromPours = register.pours.flatMap((pour): RecordLink[] => {
    const to = pour.ncr ? ncrRecord(pour.ncr) : null;
    if (!to) return [];
    const from = {
      ref: `quality-safety/cubes/${pour.id}`,
      title: { en: `${pour.ref} ${pour.element}`, ar: `${pour.ref} ${pour.element_ar}` },
    };
    return [{ from, to }];
  });

  // An inspection whose remark names a report opens it too: one delivery, one story.
  const fromRemarks = register.existing.flatMap((detail): RecordLink[] => {
    const ncr = ncrs.find((each) => detail.comment?.includes(each.ref));
    const inspection = inspections.find((each) => each.id === detail.inspection);
    const to = ncr ? ncrRecord(ncr.id) : null;
    if (!inspection || !to) return [];
    const slug = inspection.id.startsWith('mir-') ? 'material-inspections' : 'inspections';
    return [
      {
        from: {
          ref: `quality-safety/${slug}/${inspection.id}`,
          title: {
            en: `${inspection.number} ${inspection.title}`,
            ar: `${inspection.number} ${arabicTitle(inspection.id)}`,
          },
        },
        to,
      },
    ];
  });

  return [...fromInspections, ...fromPours, ...fromRemarks];
}
