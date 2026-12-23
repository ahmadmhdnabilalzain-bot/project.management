import { normalise, wordsOf } from './words.js';

/**
 * Words that mean the same in a construction question. Each line is one meaning: English words
 * first, then the Arabic ones. The reference is mostly English, so an Arabic question is read
 * through this list; an Arabic word it does not have finds only Arabic text of the reference.
 */
const MEANINGS: readonly string[] = [
  'setback | ارتداد ارتدادات',
  'villa | فيلا الفيلا فلل',
  'building | مبني المبني مباني',
  'construction build | بناء البناء انشاء تشييد',
  'street road | شارع الشارع طريق',
  'wall fence | سور جدار حائط',
  'boundary plot | قطعه ارض',
  'height high tall | ارتفاع',
  'area size dimension | مساحه',
  'width wide | عرض',
  'depth deep | عمق',
  'room bedroom | غرفه نوم',
  'ceiling clear | سقف',
  'stair staircase stairway | درج سلم ادراج',
  'second | ثان ثاني ثانيه',
  'lift elevator | مصعد',
  'parking | موقف مواقف',
  'office | مكتب مكاتب',
  'permit permission licence license approval noc | تصريح رخصه ترخيص موافقه',
  'install installation erect | تركيب',
  'crane | رافعه رافعات',
  'tower | برج برجيه',
  'scaffold scaffolding | سقاله سقالات',
  'excavation | حفر',
  'soil geotechnical borehole | تربه',
  'liability liable | مسووليه مسؤولية ضمان',
  'collapse | انهيار',
  'engineer | مهندس المهندس',
  'contractor | مقاول المقاول',
  'consultant | استشاري',
  'worker labour labourer | عامل عمال العمال',
  'accommodation housing | سكن',
  'safety | سلامه',
  'officer | ضابط مشرف',
  'fire | حريق',
  'alarm | انذار',
  'water | ماء مياه',
  'electricity electrical | كهرباء',
  'hour time | ساعه ساعات وقت',
  'work working | عمل العمل',
  'midday noon | ظهيره',
  'break | استراحه',
  'summer | صيف',
  'night | ليل ليلي',
  'noise | ضوضاء ضجيج',
  'fine penalty violation | غرامه غرامات مخالفه عقوبه',
  'fee cost price charge | رسوم رسم سعر تكلفه',
  'wage salary pay | اجر راتب',
  'tonne | طن',
  'steel reinforcement rebar | حديد',
  'concrete | خرسانه',
  'camera cctv surveillance | كاميرا كاميرات مراقبه',
  'mosque | مسجد',
  'school | مدرسه',
  'demolition | هدم',
  'insurance | تامين',
  'completion | انجاز اكمال',
];

const MEANING_OF = new Map<string, readonly string[]>();
for (const line of MEANINGS) {
  const words = [...new Set(wordsOf(line))];
  for (const word of words) {
    MEANING_OF.set(word, [...new Set([...(MEANING_OF.get(word) ?? []), ...words])]);
  }
}

/** A word and the words that mean the same. */
export const alternativesOf = (word: string): readonly string[] =>
  MEANING_OF.get(normalise(word)) ?? [word];
