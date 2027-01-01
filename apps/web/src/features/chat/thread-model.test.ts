import type { ChatMessage } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { mayStillChange, mergeMessages, syncedTo, threadRows } from './thread-model';

const message = (seq: number, changes: Partial<ChatMessage> = {}): ChatMessage => ({
  id: `m${String(seq)}`,
  conversationId: 'c',
  seq,
  changeNo: seq,
  senderUserId: 'them',
  senderName: 'Them',
  clientMsgId: `k${String(seq)}`,
  body: `text ${String(seq)}`,
  createdAt: `2027-01-05T08:${String(seq).padStart(2, '0')}:00.000Z`,
  clientCreatedAt: null,
  editedAt: null,
  deletedAt: null,
  rowVersion: 1,
  ...changes,
});

const layout = { hidden: [], readTo: null, ownUserId: 'me', hasOlder: false };
const kinds = (rows: ReturnType<typeof threadRows>) =>
  rows.map((row) =>
    row.kind === 'message' ? `${row.message.id}${row.startsTurn ? '*' : ''}` : row.kind,
  );

describe('merging messages', () => {
  it('keeps the newest state of each, in the order written', () => {
    const edited = message(1, { changeNo: 3, body: 'better' });

    const merged = mergeMessages([message(1), message(2)], [edited]);

    expect(merged.map((one) => one.body)).toEqual(['better', 'text 2']);
    expect(syncedTo(merged)).toBe(3);
  });

  it('does not put an older state over a newer one', () => {
    const merged = mergeMessages([message(1, { changeNo: 5, body: 'new' })], [message(1)]);

    expect(merged.map((one) => one.body)).toEqual(['new']);
  });
});

describe('the rows of a thread', () => {
  it('groups a turn under one name and breaks it by writer and time', () => {
    const rows = threadRows(
      [message(1), message(2), message(3, { senderUserId: 'me' }), message(30)],
      layout,
    );

    expect(kinds(rows)).toEqual(['day', 'm1*', 'm2', 'm3*', 'm30*']);
  });

  it('marks where the unread messages of others begin, once', () => {
    const rows = threadRows(
      [message(1), message(2, { senderUserId: 'me' }), message(3), message(4)],
      { ...layout, readTo: 1 },
    );

    expect(kinds(rows)).toEqual(['day', 'm1*', 'm2*', 'new', 'm3*', 'm4']);
  });

  it('says where messages are kept from the reader, and at the end when none follow', () => {
    const late = { beforeSeq: 5, from: null, to: '2027-01-05T08:00:00.000Z' };

    expect(kinds(threadRows([message(5)], { ...layout, hidden: [late] }))).toEqual([
      'hidden',
      'day',
      'm5*',
    ]);
    expect(kinds(threadRows([], { ...layout, hidden: [late] }))).toEqual(['hidden']);
  });

  it('waits for the older messages before saying what lies before them', () => {
    const gap = { beforeSeq: 3, from: '2027-01-04T08:00:00.000Z', to: '2027-01-05T08:00:00.000Z' };

    expect(kinds(threadRows([message(5)], { ...layout, hidden: [gap], hasOlder: true }))).toEqual([
      'day',
      'm5*',
    ]);
  });
});

describe('changing a message', () => {
  it('is offered within the window and not for a removed one', () => {
    const sent = Date.parse(message(1).createdAt);

    expect(mayStillChange(message(1), sent + 60_000)).toBe(true);
    expect(mayStillChange(message(1), sent + 16 * 60_000)).toBe(false);
    expect(mayStillChange(message(1, { body: null }), sent)).toBe(false);
  });
});
