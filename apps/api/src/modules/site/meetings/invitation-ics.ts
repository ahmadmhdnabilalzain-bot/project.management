/**
 * The iCalendar file of one meeting (RFC 5545). It carries the title, the time and the place and
 * nothing else about the record: a calendar file is forwarded and synced outside the platform, so
 * no agenda, attendee, company or number goes into it (design 03 section 5.2).
 */
export interface Invitation {
  readonly meetingId: string;
  /** Grows with every change, so a calendar takes the newer file over the older one. */
  readonly version: number;
  readonly title: string;
  readonly place: string | null;
  readonly startsAt: Date;
  readonly durationMin: number;
  readonly cancelled: boolean;
  readonly changedAt: Date;
}

const MAX_LINE_OCTETS = 75;

const stamp = (date: Date): string => `${date.toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`;

/** Text values escape backslash, `;`, `,` and line breaks; other control characters are dropped. */
const escapeText = (value: string): string =>
  value
    .replace(/\\/g, '\\\\')
    .replace(/([;,])/g, '\\$1')
    .replace(/\r\n|\r|\n/g, '\\n')
    // eslint-disable-next-line no-control-regex -- the point is to remove them
    .replace(/[\u0000-\u001f\u007f]/g, ' ');

/** Lines are folded at 75 octets, never inside a character (Arabic titles are multi-byte). */
function fold(line: string): string {
  const parts: string[] = [];
  let part = '';
  let octets = 0;
  for (const character of line) {
    const size = Buffer.byteLength(character, 'utf8');
    // A continuation line starts with a space, which counts.
    if (octets + size > MAX_LINE_OCTETS) {
      parts.push(part);
      part = ' ';
      octets = 1;
    }
    part += character;
    octets += size;
  }
  parts.push(part);
  return parts.join('\r\n');
}

export function invitationIcs(invitation: Invitation): string {
  const { startsAt, durationMin, place } = invitation;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//MubinFlow//Meetings//EN',
    'BEGIN:VEVENT',
    `UID:${invitation.meetingId}@meetings.mubinflow`,
    `SEQUENCE:${invitation.version - 1}`,
    `DTSTAMP:${stamp(invitation.changedAt)}`,
    `DTSTART:${stamp(startsAt)}`,
    `DTEND:${stamp(new Date(startsAt.getTime() + durationMin * 60_000))}`,
    `SUMMARY:${escapeText(invitation.title)}`,
    ...(place === null ? [] : [`LOCATION:${escapeText(place)}`]),
    `STATUS:${invitation.cancelled ? 'CANCELLED' : 'CONFIRMED'}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return `${lines.map(fold).join('\r\n')}\r\n`;
}
