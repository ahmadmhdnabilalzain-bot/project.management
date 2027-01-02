import type { Drawing, DrawingContainer, DrawingDetail, DrawingRevision } from '@pm/contracts';
import type { Browser } from '@playwright/test';

// Synthetic project data for the drawing screens: invented companies, numbers and sheets.
// Typed as the API's answers, so that a field the contract gains fails the type check and
// not every browser test at once.

export const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;

const CONTRACTOR = 'Al Noor Contracting (demo)';
const CONSULTANT = 'Atlas Consultants (demo)';
const MEP = 'Palm Cool MEP (demo)';

type Entry = readonly [
  ref: string,
  titleEn: string,
  titleAr: string,
  discipline: string,
  code: string | null,
  day: string,
  originator: string,
];

const ENTRIES: readonly Entry[] = [
  [
    'MT-AR-L05-202',
    'Level 5 toilet core layout',
    'دورات المياه، الطابق 5',
    'AR',
    'C02',
    '12-12',
    CONTRACTOR,
  ],
  [
    'MT-AR-L05-201',
    'Level 5 floor plan',
    'المسقط الأفقي للطابق 5',
    'AR',
    'C02',
    '12-15',
    CONSULTANT,
  ],
  [
    'MT-ST-L05-110',
    'Level 5 slab reinforcement',
    'تسليح بلاطة الطابق 5',
    'ST',
    'C01',
    '12-10',
    CONTRACTOR,
  ],
  [
    'MT-ME-B01-034',
    'Basement chilled water layout',
    'المياه المبردة، القبو',
    'ME',
    null,
    '12-09',
    MEP,
  ],
  [
    'MT-EL-L12-007',
    'Level 12 small power',
    'المقابس الكهربائية، الطابق 12',
    'EL',
    null,
    '12-08',
    MEP,
  ],
  [
    'MT-AR-L00-012',
    'Ground floor reflected ceiling',
    'السقف المعلق للطابق الأرضي',
    'AR',
    'C03',
    '12-07',
    CONSULTANT,
  ],
  [
    'MT-ST-ROF-301',
    'Roof parapet, waterproofing upstand and drainage outlet details at the plant enclosure',
    'تفاصيل حاجز السطح وارتفاع العزل المائي ومخارج تصريف مياه الأمطار عند حاوية المعدات الميكانيكية',
    'ST',
    'C01',
    '12-02',
    CONTRACTOR,
  ],
  ['MT-PL-L03-021', 'Level 3 drainage', 'الصرف الصحي، الطابق 3', 'PL', 'C01', '11-28', MEP],
  [
    'MT-AR-L01-101',
    'Level 1 partition layout',
    'القواطع الداخلية، الطابق 1',
    'AR',
    'C02',
    '11-26',
    CONTRACTOR,
  ],
  [
    'MT-EL-B01-002',
    'Main switch room layout',
    'غرفة لوحات التوزيع الرئيسية',
    'EL',
    'C01',
    '11-25',
    MEP,
  ],
  ['MT-ST-B02-004', 'Sump pit details', 'تفاصيل حفرة التجميع', 'ST', 'C02', '11-22', CONTRACTOR],
  ['MT-ME-ROF-040', 'Roof plant layout', 'معدات السطح', 'ME', null, '11-19', MEP],
  [
    'MT-FP-L05-009',
    'Level 5 sprinkler layout',
    'مرشات الحريق، الطابق 5',
    'FP',
    'C01',
    '11-16',
    MEP,
  ],
  ['MT-EL-L05-051', 'Level 5 lighting', 'الإنارة، الطابق 5', 'EL', 'C01', '11-12', MEP],
];

const at = (day: string) => `2026-${day}T06:00:00.000Z`;

// The register's one order: most recently updated first.
export const ROWS = [...ENTRIES]
  .sort(([, , , , , a], [, , , , , b]) => b.localeCompare(a))
  .map(([ref, titleEn, titleAr, disciplineCode, code, day, originatorName], index): Drawing => ({
    id: id(`0d0${String(index).padStart(2, '0')}`),
    ref,
    titleEn,
    titleAr,
    disciplineCode,
    drawingType: 'shop_drawing',
    phase: null,
    locationNodeId: null,
    originatorOrgId: id('0000a'),
    originatorName,
    status: 'active',
    sheetNumber: null,
    currentRevision: code
      ? { id: id('0c202'), code, statusCode: 'IFC', publishedAt: at(day) }
      : null,
    contractRevisionPending: false,
    rowVersion: 1,
    updatedAt: at(day),
    actions: [],
  }));

/** The drawing the screens open: the toilet core, whose sheet is drawn below. */
const found = ROWS.find((row) => row.ref === 'MT-AR-L05-202');
if (!found) throw new Error('The shown drawing is not in the register.');
export const SHOWN = found;

const revision = (
  seq: number,
  container: DrawingContainer,
  reason: string,
  day: string,
): DrawingRevision => ({
  id: id(`0c20${String(seq)}`),
  drawingId: SHOWN.id,
  seq,
  code: `C0${String(seq)}`,
  container,
  statusCode: 'IFC',
  reasonForIssue: reason,
  sheetNumber: null,
  sheetRevision: null,
  issuedAt: at(day),
  publishedAt: at(day),
  archivedAt: null,
  archiveReason: container === 'archived' ? 'superseded' : null,
  supersededByRevisionId: null,
  rowVersion: 1,
  actions: [],
});

