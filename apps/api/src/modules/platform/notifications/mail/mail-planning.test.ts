import { describe, expect, it, vi } from 'vitest';
import type { NotificationClass } from '../domain/notification-class.js';
import { mutedInMail } from './mail-delivery.repository.js';
import { wantedInMail } from './mail-planning.js';

vi.mock('./mail-delivery.repository.js', () => ({
  insertDelivery: vi.fn(),
  mutedInMail: vi.fn(),
}));

const wish = (userId: string, notificationClass: NotificationClass) => ({
  recipient: { userId },
  type: { class: notificationClass },
});

const name = ({ recipient, type }: ReturnType<typeof wish>) => `${recipient.userId}:${type.class}`;

describe('who gets mail', () => {
  it('asks the mutes once for each class that can be turned off, and keeps the order', async () => {
    vi.mocked(mutedInMail).mockImplementation((_tx, _userIds, notificationClass) =>
      Promise.resolve(new Set(notificationClass === 'deadline' ? ['b'] : [])),
    );
    const wishes = [
      wish('a', 'deadline'),
      wish('b', 'deadline'),
      wish('b', 'outcome'),
      wish('a', 'deadline'),
      wish('b', 'safety_critical'),
      wish('a', 'activity'),
    ];

    const wanted = await wantedInMail({} as never, wishes);

    expect(wanted.map(name)).toEqual([
      'a:deadline',
      'b:outcome',
      'a:deadline',
      'b:safety_critical',
    ]);
    expect(vi.mocked(mutedInMail).mock.calls.map(([, userIds, asked]) => [asked, userIds])).toEqual(
      [
        ['deadline', ['a', 'b']],
        ['outcome', ['b']],
      ],
    );
  });
});
