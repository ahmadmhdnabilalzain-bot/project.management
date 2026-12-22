import { FONT_FACE_CSS } from '../../../core/fonts.js';
import type { DocumentLocale } from '../../../core/types.js';

const STACKS: Record<DocumentLocale, string> = {
  en: "'PM Latin','PM Arabic'",
  ar: "'PM Arabic','PM Latin'",
};

/**
 * A4 on a single 4 mm rhythm. Logical properties only, so the same sheet mirrors for Arabic.
 * The accent is a parsed `#rrggbb` value: nothing else from the input reaches the stylesheet.
 */
export function transmittalCss(locale: DocumentLocale, accent: string): string {
  return `${FONT_FACE_CSS}
@page{size:A4 portrait;margin:14mm 14mm 18mm}
:root{--accent:${accent};--ink:#16212b;--muted:#5b6875;--rule:#c9d1d9;--tint:#f4f6f8}
*{box-sizing:border-box;margin:0;padding:0}
html{-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{font-family:${STACKS[locale]};font-size:9pt;line-height:1.45;color:var(--ink)}
bdi,td,dd,p,li,span{overflow-wrap:anywhere}
.masthead{display:grid;grid-template-columns:1fr auto;gap:8mm;align-items:end;padding-block-end:4mm;border-block-end:2pt solid var(--accent)}
.brand{display:flex;gap:4mm;align-items:center;min-width:0}
.brand img{max-width:36mm;max-height:16mm}
.brand strong{display:block;font-size:12pt}
.brand span{display:block;color:var(--muted);font-size:8pt}
.identity{text-align:end}
.identity h1{font-size:15pt;line-height:1.2;color:var(--accent)}
.identity .number{font-size:11pt;font-weight:700;margin-block-start:1mm}
.identity .label{color:var(--muted);font-size:8pt;font-weight:400;margin-inline-end:2mm}
.parties{display:grid;grid-template-columns:1fr 1fr;gap:6mm;margin-block-start:5mm}
.party{border:0.6pt solid var(--rule);border-block-start:2pt solid var(--accent);padding:3mm 4mm;min-width:0}
h2{font-size:7.5pt;font-weight:700;color:var(--muted);text-transform:uppercase;margin-block-end:1.5mm}
:lang(ar) h2{text-transform:none;font-size:8.5pt}
.party strong{display:block;font-size:10pt}
.party span{display:block}
.facts{display:grid;grid-template-columns:1.4fr 1fr 1fr;margin-block-start:4mm;border-block-start:0.6pt solid var(--rule);border-inline-start:0.6pt solid var(--rule)}
.facts div{padding:2mm 3mm;border-block-end:0.6pt solid var(--rule);border-inline-end:0.6pt solid var(--rule);min-width:0}
.facts dt{color:var(--muted);font-size:7.5pt}
.facts dd{font-weight:700}
.facts .wide{grid-column:1/-1}
.purposes{display:flex;flex-wrap:wrap;gap:2mm 6mm;list-style:none;margin-block-start:4mm}
.purposes li{display:flex;gap:1.5mm;align-items:center}
.box{display:inline-block;width:3mm;height:3mm;border:0.8pt solid var(--ink)}
.checked .box{background:var(--accent);border-color:var(--accent)}
.checked{font-weight:700}
.purposes li:not(.checked){color:var(--muted)}
table{width:100%;border-collapse:collapse;table-layout:fixed;margin-block-start:5mm}
thead{display:table-header-group}
th{background:var(--accent);color:#fff;font-size:8pt;text-align:start;padding:2mm}
td{padding:1.8mm 2mm;border-block-end:0.6pt solid var(--rule);vertical-align:top}
tbody tr{break-inside:avoid}
tbody tr:nth-child(even){background:var(--tint)}
.c-index{width:8mm}.c-number{width:42mm}.c-revision{width:13mm}.c-status{width:17mm}.c-copies{width:15mm}
.center{text-align:center}
.total{margin-block-start:2mm;text-align:end;color:var(--muted)}
.total strong{color:var(--ink);margin-inline-start:2mm}
.remarks{margin-block-start:5mm;break-inside:avoid-page}
.remarks p{white-space:pre-line;border:0.6pt solid var(--rule);padding:3mm 4mm}
.signatures{display:grid;grid-template-columns:1fr 1fr;gap:6mm;margin-block-start:7mm;break-inside:avoid}
.signature{border:0.6pt solid var(--rule);padding:3mm 4mm;min-width:0}
.signature dl{display:grid;grid-template-columns:22mm 1fr;row-gap:3mm}
.signature dt{color:var(--muted)}
.signature dd{border-block-end:0.6pt dotted var(--muted);min-height:5mm}
.signature dd.sign{min-height:12mm}`;
}

/** Chromium prints footers outside the page, so they use the renderer's installed copies. */
export const FOOTER_CSS = `*{margin:0;padding:0;box-sizing:border-box}
html{-webkit-print-color-adjust:exact}
body{width:100%;font-family:'Noto Sans Arabic','Noto Sans';font-size:7.5px;color:#5b6875}
.furniture{display:flex;justify-content:space-between;width:210mm;padding:0 14mm}
span{font-family:'Noto Sans Arabic','Noto Sans'}`;
