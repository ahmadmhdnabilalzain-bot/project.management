import { describe, expect, it } from 'vitest';
import { createMeetingSeriesRequestSchema } from './meetings.js';

const series = (onlineLink: string | null) => ({
  code: 'PRG',
  type: 'weekly_progress',
  titleEn: 'Weekly progress meeting',
  firstDate: '2030-01-01',
  time: '10:00',
  durationMin: 60,
  onlineLink,
  invitees: [{ organisationId: '00000000-0000-4000-8000-000000000001' }],
});
const accepts = (onlineLink: string | null) =>
  createMeetingSeriesRequestSchema.safeParse(series(onlineLink)).success;

describe('the online link of a meeting', () => {
  it('takes_an_https_address_or_none', () => {
    expect(accepts('https://meet.example.com/room/7?k=1')).toBe(true);
    expect(accepts(null)).toBe(true);
  });

  it.each([
    'http://meet.example.com/room',
    'javascript:alert(1)',
    'data:text/html,x',
    'https://user@meet.example.com/room',
    'https://user:pw@meet.example.com/room',
    'https:meet.example.com',
    'meet.example.com',
    'https://',
  ])('refuses_%s', (link) => {
    expect(accepts(link)).toBe(false);
  });
});
