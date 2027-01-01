import { FONT_FACE_CSS, FONT_STACK } from '../../../core/fonts.js';

export const BOTTOM_MARGIN_MM = 18;

/** Logical properties only, so the same sheet mirrors for Arabic. */
export function tableExportCss(accent: string): string {
  return `${FONT_FACE_CSS}
@page{size:A4 portrait;margin:14mm 12mm ${BOTTOM_MARGIN_MM}mm}
:root{--accent:${accent};--ink:#16212b;--muted:#5b6875;--rule:#c9d1d9;--tint:#f4f6f8}
*{box-sizing:border-box;margin:0;padding:0}
html{-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{font-family:${FONT_STACK};font-size:8.5pt;line-height:1.45;color:var(--ink)}
body:lang(ar){line-height:1.65}
bdi,td,span,p{overflow-wrap:anywhere}
header{padding-block-end:3mm;border-block-end:2pt solid var(--accent)}
h1{font-size:14pt;line-height:1.25;color:var(--accent)}
header p{color:var(--muted);font-size:8pt}
table{width:100%;border-collapse:collapse;margin-block-start:4mm}
thead{display:table-header-group}
th{background:var(--accent);color:#fff;font-size:8pt;text-align:start;padding:1.8mm}
td{padding:1.5mm 1.8mm;border-block-end:0.6pt solid var(--rule);vertical-align:top}
td.tight{white-space:nowrap;overflow-wrap:normal}
tbody tr{break-inside:avoid}
tbody tr:nth-child(even){background:var(--tint)}
.count{margin-block-start:2mm;text-align:end;color:var(--muted)}`;
}
