import type { DocumentLocale } from '../../../core/types.js';
import { FONT_FACE_CSS, FONT_STACK } from '../../../core/fonts.js';
import type { ReviewCode } from '../../../core/review-codes.js';

export const BOTTOM_MARGIN_MM = 18;

/**
 * The ink of each meaning, all readable on white. Colour is only an aid: the letter and the
 * words carry the meaning on a black and white print.
 */
const INK: Readonly<Record<ReviewCode, string>> = {
  approved: '#1d6b3c',
  approved_with_comments: '#7a5200',
  revise_and_resubmit: '#9a3d0a',
  rejected: '#9b1c1c',
};

/**
 * A4 on a single 4 mm rhythm. Logical properties only, so the same sheet mirrors for Arabic.
 * The accent is a parsed `#rrggbb` value: nothing else from the input reaches the stylesheet.
 */
export function reviewSheetCss(accent: string, outcome: ReviewCode): string {
  return `${FONT_FACE_CSS}
@page{size:A4 portrait;margin:14mm 14mm ${BOTTOM_MARGIN_MM}mm}
:root{--accent:${accent};--stamp:${INK[outcome]};--ink:#16212b;--muted:#5b6875;--rule:#c9d1d9;--tint:#f4f6f8}
*{box-sizing:border-box;margin:0;padding:0}
html{-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{font-family:${FONT_STACK};font-size:9pt;line-height:1.45;color:var(--ink)}
body:lang(ar){line-height:1.65}
bdi,td,dd,p,li,span{overflow-wrap:anywhere}
.masthead{display:grid;grid-template-columns:minmax(0,1fr) fit-content(55%);gap:8mm;align-items:end;padding-block-end:4mm;border-block-end:2pt solid var(--accent)}
.brand{display:flex;gap:4mm;align-items:center;min-width:0}
.brand img{max-width:36mm;max-height:16mm}
.brand strong{display:block;font-size:12pt}
.brand span{display:block;color:var(--muted);font-size:8pt}
.identity{text-align:end;min-width:0}
.identity h1{font-size:15pt;line-height:1.2;color:var(--accent)}
.identity p{margin-block-start:1mm}
.identity .number{font-size:11pt;font-weight:700}
.identity .label{color:var(--muted);font-size:8pt;font-weight:400;margin-inline-end:2mm;white-space:nowrap}
h2{font-size:7.5pt;font-weight:700;color:var(--muted);text-transform:uppercase;margin-block:5mm 1.5mm}
:lang(ar) h2{text-transform:none;font-size:8.5pt}
.facts{display:grid;grid-template-columns:1.4fr 1fr 1fr;margin-block-start:4mm;border-block-start:0.6pt solid var(--rule);border-inline-start:0.6pt solid var(--rule)}
.facts div{padding:2mm 3mm;border-block-end:0.6pt solid var(--rule);border-inline-end:0.6pt solid var(--rule);min-width:0}
.facts dt{color:var(--muted);font-size:7.5pt}
.facts dd{font-weight:700}
.facts .two{grid-column:span 2}
.facts .row{grid-column:1/-1}
.documents{list-style:none;border-block-start:0.6pt solid var(--rule)}
.documents li{display:grid;grid-template-columns:44mm minmax(0,1fr) fit-content(30%);gap:4mm;padding:1.6mm 0;border-block-end:0.6pt solid var(--rule)}
.documents .rev{color:var(--muted);text-align:end}
.stamp{display:grid;grid-template-columns:24mm minmax(0,1fr) 40mm;gap:3mm 4mm;align-items:center;border:3pt double var(--stamp);padding:4mm;break-inside:avoid}
.letter{font-size:40pt;font-weight:700;line-height:1;color:var(--stamp);text-align:center;border-inline-end:0.6pt solid var(--stamp);padding-block:2mm}
.verdict h3{font-size:14pt;line-height:1.25;color:var(--stamp);text-transform:uppercase}
:lang(ar) .verdict h3{text-transform:none}
.verdict .condition{margin-block-start:1mm;font-weight:700}
.verdict .again{display:inline-block;margin-block-start:2mm;border:1.2pt solid var(--stamp);border-radius:1.5mm;padding:1mm 3mm;color:var(--stamp);font-weight:700;font-size:10.5pt}
.verdict .again strong{font-size:12.5pt}
.verdict dl{display:grid;grid-template-columns:fit-content(32mm) minmax(0,1fr);column-gap:3mm;margin-block-start:2.5mm}
.verdict dt{color:var(--muted)}
.seal{text-align:center;color:var(--stamp);min-width:0}
.seal img{display:block;max-width:38mm;max-height:32mm;margin:0 auto}
.mark{border:2.4pt double var(--stamp);border-radius:2.5mm;padding:2mm;font-size:7.5pt;font-weight:700;line-height:1.35}
.mark-word{font-size:10pt;text-transform:uppercase;border-block:0.6pt solid var(--stamp);margin-block:1.2mm;padding-block:0.4mm}
:lang(ar) .mark-word{text-transform:none}
.mark-code{font-size:13pt;line-height:1.2}
.disclaimer{grid-column:1/-1;border-block-start:0.6pt solid var(--rule);padding-block-start:2mm;font-size:7.5pt;color:var(--muted)}
table{width:100%;border-collapse:collapse;table-layout:fixed}
thead{display:table-header-group}
th{background:var(--accent);color:#fff;font-size:8pt;text-align:start;padding:2mm}
td{padding:1.8mm 2mm;border-block-end:0.6pt solid var(--rule);vertical-align:top}
td:first-child{white-space:nowrap;overflow-wrap:normal}
tbody tr{break-inside:avoid}
tbody tr:nth-child(even){background:var(--tint)}
/* The totals and the closing block never stand alone: the last comment goes with them. */
tbody tr.tail{break-before:avoid;break-inside:avoid;background:none}
tbody tr.tail>td{padding:0;border:0}
.c-number{width:16mm}.c-action{width:30mm}
.text{white-space:pre-line}
.reference{display:block;color:var(--muted);font-size:8pt}
.required{font-weight:700}
.totals{display:flex;gap:6mm;justify-content:flex-end;margin-block-start:2mm;color:var(--muted);break-inside:avoid}
.totals strong{color:var(--ink);margin-inline-start:2mm}
.closing{margin-block-start:5mm;break-inside:avoid}
.signature-slot{height:26mm;border:0.8pt dashed var(--rule);display:flex;flex-direction:column;align-items:center;justify-content:center;color:var(--muted);font-size:8pt}
.legend{display:flex;flex-wrap:wrap;gap:0 4mm;color:var(--muted);font-size:7.5pt;margin-block-start:3mm}
.legend dt{font-weight:700}
.legend div{display:flex;gap:1mm}
.legend div>bdi{color:var(--ink);font-weight:700}`;
}

