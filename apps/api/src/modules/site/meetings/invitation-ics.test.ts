import { describe, expect, it } from 'vitest';
import { type Invitation, invitationIcs } from './invitation-ics.js';

const meeting: Invitation = {
  meetingId: '11111111-1111-4111-8111-111111111111',
  version: 3,
  title: 'Weekly progress; site, safety',
  place: 'Site office\nRoom 2',
  startsAt: new Date('2026-07-07T06:00:00Z'),
  durationMin: 90,
  cancelled: false,
  changedAt: new Date('2026-07-01T08:30:00.123Z'),
};

describe('invitationIcs', () => {
  it('writes the title, time and place with a stable UID and a growing SEQUENCE', () => {
    expect(invitationIcs(meeting).split('\r\n')).toEqual([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//MubinFlow//Meetings//EN',
      'BEGIN:VEVENT',
      'UID:11111111-1111-4111-8111-111111111111@meetings.mubinflow',
      'SEQUENCE:2',
      'DTSTAMP:20260701T083000Z',
      'DTSTART:20260707T060000Z',
      'DTEND:20260707T073000Z',
      'SUMMARY:Weekly progress\\; site\\, safety',
      'LOCATION:Site office\\nRoom 2',
      'STATUS:CONFIRMED',
      'END:VEVENT',
      'END:VCALENDAR',
      '',
    ]);
  });

  it('leaves out an unset place and marks a cancelled meeting', () => {
    const file = invitationIcs({ ...meeting, place: null, cancelled: true });
    expect(file).not.toContain('LOCATION');
    expect(file).toContain('STATUS:CANCELLED');
  });

  it('cannot be given a new line or a new property by the text', () => {
    const file = invitationIcs({ ...meeting, title: 'a\r\nATTENDEE:mailto:x\rEND:VEVENT' });
    expect(file.split('\r\n').filter((line) => line.startsWith('END:VEVENT'))).toHaveLength(1);
    expect(file.split('\r\n').some((line) => line.startsWith('ATTENDEE'))).toBe(false);
  });

  it('folds long Arabic text within 75 octets without cutting a character', () => {
    const title = 'اجتماع التقدم الأسبوعي للمشروع '.repeat(6).trim();
    const lines = invitationIcs({ ...meeting, title }).split('\r\n');
    expect(Math.max(...lines.map((line) => Buffer.byteLength(line, 'utf8')))).toBeLessThanOrEqual(
      75,
    );
    expect(lines.join('\n').replaceAll('\n ', '')).toContain(`SUMMARY:${title}`);
  });
});
