import { randomBytes } from 'node:crypto';

/**
 * A new event id: the event's time in milliseconds in its first 48 bits, random after them (the
 * UUIDv7 layout), so that ids sort as the events do. The same as `attendance_event_id()` in the
 * database; `attendance_event_id_is_device_time` refuses anything else.
 */
export function attendanceEventId(time: Date): string {
  const bytes = randomBytes(16);
  bytes.writeUIntBE(time.getTime(), 0, 6);
  bytes[6] = 0x70 | (bytes.readUInt8(6) & 0x0f);
  bytes[8] = 0x80 | (bytes.readUInt8(8) & 0x3f);
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
