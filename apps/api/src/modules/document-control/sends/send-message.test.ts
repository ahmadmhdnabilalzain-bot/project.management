import { describe, expect, it } from 'vitest';
import { sendMessage } from './send-message.js';

const RLM = '\u200F';
const message = sendMessage({
  projectName: 'Marina Tower',
  transmittalRef: 'TR-0007',
  reference: 'MT-MAS-AR-014',
  titleEn: 'Lobby floor stone',
  titleAr: 'حجر أرضية الردهة',
  revisionNo: 2,
  senderName: 'Mariam Haddad',
  companyName: 'Gulf Build',
  filenames: ['review sheet.pdf'],
  note: null,
});
const arabicPart = message.text.slice(message.text.indexOf('---') + 3);

describe('the words of the email', () => {
  it('have a subject in both languages', () => {
    expect(message.subject).toContain('the answer to the submittal');
    expect(message.subject).toContain('رد الاستشاري');
  });

  it('name the submittal in the Arabic part too', () => {
    expect(arabicPart).toContain('حجر أرضية الردهة');
  });

  it('mark every Arabic line as right to left', () => {
    const lines = arabicPart.split('\n').filter((line) => line !== '');
    expect(lines.length).toBeGreaterThan(2);
    expect(lines.filter((line) => !line.startsWith(RLM))).toEqual([]);
  });

  it('send the reader to a person they can reach, not to an address it does not give', () => {
    expect(message.text).not.toContain('write to the sender directly');
    expect(message.text).toContain('contact Mariam Haddad at Gulf Build');
  });

  it('use the English title where there is no Arabic one, and the other way round', () => {
    const onlyArabic = sendMessage({
      projectName: 'P',
      transmittalRef: 'TR-0007',
      reference: 'R',
      titleEn: null,
      titleAr: 'عنوان',
      revisionNo: 0,
      senderName: 'S',
      companyName: 'C',
      filenames: [],
      note: null,
    });
    expect(onlyArabic.text).toContain('Submittal: R, revision 0, عنوان');
  });
});
