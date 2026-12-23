import { FONT_FACE_CSS, FONT_STACK } from '../../../core/fonts.js';
import type { ReviewCode } from '../../../core/review-codes.js';

/** One ink for each result, dark enough to read over drawing lines and in a grey print. */
const INK: Readonly<Record<ReviewCode, string>> = {
  approved: '#1b6b3a',
  approved_with_comments: '#0b4f6c',
  revise_and_resubmit: '#9a4a00',
  rejected: '#a11d1d',
};

/** Width of the stamp and the space around it on an A4 sheet, in points. */
const WIDTH_PT = 540;
const MARGIN_PT = 14;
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

/** The three columns of the stamp: what it says, who said it, and about which record. */
const COLUMNS_PT = [196, 190, 132] as const;
/**
 * How wide a character is taken to be, as a share of the type size: words of a name, and a
 * number, which can be all of the widest capitals.
 */
const CHARACTER = 0.72;
const WIDEST_CHARACTER = 1;
/** What is left of the third column for its text, inside the frame, its gaps and rules. */
const RECORD_TEXT_PT = 86;
/** What a seal takes from the column of the reviewer. */
const SEAL_PT = 46;
const PADDING_PT = 24;

const linesOf = (text: string, width: number, size: number, character = CHARACTER): number =>
  Math.max(1, Math.ceil((text.length * size * character) / width));

export interface StampTexts {
  readonly label: string;
  readonly condition: string;
  readonly organisation: string;
  readonly reviewer: string;
  readonly reference: string;
  readonly sealed: boolean;
}

/**
 * The height of the strip the stamp needs under a sheet, guessed generously from its longest
 * texts: what does not fit is cut off by the strip, never drawn over the sheet, and the check
 * of the rendered file then refuses it.
 */
export function stampStripHeight(
  { widthPt, heightPt }: { widthPt: number; heightPt: number },
  texts: StampTexts,
): number {
  const [verdict] = COLUMNS_PT;
  const by = COLUMNS_PT[1] - (texts.sealed ? SEAL_PT : 0);
  const says = 14 * linesOf(texts.label, verdict - 40, 11.5);
  const condition = 11 * linesOf(texts.condition, verdict - 40, 7.5);
  const who =
    10 + 12 * linesOf(texts.organisation, by, 8.5) + 11 * linesOf(texts.reviewer, by, 7.5) + 11;
  const number = linesOf(texts.reference, RECORD_TEXT_PT, 7.5, WIDEST_CHARACTER);
  const about = 11 * number + 11 + 2 * 9 + 2 * 9 + 2 * 9;
  const tallest = Math.max(says + condition, who, about);
  return Math.ceil((tallest + PADDING_PT + 2 * MARGIN_PT) * stampScale(widthPt, heightPt));
}

export function reviewStampCss(
  sheet: { widthPt: number; heightPt: number },
  stripPt: number,
  outcome: ReviewCode,
): string {
  const { widthPt, heightPt } = sheet;
  const k = stampScale(widthPt, heightPt);
  const pt = (value: number): string => `${(value * k).toFixed(2)}pt`;
  const ink = INK[outcome];
  const [verdict, by] = COLUMNS_PT;
  return `${FONT_FACE_CSS}
@page{size:${widthPt}pt ${heightPt + stripPt}pt;margin:0}
html,body{margin:0;padding:0;background:transparent}
body{font-family:${FONT_STACK};color:#111820;font-size:${pt(7.5)};line-height:1.4}
.strip{position:fixed;left:0;bottom:0;width:${widthPt}pt;height:${stripPt}pt;overflow:hidden;
display:flex;align-items:center;justify-content:flex-end;box-sizing:border-box;
padding:0 ${pt(MARGIN_PT)}}
[dir=rtl] .strip{justify-content:flex-start}
.stamp{width:${pt(WIDTH_PT)};flex:none;box-sizing:border-box;background:#fff;
border:${pt(1.8)} solid ${ink};border-radius:${pt(3)};padding:${pt(2)}}
.frame{display:flex;gap:${pt(10)};align-items:stretch;border:${pt(0.5)} solid ${ink};
border-radius:${pt(1.5)};padding:${pt(6)} ${pt(8)}}
p{margin:0;overflow-wrap:anywhere}
.verdict{display:flex;gap:${pt(7)};align-items:center;color:${ink};width:${pt(verdict)};
min-width:0}
.verdict>div{min-width:0}
.letter{font-size:${pt(30)};font-weight:700;line-height:1;min-width:${pt(28)};text-align:center}
.label{font-size:${pt(11.5)};font-weight:700;line-height:1.2}
.condition{color:#111820;font-weight:400;font-size:${pt(7.5)};line-height:1.35}
.by,.about{border-inline-start:${pt(0.5)} solid ${ink};padding-inline-start:${pt(9)}}
.by{display:flex;gap:${pt(6)};align-items:center;width:${pt(by)};min-width:0}
.by>div{flex:1;min-width:0}
.about{flex:1;min-width:0;display:flex;flex-direction:column;justify-content:center}
.seal{width:${pt(40)};height:${pt(40)};object-fit:contain}
.organisation{font-weight:700;font-size:${pt(8.5)}}
.caption,.unsigned{color:#4a5663;font-size:${pt(6.2)}}
.record{font-weight:700}
.digits{font-size:${pt(6.2)};letter-spacing:${pt(0.2)};font-variant-numeric:tabular-nums}
.unsigned{margin-top:${pt(2)}}`;
}
