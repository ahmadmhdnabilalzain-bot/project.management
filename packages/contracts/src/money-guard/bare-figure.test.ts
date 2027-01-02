import { describe, expect, it } from 'vitest';
import { BARE_FIGURE_RULE, findBareFigure } from './bare-figure.js';
import { HOSTILE_LIMIT_UNITS, costInReferenceUnits } from './cpu-cost.test-support.js';
import { scanForMoney } from './scan.js';

/** A price word with a figure and no currency: the form a wall for prices let through. */
const REFUSED = [
  // The Arabic plurals of the price words.
  'الأسعار 45000',
  'وأسعارها 125000',
  'المبالغ المطلوبة 45000',
  'التكاليف ٤٥٬٠٠٠',
  'تكاليفهم 987654',
  'القيم المتفق عليها 45000',
  // A year after "valid for", "dated" or "revision" is a date; another figure is not.
  'price valid for 45000',
  'Quote dated 45000',
  'Price revision 45000',
  // A level excuses the value it names, no other price word.
  'The level cost 45000',
  'Level value agreed at 450,000',
  'Benchmark value 450,000',
  // The name and its "value" are written as one, and no other price word hides behind them.
  'Level: value 450,000',
  'Coordinate - value 450,000',
  'Quotation price, level value 450,000',
  'Offset value 450,000',
  // A revision or a date excuses only the year written straight after it.
  'Price revision: 2000',
  'Cost rev = 1950',
  'Price dated - 2000',
  // "درجة" is also a grade.
  'سعر الباب 4500 درجة أولى',
  'Contract value 1200 as agreed',
  // Each excuse holds only in the shape it was made for.
  'Block G: value 450,000',
  'Block G value 450,000',
  'Zone K. Value 450000',
  'Price 1:45000',
  'Cost option 1:45,000',
  'السعر حتى 2000',
  'المبلغ لغاية 2050',
  'The price may 2000',
  'The cost until 2050',
  // A month excuses the year after it, never another figure.
  'Your quotation of 12 Jan 45000',
  'السعر في يناير 45000',
  // Only a measure, a ratio from one and an engineering unit are excused.
  'The value 7200 was agreed',
  'Contract value 7200',
  'rate 2:1000',
  'rate: 1000',
  'rate 1 : 45000',
  // Reading digits grouped by spaces only ever adds a refusal.
  'Price 45,000 120 days',
  'Price 45000 120 days',
  // A year is excused after "for" only under a report or a budget.
  'Price agreed for 2000',
  // "RM" in capitals is a currency, not a running metre.
  'The price is 45000 RM',
  'The price is 45000 R.M.',
  'The price is 45000 RM/month',
  // Figures grouped with spaces, and "priced" as a price word.
  'The price of 45 000 was offered',
  'Quoted price 1 250 000',
  'The door is priced at 4500',
  // Only units excuse a figure, each side of a slash included.
  'The fee is 4500 a head',
  'Cost 4500 and/or more',
  'Value 4500 kg/lot',
  // A lone mark keeps a unit or a reference word from excusing the figure.
  'Price 45000 - days to be confirmed',
  'The price is code - 45000',
  // Punctuation written tight before the figure.
  'cost,45000',
  'cost.45000',
  'cost;45000',
  // Unseen characters beside punctuation, and figures that fold into digits.
  'cost,\u316445000',
  'cost 45000/-\u3164only',
  'cost\u200b⁴⁵⁰⁰⁰',
  // Invisible characters used both ways in one text.
  'co\u200bst\u200b45000',
  'co\u200bst\u200bis 45000',
  // Control characters render as nothing too, the guard's own mark included.
  'cost\u000145000',
  'co\u0007st 45000',
  // Punctuation that does not end the sentence, and marks that are no word.
  'price., 45000',
  'cost.~ 45000',
  'price .- 45000',
  'price — — — — 45000',
  // Characters that render as nothing, inside the word and where a space would stand.
  'The co\u200bst is 45000',
  'cost\u200b45000',
  'cost\u200b: 45000',
  'السعر\u200f987654',
  // Marks round the figure, as the currency rules read them.
  'price `45000`',
  'price |45000|',
  'cost ±45000',
  'cost ≈45000',
  'fee ≤ 45000',
  'price 45000/',
  'price 45000/–',
  'price 45000/=',
  'The cost is 45000. Days were lost',
  'Reduce the quotation to 987654000 please',
  'The cost is 45,000',
  'Price it at 12500 instead',
  'The fee: 7500',
  'Agreed value=125000.50',
  'Rate approx. 4500 was offered',
  'Our quotes are 12000/- each time',
  'Price was reduced by -4500',
  'خفضوا السعر إلى 987654',
  'التكلفة ٤٥٬٠٠٠',
  'عرض السعر ٩٨٧٦٥٤',
  'وقيمتها 125000',
  'المبلغ المطلوب 45000',
];

