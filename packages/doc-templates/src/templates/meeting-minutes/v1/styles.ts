import { FONT_FACE_CSS, FONT_STACK } from '../../../core/fonts.js';

export const BOTTOM_MARGIN_MM = 18;

/** Logical properties only, so the same sheet mirrors for Arabic. */
export function meetingMinutesCss(accent: string): string {
  return `${FONT_FACE_CSS}
@page{size:A4 portrait;margin:14mm 12mm ${BOTTOM_MARGIN_MM}mm}
:root{--accent:${accent};--ink:#16212b;--muted:#5b6875;--rule:#c9d1d9}
*{box-sizing:border-box;margin:0;padding:0}
html{-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{font-family:${FONT_STACK};font-size:9pt;line-height:1.5;color:var(--ink)}
body:lang(ar){line-height:1.7}
bdi,span,p,li{overflow-wrap:anywhere}
header{padding-block-end:3mm;border-block-end:2pt solid var(--accent)}
h1{font-size:14pt;line-height:1.3;color:var(--accent)}
h2{font-size:10.5pt;color:var(--accent);margin-block:5mm 2mm;break-after:avoid}
.other{color:var(--muted);font-weight:400}
.meta{color:var(--muted);font-size:8pt}
ol,ul{list-style:none}
.item,.attendee{break-inside:avoid;padding-block:2mm;border-block-end:0.6pt solid var(--rule)}
.tag{color:var(--muted);font-size:8pt}
.text{white-space:pre-wrap}`;
}
