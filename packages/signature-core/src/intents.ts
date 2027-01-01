import { SignatureCoreError } from './errors.js';

/**
 * Intent texts are data: versioned constants the server renders and the client
 * only displays (design section 4.3). Both languages are sealed into every
 * statement. The wording is a DRAFT pending legal and Arabic-language review.
 *
 * Changing an existing text needs a new `version`, never an edit. The test
 * `intents.test.ts` pins every (code, version) to a hash in
 * `fixtures/intent-texts.lock.json` so an edit fails the build.
 */

export const INTENT_CODES = [
  'approve_record',
  'reject_record',
  'return_record',
  'certify',
  'countersign',
  'acknowledge_receipt',
  'authorise_permit',
  'apply_stamp',
] as const;

export type IntentCode = (typeof INTENT_CODES)[number];

export type StatementKind = 'signature' | 'acknowledgement' | 'stamp_application';

export interface IntentText {
  readonly code: IntentCode;
  readonly version: number;
  /** The statement kind this intent may be sealed under. */
  readonly kind: StatementKind;
  readonly textEn: string;
  readonly textAr: string;
}

export const INTENT_TEXTS: readonly IntentText[] = [
  {
    code: 'approve_record',
    version: 1,
    kind: 'signature',
    textEn:
      'I confirm that I reviewed this record in the version identified above and approve it on behalf of my organisation.',
    textAr: 'أُقِرّ بأنني راجعت هذا السجل بالنسخة المحددة أعلاه وأوافق عليه نيابةً عن جهتي.',
  },
  {
    code: 'reject_record',
    version: 1,
    kind: 'signature',
    textEn:
      'I confirm that I reviewed this record in the version identified above and reject it on behalf of my organisation.',
    textAr: 'أُقِرّ بأنني راجعت هذا السجل بالنسخة المحددة أعلاه وأرفضه نيابةً عن جهتي.',
  },
  {
    // A review that sends the documents back for another try: neither an approval nor a rejection.
    code: 'return_record',
    version: 1,
    kind: 'signature',
    textEn:
      'I confirm that I reviewed this record in the version identified above and return it on behalf of my organisation: the documents are to be revised and submitted again.',
    textAr:
      'أُقِرّ بأنني راجعت هذا السجل بالنسخة المحددة أعلاه وأعيده نيابةً عن جهتي، لتُنقَّح المستندات ويُعاد تقديمها.',
  },
  {
    code: 'certify',
    version: 1,
    kind: 'signature',
    textEn:
      'I certify, on behalf of my organisation, that I reviewed this record in the version identified above and that it is correct to the best of my knowledge.',
    textAr: 'أشهد، نيابةً عن جهتي، بأنني راجعت هذا السجل بالنسخة المحددة أعلاه وأنه صحيح بحسب علمي.',
  },
  {
    code: 'countersign',
    version: 1,
    kind: 'signature',
    textEn:
      'I confirm that I reviewed this record in the version identified above and countersign it on behalf of my organisation.',
    textAr:
      'أُقِرّ بأنني راجعت هذا السجل بالنسخة المحددة أعلاه وأُصادِق عليه بالتوقيع المقابل نيابةً عن جهتي.',
  },
  {
    code: 'acknowledge_receipt',
    version: 1,
    kind: 'acknowledgement',
    textEn: 'I confirm that I received this record in the version identified above.',
    textAr: 'أُقِرّ بأنني استلمت هذا السجل بالنسخة المحددة أعلاه.',
  },
  {
    code: 'authorise_permit',
    version: 1,
    kind: 'signature',
    textEn: 'I authorise this permit in the version identified above on behalf of my organisation.',
    textAr: 'أُجيز هذا التصريح بالنسخة المحددة أعلاه نيابةً عن جهتي.',
  },
  {
    code: 'apply_stamp',
    version: 1,
    kind: 'stamp_application',
    textEn:
      "I confirm that I am authorised to apply my organisation's stamp to the file version identified above, and I apply it.",
    textAr: 'أُقِرّ بأنني مفوَّض بوضع ختم جهتي على نسخة الملف المحددة أعلاه، وأضعه عليها.',
  },
];

/** The text for one exact (code, version). */
export function findIntentText(code: string, version: number): IntentText | undefined {
  return INTENT_TEXTS.find((entry) => entry.code === code && entry.version === version);
}

/** The newest text for a code. Throws when the code has no text, which is a programmer error. */
export function latestIntentText(code: IntentCode): IntentText {
  const versions = INTENT_TEXTS.filter((entry) => entry.code === code);
  const latest = versions.reduce<IntentText | undefined>(
    (best, entry) => (best === undefined || entry.version > best.version ? entry : best),
    undefined,
  );
  if (latest === undefined) {
    throw new SignatureCoreError('INTENT_UNKNOWN', `no intent text is defined for code ${code}`);
  }
  return latest;
}
