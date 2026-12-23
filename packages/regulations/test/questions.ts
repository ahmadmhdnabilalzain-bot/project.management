/**
 * Fifty questions with their answers, written from reading the reference and committed before the
 * search existed. They are not edited to suit the search: a question it misses stays here and is
 * counted as missed.
 */
export interface Question {
  readonly q: string;
  /** The emirate of the project that asks. `null`: the question is about federal rules. */
  readonly emirate: string | null;
  /** Entry ids that answer it. Empty: the reference does not answer the question. */
  readonly answers: readonly string[];
  /** Words the answering entry holds. */
  readonly fact?: string;
}

const known = (
  q: string,
  emirate: string | null,
  answers: readonly string[],
  fact: string,
): Question => ({ q, emirate, answers, fact });

const unknown = (q: string, emirate: string | null = null): Question => ({
  q,
  emirate,
  answers: [],
});

export const QUESTIONS: readonly Question[] = [
  known('What are the setbacks for a private villa?', 'dubai', ['DXB-DBC-130'], '3 m from road'),
  known('How tall can a boundary wall be?', 'dubai', ['DXB-DBC-018'], '≤3 m high'),
  known(
    'How many boreholes do I need for the soil investigation?',
    'dubai',
    ['DXB-DBC-096'],
    'one per 750 m²',
  ),
  known(
    'What hours is construction allowed in a Dubai Development Authority area?',
    'dubai',
    ['DXB-DDA-008'],
    '07:00–20:00',
  ),
  known('How far apart should scaffold ties be?', 'dubai', ['DXB-SAF-009'], '≤8 m vertical'),
  known(
    'How many safety officers are needed on a site with 700 workers?',
    'dubai',
    ['DXB-SAF-002'],
    '500–1,000',
  ),
  known('What is the minimum ceiling height in a bedroom?', 'dubai', ['DXB-DBC-022'], '2.7 m'),
  known('What is the maximum height of a private villa?', 'abu_dhabi', ['AUH-VIL-001'], '18.0 m'),
  known(
    'Do I need a permit to install a tower crane?',
    'abu_dhabi',
    ['AUH-HSE-001'],
    'every crane',
  ),
  known(
    'What is the minimum villa setback from the street now?',
    'abu_dhabi',
    ['AUH-VIL-002'],
    '1.5 m',
  ),
  known(
    'How big must the dining hall in labour accommodation be?',
    'abu_dhabi',
    ['AUH-DIM-005'],
    '1.4 m² each',
  ),
  known(
    'How long are the engineer and contractor liable if a building collapses?',
    null,
    ['FED-CIV-007'],
    '10 years from delivery',
  ),
  known(
    'When must a company appoint a safety officer under federal labour rules?',
    null,
    ['FED-OSH-004'],
    '100 or more workers',
  ),
  known(
    "How many workers can one water cooler serve in workers' accommodation?",
    null,
    ['FED-OSH-010'],
    'per 30 workers',
  ),
  known(
    'What is the fine for breaking the federal climate law?',
    null,
    ['FED-ENV-014'],
    '50,000–2,000,000',
  ),
  known('What is the overtime pay for night work?', null, ['FED-OSH-001'], '+50%'),
  known(
    'What is the penalty for guarding with an unapproved security company?',
    null,
    ['FED-SEC-001'],
    '500,000',
  ),
  known('Can a contract exclude the decennial liability?', null, ['FED-CIV-009'], 'Art. 823'),
  known('What are the minimum master bedroom dimensions?', 'sharjah', ['SHJ-BLD-008'], '3.50'),
  known('When is a second staircase required?', 'sharjah', ['SHJ-BLD-011'], '500 m²'),
  known(
    'Is a lift required in a three storey residential building?',
    'sharjah',
    ['SHJ-BLD-012'],
    'above G+1',
  ),
  known(
    'What is the setback of a villa from the street?',
    'ras_al_khaimah',
    ['RAK-ARC-002'],
    '1.50',
  ),
  known('How high can a pergola be?', 'ras_al_khaimah', ['RAK-ARC-021'], '3.0'),
  known(
    'How far may the first floor of a villa project into the front setback?',
    'ajman',
    ['AJM-WEB-003'],
    '1.0 m',
  ),
  known('How many parking spaces do offices need?', 'ajman', ['AJM-WEB-012'], '70 m²'),
  known(
    'When does an old building need a safety certificate?',
    'dubai',
    ['DXB-LAW-001'],
    '20 years',
  ),
  known(
    'What fine applies to district cooling without a permit?',
    'dubai',
    ['DXB-WEB-001'],
    '65,000',
  ),
  known(
    'How long must CCTV recordings be kept?',
    'dubai',
    ['DXB-WEB-003', 'DXB-SIRA-003'],
    '31 days',
  ),
  known(
    'Is there a midday work break in summer?',
    null,
    ['FED-OSH-004', 'FED-OSH-005'],
    'idday break',
  ),
  known('ما هو ارتداد الفيلا عن الشارع؟', 'dubai', ['DXB-DBC-130'], '3 m from road'),
  known(
    'ما مدة مسؤولية المهندس والمقاول عن انهيار المبنى؟',
    null,
    ['FED-CIV-007'],
    '10 years from delivery',
  ),
  known('هل يلزم تصريح لتركيب الرافعة البرجية؟', 'abu_dhabi', ['AUH-HSE-001'], 'every crane'),
  known('متى يلزم درج ثان في المبنى؟', 'sharjah', ['SHJ-BLD-011'], 'Second stair'),
  known('ما هي ساعات العمل المسموحة للبناء؟', 'dubai', ['DXB-DDA-008', 'DXB-S2-100'], '07:00'),

  unknown('What setbacks does a villa need?', 'fujairah'),
  unknown('What is the current price of reinforcing steel per tonne?', 'dubai'),
  unknown('What are the setback rules for a villa in Riyadh?', 'dubai'),
  unknown('What is the minimum thickness of a flat slab?', 'abu_dhabi'),
  unknown('How many days of annual leave does a site engineer get?'),
  unknown('What is the minimum wage of a mason?'),
  unknown('What is the corporate tax rate for contractors?'),
  unknown('What is the lap splice length for 16 mm bars?', 'dubai'),
  unknown("How much retention may the client keep from the contractor's payment?"),
  unknown('What does a work visa for a foreign labourer cost?', 'dubai'),
  unknown('Which paint colour must the inside of a bedroom be?', 'sharjah'),
  unknown('What is the spacing of expansion joints in a long building?', 'dubai'),
  unknown('How thick must the tile adhesive be?', 'ajman'),
  unknown('What is the daily rate to hire a tower crane?', 'dubai'),
  unknown('ما هو الحد الأدنى لأجر العامل؟'),
  unknown('ما هو سعر طن الحديد؟', 'dubai'),
];
