/**
 * The checks a run may make (design §2.1). A change is a reviewed change. Every check names the
 * clauses it rests on, because a hint without its source clause is never shown; the numbers are
 * those of the design's research list. Classes (b) to (d) are not here yet.
 */
export const CATALOGUE_V1 = [
  check(1, 'Title block is complete', 'title_block', '1.1'),
  check(2, 'Revision table agrees with the title block', 'revision', '1.2'),
  check(3, 'Sheet index matches the sheets', 'cross_sheet_reference', '1.3'),
  check(4, 'Section and detail marks point to sheets that exist', 'cross_sheet_reference', '1.4'),
  check(5, 'Every symbol is in the legend', 'other', '1.5'),
  check(6, 'Material notes agree with the specification', 'specification_mismatch', '1.6'),
  check(7, 'Notes cite the edition in force', 'other', '2.1'),
  check(8, 'Approval stamp block is present', 'other', '1.8'),
  check(9, 'Structural design basis is stated', 'other', '2.2'),
  check(10, 'Fire rating of the cladding is stated', 'other', '2.3'),
];

function check(no: number, title: string, category: string, clause: string) {
  return {
    checkId: `R1-${String(no).padStart(2, '0')}`,
    checkClass: 'a' as const,
    title,
    category,
    clauseIds: [`ZZ-INVENTED-${clause}`],
  };
}
