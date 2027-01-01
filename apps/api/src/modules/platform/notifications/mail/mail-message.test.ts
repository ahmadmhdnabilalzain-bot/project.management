import { describe, expect, it } from 'vitest';
import { linkOf, type MailFacts, notificationMail } from './mail-message.js';

const facts: MailFacts = {
  typeLabel: 'Material submittal',
  reference: 'ABC-MAT-0042',
  projectName: 'Marina Tower',
  status: 'In review',
  dueDate: '2026-12-31',
  deepLink: '/projects/p1/submittals/s1',
};
const link = 'https://app.example.com/projects/p1/submittals/s1';

describe('notification mail', () => {
  it('says_what_waits_with_the_reference_and_the_link', () => {
    const mail = notificationMail({ locale: 'en', class: 'assignment', facts, link });
    expect(mail.subject).toBe('Something waits for you: Material submittal ABC-MAT-0042');
    expect(mail.text).toContain('Project: Marina Tower');
    expect(mail.text).toContain('Due: 31 December 2026');
    expect(mail.text).toContain(link);
  });

  it('words_an_answer_differently_from_work_that_waits', () => {
    const { subject } = notificationMail({ locale: 'en', class: 'outcome', facts, link });
    expect(subject).toMatch(/^There is news on your work/);
  });

  it('writes_arabic_with_reference_and_link_isolated_and_western_digits', () => {
    const mail = notificationMail({ locale: 'ar', class: 'deadline', facts, link });
    expect(mail.subject).toContain('\u2068ABC-MAT-0042\u2069');
    expect(mail.text).toContain(`\u2068${link}\u2069`);
    expect(mail.text).toContain('2026');
    expect(mail.text).toContain('هناك ما ينتظرك');
  });

  it('leaves_the_title_out_whatever_the_record_is_called', () => {
    const withTitle = { ...facts, title: 'SECRET-TITLE', note: 'SECRET-NOTE' };
    const { subject, text } = notificationMail({
      locale: 'en',
      class: 'assignment',
      facts: withTitle,
      link,
    });
    expect(subject + text).not.toContain('SECRET');
  });

  it('lets_no_value_of_a_record_start_a_line_of_its_own', () => {
    const { subject, text } = notificationMail({
      locale: 'en',
      class: 'assignment',
      facts: { ...facts, reference: 'R-1\r\nBcc: someone@example.com', projectName: 'A\u2028B' },
      link,
    });
    expect(subject).not.toMatch(/[\r\n]/);
    expect(text).toContain('R-1 Bcc: someone@example.com');
    expect(text).toContain('Project: A B');
  });

  it('links_only_to_a_path_of_its_own_application', () => {
    const app = 'https://app.example.com';
    expect(linkOf(app, '/projects/p1')).toBe('https://app.example.com/projects/p1');
    expect(linkOf(app, '//evil.example.com/x')).toBeNull();
    expect(linkOf(app, 'https://evil.example.com/x')).toBeNull();
    expect(linkOf(app, '/\\evil.example.com/x')).toBeNull();
    expect(linkOf(app, 'projects/p1')).toBeNull();
  });
});
