import { describe, expect, it } from 'vitest';
import { dayFrom, uaeToday } from '../seed';
import type { Chat, ChatData } from './data';
import { conversationsFor, presentIn } from './model';

const parties: ChatData['parties'] = {
  companies: [
    { id: 'dev', name: 'Developer', party_type: 'developer' },
    { id: 'gc', name: 'Contractor', party_type: 'main_contractor' },
  ],
  personas: [
    { id: 'u-dev', name: 'A', company: 'dev' },
    { id: 'u-gc', name: 'B', company: 'gc' },
  ],
};

/** A channel whose messages are written against the day it is read. */
function chatAt(now: Date, ...messages: readonly [string, number, string][]): Chat {
  const today = uaeToday(now);
  return {
    threads: [],
    channels: [
      {
        id: 'chn',
        name: 'Channel',
        name_ar: 'قناة',
        members: ['u-dev', 'u-gc'],
        messages: messages.map(([author, sent_day, at], index) => ({
          id: `msg-${String(index)}`,
          author,
          sent_day,
          sent_date: dayFrom(today, sent_day),
          at,
          body: at,
          body_ar: at,
        })),
      },
    ],
  };
}

const shown = (chat: Chat, now: Date) =>
  conversationsFor(chat, parties, 'gc', now)[0]?.messages ?? [];

describe('what has been sent by now', () => {
  it.each([
    ['07:00', ['16:00']],
    ['23:00', ['16:00', '08:15', '09:50']],
  ])('at_%s_shows_no_message_of_later_today', (time, expected) => {
    // A Thursday.
    const now = new Date(`2026-12-24T${time}:00+04:00`);
    const chat = chatAt(now, ['u-dev', -1, '16:00'], ['u-gc', 0, '08:15'], ['u-gc', 0, '09:50']);

    expect(shown(chat, now).map((m) => m.at)).toEqual(expected);
  });

  it('reads_the_present_in_uae_time', () => {
    expect(presentIn(new Date('2026-12-23T21:30:00Z'))).toBe('2026-12-24 01:30');
  });

  it.each([0, 1, 2, 3, 4, 5, 6])(
    'keeps_days_off_free_and_the_order_when_opened_%i_days_on',
    (later) => {
      const now = new Date(Date.parse('2026-12-20T23:00:00+04:00') + later * 86_400_000);
      const chat = chatAt(
        now,
        ['u-gc', -6, '09:00'],
        ['u-dev', -5, '08:00'],
        ['u-gc', -4, '17:00'],
        ['u-dev', -3, '07:00'],
        ['u-gc', -2, '12:00'],
        ['u-dev', -1, '11:00'],
        ['u-gc', 0, '10:00'],
      );
      const messages = shown(chat, now);
      const sent = messages.map((m) => `${m.sent_date} ${m.at}`);

      expect(messages).toHaveLength(7);
      expect(sent).toEqual(sent.toSorted());
      for (const message of messages) {
        const weekday = new Date(`${message.sent_date}T00:00:00Z`).getUTCDay();
        expect(weekday).not.toBe(0);
        if (message.author === 'u-dev') expect(weekday).not.toBe(6);
        expect(message.sent_date).toBe(dayFrom(uaeToday(now), message.sent_day));
      }
    },
  );
});
