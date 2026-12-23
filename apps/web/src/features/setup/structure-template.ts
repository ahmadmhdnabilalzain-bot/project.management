/** The empty file with its columns and a few rows that show the shape; the import reads it as is. */
const ROWS = [
  'code,parent_code,name_en,name_ar,node_type,responsible_org',
  'P1,,Plot 1,القطعة 1,plot,',
  'B1,P1,Tower A,البرج أ,building,',
  'L01,P1/B1,Level 1,الطابق 1,floor,',
  'STR,,Structure,الهيكل الإنشائي,package,',
  'RAFT,STR,Raft foundation,اللبشة,activity,',
];

/** With a byte-order mark, so that Excel reads the Arabic. */
export const STRUCTURE_TEMPLATE = `\uFEFF${ROWS.join('\r\n')}\r\n`;

export function downloadTemplate(): void {
  const url = URL.createObjectURL(
    new Blob([STRUCTURE_TEMPLATE], { type: 'text/csv;charset=utf-8' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = 'work-packages-and-places.csv';
  link.click();
  URL.revokeObjectURL(url);
}
