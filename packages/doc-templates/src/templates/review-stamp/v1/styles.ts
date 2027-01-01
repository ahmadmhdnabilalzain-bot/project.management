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

/** The three columns of the stamp: the codes, who reviewed, and which record. */
const COLUMNS_PT = [176, 212, 130] as const;
/**
 * How wide a character is taken to be, as a share of the type size: words of a name, and a
 * number, which can be all of the widest capitals.
 */
const CHARACTER = 0.72;
const WIDEST_CHARACTER = 1;
/** What is left of the third column for its text, inside the frame, its gaps and rules. */
const RECORD_TEXT_PT = 84;
/** What a seal takes from the column of the reviewer. */
const SEAL_PT = 46;
/** Rows of the codes, each with its box. */
const CODES_PT = 3 * 15 + 44;
/** The head band and the space inside the borders. */
const PADDING_PT = 32;

const linesOf = (text: string, width: number, size: number, character = CHARACTER): number =>
  Math.max(1, Math.ceil((text.length * size * character) / width));

export interface StampTexts {
  readonly condition: string;
  readonly organisation: string;
  readonly reviewer: string;
  readonly reference: string;
  /** The line that says whether the decision was signed. */
  readonly statement: string;
  readonly disclaimer: string;
  readonly sealed: boolean;
  /** Whether the date to send it again is printed. */
  readonly dated: boolean;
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
  const by = COLUMNS_PT[1] - (texts.sealed ? SEAL_PT : 0);
  const head = 12 * linesOf(texts.organisation, WIDTH_PT - 130, 9);
  const who =
    (texts.dated ? 24 : 0) +
    11 * linesOf(texts.condition, COLUMNS_PT[1] - 14, 7.5) +
    10 +
    12 * linesOf(texts.reviewer, by - 14, 7.5) +
    11 +
    4;
  const number = linesOf(texts.reference, RECORD_TEXT_PT, 7.5, WIDEST_CHARACTER);
  const about = 11 * number + 11 + 2 * 9 + 4 * 9;
  const foot =
    10 * linesOf(texts.statement, WIDTH_PT - 24, 6.8) +
    9 * linesOf(texts.disclaimer, WIDTH_PT - 24, 6.2);
  const tallest = Math.max(CODES_PT, who, about);
  return Math.ceil(
    (head + tallest + foot + PADDING_PT + 2 * MARGIN_PT) * stampScale(widthPt, heightPt),
  );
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
  const [codes, by] = COLUMNS_PT;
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
p{margin:0;overflow-wrap:anywhere}
.head{display:flex;gap:${pt(10)};align-items:center;justify-content:space-between;
background:${ink};color:#fff;border-radius:${pt(1.5)};padding:${pt(3)} ${pt(8)}}
.title{font-size:${pt(8)};font-weight:700;flex:none}
.organisation{font-weight:700;font-size:${pt(9)};min-width:0;text-align:end}
.frame{display:flex;gap:${pt(8)};align-items:stretch;padding:${pt(5)} ${pt(5)}}
.codes{width:${pt(codes)};flex:none;display:flex;flex-direction:column;justify-content:center;
gap:${pt(1)}}
.code{display:flex;gap:${pt(6)};align-items:center;color:#4a5663}
.letter{flex:none;width:${pt(12)};height:${pt(12)};line-height:${pt(12)};text-align:center;
border:${pt(0.6)} solid #8b959f;font-weight:700;font-size:${pt(8)}}
.label{font-size:${pt(7.5)};min-width:0}
.chosen{color:${ink}}
.chosen .letter{background:${ink};border-color:${ink};color:#fff}
.chosen .label{font-weight:700;font-size:${pt(11.5)};line-height:1.2}
.chosen .letter{width:${pt(22)};height:${pt(22)};line-height:${pt(22)};font-size:${pt(15)};
margin-inline-start:${pt(-5)}}
.code.chosen{padding:${pt(2)} 0}
.by,.about{border-inline-start:${pt(0.5)} solid ${ink};padding-inline-start:${pt(8)}}
.by{width:${pt(by)};flex:none;box-sizing:border-box;display:flex;flex-direction:column;
justify-content:center;gap:${pt(4)}}
.who{display:flex;gap:${pt(6)};align-items:center}
.who>div{flex:1;min-width:0}
.condition{font-weight:700;font-size:${pt(7.5)};line-height:1.35}
.again{align-self:flex-start;border:${pt(1)} solid ${ink};border-radius:${pt(2)};color:${ink};
padding:${pt(1.5)} ${pt(6)};font-size:${pt(7.5)}}
.again strong{display:block;font-size:${pt(10)};line-height:1.3}
.name{font-weight:700;font-size:${pt(8.5)}}
.about{flex:1;min-width:0;display:flex;flex-direction:column;justify-content:center}
.seal{width:${pt(40)};height:${pt(40)};object-fit:contain}
.caption{color:#4a5663;font-size:${pt(6.2)}}
.record{font-weight:700}
.digits{font-size:${pt(6.2)};letter-spacing:${pt(0.2)};font-variant-numeric:tabular-nums}
.foot{border-top:${pt(0.5)} solid ${ink};padding:${pt(3)} ${pt(8)} ${pt(2)};text-align:center}
.signed{font-weight:700;font-size:${pt(6.8)};color:${ink}}
.unsigned{font-size:${pt(6.8)};color:#4a5663}`;
}