const PASSED = [
  // Ordinary site texts: engineering units, levels, setting out and dated papers.
  'torque value 1200 Nm',
  'Insulation value 1000 volts',
  'The air flow rate is 4500 CMH',
  'قيمة الضغط 1500 بار',
  'Level value 1,025.500 mDMD',
  'price valid for 2026',
  'The quote dated 2026 stands',
  'Price schedule revision 2026',
  'Level value 12500 on the drawing',
  'Easting value 495123.456',
  'Northing value 2,785,431.250',
  'Coordinate values 495123 and onwards',
  'Invert value 9850',
  'Setting-out value 12500',
  'The reading value is 1200 volt',
  'Breaking value 2500 kNm',
  'Current rate 1600 amps',
  'قيمة الجهد 1000 فولت',
  'قيمة العزم 1200 نيوتن',
  'The price of May 2027 stands',
  'Your quote dated 3 May 2026 applies',
  'as per your quotation of 12 Jan 2026',
  'Your quote dated 3 September 2026 applies',
  'The price of March 2027 stands',
  'حسب عرض السعر المؤرخ 12 يناير 2026',
  'السعر حسب تشرين الأول 2026',
  'The quote is valid till 2027',
  'The price holds until 2027',
  'Glazing R value 1,200',
  'Water pH value 7200',
  'Drawing rate 1:1000',
  'Cooling rate 24000 BTU',
  'Battery rate 5000 mAh',
  'Paper rate 1200 gsm',
  'Energy value 4500 kWh',
  'Rate of 2500 rm',
  'Rate of 2500 r.m.',
  'The value in the budget for 2027',
  'Density value 2400 kg/m3',
  'Strength value 4500 N/mm2',
  'Load value 1500 kN/m2',
  'Area rate 1500 sq.m',
  'Amount 1200 sq m',
  'Flow rate 1500 CFM',
  'Resistance value 2500 ohm',
  'Resistance value 2500 Ω',
  'Pressure value 3000 psi',
  'Illuminance value 1000 lx',
  'Rate of 2500 L.M.',
  'Force value 5000 N',
  'Flow rate 2000 gpm',
  'قيمة الحمل 2500 كيلو',
  'Cost report for 2026',
  'The cost of that new door 4500',
  'Cost code 4500',
  'Price schedule item 12.3',
  'Rate of flow 1200 l/s',
  'Amount of concrete 1500 m3',
  'Amount of concrete 1500 m³',
  'The value at level 3',
  'Quotation ref QT-2026-0045',
  'Quotation ref. 4500',
  'Cost impact noted on 12/03/2027',
  'Cost report issued in 2026',
  'منسوب 12500 مم',
  'البند رقم 4500 في جدول الأسعار',
  'قيمة المقاومة 2500 كغ',
  'We discussed the price. 12500 drawings follow',
  'The price of the door is not yet agreed for gridline 4500',
  'Price\n4500 blocks delivered',
  'Level 12500 has no price',
];

describe('a figure after a price word', () => {
  it.each(REFUSED)('refuses %j', (text) => {
    expect(scanForMoney(text)).toMatchObject({
      clean: false,
      match: { ruleId: BARE_FIGURE_RULE },
    });
  });

  it.each(PASSED)('lets %j through', (text) => {
    expect(scanForMoney(text)).toEqual({ clean: true });
  });

  it('points at the price word and the figure in the original text', () => {
    const text = 'Please: the cost is ٤٥٬٠٠٠ today';
    const result = scanForMoney(text);

    if (result.clean) throw new Error('expected a refusal');
    expect(text.slice(result.match.start, result.match.end)).toBe('cost is ٤٥٬٠٠٠');
  });

  it('points at the original text across an invisible character', () => {
    const text = 'Note: co\u200bst 45000';

    const found = findBareFigure(text);

    expect(text.slice(found?.start, found?.end)).toBe('co\u200bst 45000');
  });

  it.each(['.', '!', '…', '/-', '"', '_', '\u200b', 'a\u200b'])(
    'reads a long run of %j before a letter quickly',
    (mark) => {
      const text = `price 1${mark.repeat(9_990)}a`.slice(0, 9_999);

      expect(costInReferenceUnits(() => scanForMoney(text))).toBeLessThan(HOSTILE_LIMIT_UNITS);
    },
  );

  it('reads a word with a long run of invisible characters inside it quickly', () => {
    const text = `a${'\u200b'.repeat(9_000)}a 45000`;

    expect(costInReferenceUnits(() => scanForMoney(text))).toBeLessThan(HOSTILE_LIMIT_UNITS);
  });

  it('refuses a price word with many invisible characters inside it', () => {
    expect(scanForMoney(`co${'\u200b'.repeat(40)}st 45000`).clean).toBe(false);
  });

  it('reads a long text of near misses quickly', () => {
    const text = 'price of the 123 '.repeat(580);
    const before = performance.now();

    expect(scanForMoney(text)).toEqual({ clean: true });
    expect(performance.now() - before).toBeLessThan(1000);
  });
});
