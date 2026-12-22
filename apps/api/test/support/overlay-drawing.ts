/** A synthetic A1 sheet in Arabic and English, and the marks a reviewer puts on it. */
import type { Size } from '../../src/platform/documents/overlay/placement.js';

export const A1_LANDSCAPE: Size = { width: 2384, height: 1684 };

const line = (x: number, y: number, w: number, h: number) =>
  `<div style="left:${String(x)}pt;top:${String(y)}pt;width:${String(w)}pt;height:${String(h)}pt;` +
  'border:2pt solid #334"></div>';
const label = (x: number, y: number, text: string) =>
  `<div style="left:${String(x)}pt;top:${String(y)}pt;font-size:36pt;white-space:nowrap">${text}</div>`;

export const DRAWING_BODY = [
  line(60, 60, 2260, 1560),
  line(200, 240, 900, 700),
  line(1100, 240, 800, 700),
  line(200, 940, 1700, 500),
  label(240, 280, 'LOBBY &middot; <span dir="rtl" lang="ar">بهو الاستقبال</span>'),
  label(1140, 280, 'PLANT ROOM &middot; <span dir="rtl" lang="ar">غرفة المعدات</span>'),
  label(240, 980, 'PARKING &middot; <span dir="rtl" lang="ar">موقف السيارات</span>'),
  label(1500, 1500, 'A-101 GROUND FLOOR &middot; <span dir="rtl" lang="ar">الدور الأرضي</span>'),
].join('');

/** Red cloud and note at the given fractions of the displayed page. */
export function markupBody({ width, height }: Size, across: number, down: number): string {
  const x = width * across;
  const y = height * down;
  return (
    `<div style="left:${String(x)}pt;top:${String(y)}pt;width:${String(width * 0.2)}pt;` +
    `height:${String(height * 0.12)}pt;border:${String(width / 400)}pt solid #d11;` +
    'border-radius:50%"></div>' +
    `<div style="left:${String(x)}pt;top:${String(y)}pt;color:#d11;white-space:nowrap;` +
    `font-size:${String(width / 60)}pt">ANCHOR <span dir="rtl" lang="ar">يرجى التأكيد</span></div>`
  );
}