/** Up to here a number sits on one line where the sheet prints it. */
const SHORT_NUMBER = 40;
/** A line of a long number in the running footer. */
const FOOTER_LINE = /.{1,56}/g;

/**
 * A long number as the footer prints it: whole, on as many lines as it needs. A page margin box
 * breaks a line only where it is told to.
 */
export function numberLines(number: string): string {
  return number.length <= SHORT_NUMBER ? number : (number.match(FOOTER_LINE) ?? []).join('\n');
}

/**
 * A number a project's pattern makes can be longer than a line of the footer or of the signature
 * slot. These rules are added for such a number only, so that every sheet the template drew before
 * it took one is drawn byte for byte as it was (ADR-0017 D5).
 */
export function longNumberCss(number: string, locale: DocumentLocale): string {
  if (number.length <= SHORT_NUMBER) return '';
  const start = locale === 'ar' ? 'right' : 'left';
  return `\n@page{@bottom-${start}{white-space:pre-line}}
.signature-slot p{max-width:100%;text-align:center}
.signature-slot p *{white-space:normal;overflow-wrap:anywhere}`;
}

/**
 * The signed statement is a sentence, so it wraps inside the signature place. Added to a signed
 * sheet only: an unsigned one is drawn byte for byte as it was (ADR-0017 D5).
 */
export const SIGNED_CSS = `\n.signature-slot{padding:0 4mm}
.signature-slot p{max-width:100%;text-align:center;white-space:normal;overflow-wrap:anywhere}`;
