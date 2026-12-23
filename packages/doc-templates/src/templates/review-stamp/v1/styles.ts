import { FONT_FACE_CSS, FONT_STACK } from '../../../core/fonts.js';
import type { ReviewCode } from '../../../core/review-codes.js';

/** One ink for each result, dark enough to read over drawing lines and in a grey print. */
const INK: Readonly<Record<ReviewCode, string>> = {
  approved: '#1b6b3a',
  approved_with_comments: '#0b4f6c',
  revise_and_resubmit: '#9a4a00',
  rejected: '#a11d1d',
};

/** Width of the stamp and its distance from the edges on an A4 sheet, in points. */
const WIDTH_PT = 250;
const MARGIN_PT = 18;
const A4_SHORT_SIDE_PT = 595;

/**
 * How much larger than on A4 the stamp is drawn. A drawing sheet is read reduced, so the stamp
 * grows with it, by the square root of the sheet's size: twice as large on A0.
 */
export function stampScale(widthPt: number, heightPt: number): number {
  const byPaper = Math.sqrt(Math.min(widthPt, heightPt) / A4_SHORT_SIDE_PT);
  const fitting = (widthPt - 2 * MARGIN_PT) / WIDTH_PT;
  return Math.min(Math.max(byPaper, 1), 2.4, fitting);
}

export function reviewStampCss(
  { widthPt, heightPt }: { widthPt: number; heightPt: number },
  outcome: ReviewCode,
): string {
  const k = stampScale(widthPt, heightPt);
  const pt = (value: number): string => `${(value * k).toFixed(2)}pt`;
  const ink = INK[outcome];
  return `${FONT_FACE_CSS}
@page{size:${widthPt}pt ${heightPt}pt;margin:0}
html,body{margin:0;padding:0;background:transparent}
body{font-family:${FONT_STACK};color:#111820;font-size:${pt(7.5)};line-height:1.45}
.stamp{position:fixed;right:${pt(MARGIN_PT)};bottom:${pt(MARGIN_PT)};width:${pt(WIDTH_PT)};
box-sizing:border-box;background:#fff;border:${pt(1.8)} solid ${ink};border-radius:${pt(3)};
padding:${pt(2)}}
.frame{border:${pt(0.5)} solid ${ink};border-radius:${pt(1.5)};padding:${pt(6)} ${pt(8)} ${pt(5)}}
p{margin:0;overflow-wrap:anywhere}
.verdict{display:flex;gap:${pt(8)};align-items:center;color:${ink};
border-bottom:${pt(0.5)} solid ${ink};padding-bottom:${pt(5)};margin-bottom:${pt(4)}}
.letter{font-size:${pt(30)};font-weight:700;line-height:1;min-width:${pt(30)};text-align:center}
.label{font-size:${pt(11.5)};font-weight:700;line-height:1.25}
.condition{color:#111820;font-weight:400;font-size:${pt(7.5)};line-height:1.35}
.by{display:flex;gap:${pt(6)};align-items:center}
.by>div{flex:1;min-width:0}
.seal{width:${pt(44)};height:${pt(44)};object-fit:contain}
.organisation{font-weight:700;font-size:${pt(8.5)}}
.caption,.unsigned{color:#4a5663;font-size:${pt(6.2)}}
.record{display:flex;justify-content:space-between;gap:${pt(8)};margin-top:${pt(3)};font-weight:700}
.hash{margin-top:${pt(3)};border-top:${pt(0.5)} solid #b9c2cc;padding-top:${pt(3)}}
.digits{font-size:${pt(6.2)};letter-spacing:${pt(0.2)};font-variant-numeric:tabular-nums}
.unsigned{margin-top:${pt(2)}}`;
}
