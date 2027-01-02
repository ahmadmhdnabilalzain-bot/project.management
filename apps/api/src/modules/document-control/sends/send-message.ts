/** The words of the email. Fixed, in both languages: the sender adds one line and nothing else. */
export interface SendContent {
  readonly projectName: string;
  readonly reference: string;
  /** Null for a send recorded before sends had transmittals. */
  readonly transmittalRef: string | null;
  readonly titleEn: string | null;
  readonly titleAr: string | null;
  readonly revisionNo: number;
  readonly senderName: string;
  readonly companyName: string;
  readonly filenames: readonly string[];
  readonly note: string | null;
}

/** Keeps a line right to left where it starts with a name or a number in Latin letters. */
const RTL = '\u200F';

export function sendMessage(content: SendContent): { subject: string; text: string } {
  const { projectName, reference, revisionNo } = content;
  // A line break in a name must not make a header or a line of its own.
  const line = (text: string) => text.replaceAll(/[\r\n]+/g, ' ');
  const sender = line(content.senderName);
  const company = line(content.companyName);
  const titleEn = content.titleEn ?? content.titleAr ?? '';
  const titleAr = content.titleAr ?? content.titleEn ?? '';
  const number = String(revisionNo);
  const files = content.filenames.map((name) => line(`- ${name}`));
  const note = content.note === null ? [] : [content.note, ''];
  const arabic = [
    `يرسل إليكم ${sender} من ${company} رد الاستشاري على تقديم.`,
    line(`المشروع: ${projectName}`),
    line(`التقديم: ${reference}، الإصدار ${number}، ${titleAr}`),
    'المستندات مرفقة. الردود على هذه الرسالة لا تُقرأ.',
    `للاستفسار تواصلوا مع ${sender} في ${company}.`,
  ];
  return {
    subject: line(
      `${content.transmittalRef === null ? '' : `${content.transmittalRef} | `}${reference}, ` +
        `revision ${number}: the answer to the submittal | رد الاستشاري على التقديم`,
    ),
    text: [
      `${sender} of ${company} sends you the answer to a submittal.`,
      '',
      line(`Project: ${projectName}`),
      line(`Submittal: ${reference}, revision ${number}, ${titleEn}`),
      '',
      ...note,
      'Attached:',
      ...files,
      '',
      'Replies to this message are not read.',
      `For questions, contact ${sender} at ${company}.`,
      '',
      '---',
      '',
      ...arabic.map((text) => `${RTL}${text}`),
    ].join('\n'),
  };
}