export const DETAIL: DrawingDetail = {
  ...SHOWN,
  publishedRevisionWithheld: false,
  constructionIssue: null,
  currentRevisionMissing: [],
  revisions: [
    revision(2, 'published', 'Issued for construction', '12-12'),
    revision(1, 'archived', 'Issued for construction', '11-30'),
  ],
};

interface Issue {
  /** A review stamp, as the server draws one on a returned drawing. */
  readonly stamp?: { readonly code: string; readonly words: string; readonly date: string };
  readonly code: string;
  readonly date: string;
  /** Stamped across the sheet, as the marked copy of a superseded revision is. */
  readonly watermark?: string;
}

export const ISSUED: Issue = { code: 'C02', date: '12 DEC 2026' };
export const SUPERSEDED_COPY: Issue = {
  code: 'C01',
  date: '30 NOV 2026',
  watermark: 'SUPERSEDED - DO NOT BUILD',
};

/** A two-page sheet drawn in the browser and printed, so that no binary file is checked in. */
export async function sheetPdf(browser: Browser, issue: Issue): Promise<Buffer> {
  const page = await browser.newPage();
  const sheet = (title: string) => {
    // The earlier issue had two larger toilets and no accessible one: it must look different.
    const toilets =
      issue.code === 'C01'
        ? ([
            [60, 80, 265, 210, 'MALE WC'],
            [325, 80, 265, 210, 'FEMALE WC'],
          ] as const)
        : ([
            [60, 80, 170, 210, 'MALE WC'],
            [230, 80, 170, 210, 'FEMALE WC'],
            [400, 80, 190, 210, 'ACCESSIBLE WC'],
          ] as const);
    const rooms = [
      ...toilets,
      [60, 290, 530, 90, 'CORRIDOR'],
      [60, 380, 530, 130, 'LOBBY'],
    ] as const;
    return `<svg viewBox="0 0 841 594" width="841" height="594" font-family="sans-serif" fill="none" stroke="#1a2027">
      <rect x="20" y="20" width="801" height="554" stroke-width="2"/>
      <path d="M630 20v554M630 380h191M630 440h191M630 500h191"/>
      ${rooms
        .map(
          ([x, y, w, h, name]) =>
            `<rect x="${x}" y="${y}" width="${w}" height="${h}" stroke-width="4"/>
             <text x="${x + w / 2}" y="${y + h / 2}" fill="#1a2027" stroke="none" font-size="13" text-anchor="middle">${name}</text>`,
        )
        .join('')}
      <path d="M60 545h530M60 535v20M230 535v20M400 535v20M590 535v20" stroke-width="1"/>
      <g fill="#1a2027" stroke="none">
        <text x="645" y="48" font-size="11">GENERAL NOTES</text>
        <text x="645" y="68" font-size="9">1. All dimensions in mm. Do not scale.</text>
        <text x="645" y="84" font-size="9">2. Levels in metres above site datum.</text>
        <text x="645" y="403" font-size="9">PROJECT</text><text x="645" y="424" font-size="13">Marina Tower (demo)</text>
        <text x="645" y="463" font-size="9">DRAWING TITLE</text><text x="645" y="484" font-size="12">${title}</text>
        <text x="645" y="523" font-size="9">DRAWING NUMBER</text><text x="645" y="550" font-size="16">MT-AR-L05-202</text>
        <text x="775" y="523" font-size="9">REV</text><text x="775" y="550" font-size="16">${issue.code}</text>
        <text x="645" y="361" font-size="9">SCALE 1:50 @ A1</text><text x="735" y="361" font-size="9">${issue.date}</text>
      </g>
      ${
        issue.stamp
          ? `<g transform="translate(405 395)" stroke="#8a5300" fill="#8a5300">
               <rect width="210" height="108" fill="#fff" fill-opacity="0.92" stroke-width="3"/>
               <g stroke="none" text-anchor="middle">
                 <text x="105" y="24" font-size="13">GULF DESIGN</text>
                 <text x="105" y="62" font-size="34">${issue.stamp.code}</text>
                 <text x="105" y="84" font-size="12">${issue.stamp.words}</text>
                 <text x="105" y="100" font-size="9">${issue.stamp.date} · Not an electronic signature</text>
               </g>
             </g>`
          : ''
      }
      ${
        issue.watermark
          ? `<text x="325" y="330" fill="#b3261e" stroke="none" fill-opacity="0.45" font-size="42" font-weight="bold" text-anchor="middle" transform="rotate(-24 325 330)">${issue.watermark}</text>`
          : ''
      }
    </svg>`;
  };
  await page.setContent(
    `<style>@page{size:841px 594px;margin:0}body{margin:0}svg{display:block;break-after:page}</style>${sheet('LEVEL 5 TOILET CORE')}${sheet('SECTIONS')}`,
  );
  const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
  await page.close();
  return pdf;
}

/** For a story with no notes: the drawing page asks for them all the same. */
export const noNotes = (url: URL) => ({
  revisionId: url.pathname.split('/revisions/')[1]?.split('/')[0],
  canvasFileId: null,
  editable: false,
  myDraftLayerId: null,
  data: [],
});
