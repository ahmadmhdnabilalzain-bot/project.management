/** The words of the email. Fixed, in both languages: the sender adds one line and nothing else. */
export interface SendContent {
  readonly projectName: string;
  readonly reference: string;
  readonly title: string;
  readonly revisionNo: number;
  readonly senderName: string;
  readonly companyName: string;
  readonly filenames: readonly string[];
  readonly note: string | null;
}

export function sendMessage(content: SendContent): { subject: string; text: string } {
  const { projectName, reference, title, revisionNo, senderName, companyName } = content;
  const files = content.filenames.map((name) => `- ${name}`);
  const note = content.note === null ? [] : [content.note, ''];
  // A line break in a name must not make a header or a line of its own.
  const line = (text: string) => text.replaceAll(/[\r\n]+/g, ' ');
  return {
    subject: line(`${reference}, revision ${String(revisionNo)}: the answer to the submittal`),
    text: [
      `${line(senderName)} of ${line(companyName)} sends you the answer to a submittal.`,
      '',
      line(`Project: ${projectName}`),
      line(`Submittal: ${reference}, revision ${String(revisionNo)}, ${title}`),
      '',
      ...note,
      'Attached:',
      ...files.map(line),
      '',
      'Please do not reply to this message: write to the sender directly.',
      '',
      '---',
      '',
      `يرسل إليكم ${line(senderName)} من ${line(companyName)} رد الاستشاري على تقديم.`,
      line(`المشروع: ${projectName}`),
      line(`التقديم: ${reference}، الإصدار ${String(revisionNo)}`),
      'المستندات مرفقة. يرجى عدم الرد على هذه الرسالة، والتواصل مع المرسل مباشرة.',
    ].join('\n'),
  };
}
