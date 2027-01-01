/**
 * The scripted workday of the demo (design 06 section 13, `11-provisional-attendance.yaml`). Pure:
 * what a loop sends depends on the loop's number alone, so a restarted simulator sends the same
 * events again and the ingest route answers `duplicate`. A test compares this with the seed file.
 */

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const LOOP_MINUTES = 20;
export const LOOP_MS = LOOP_MINUTES * MINUTE;

const TURNSTILE_EVENTS_PER_LOOP = 88;
const KIOSK_EVENTS_PER_LOOP = 14;
const KIOSK_SKEW_MINUTES = 12;

/** The minute of the loop at which things happen. `send` is when the device uploads. */
const AT = {
  morning: { punch: 0, send: 1 },
  velocity: { punch: 0.5, send: 2 },
  breakOut: { punch: 4 },
  breakIn: { punch: 10 },
  replay: { send: 13 },
  evening: { punch: 17, send: 18 },
  velocityOut: { punch: 17.5 },
} as const;

export interface SimulatedDevice {
  readonly key: 'turnstile' | 'kiosk';
  /** The enrolment's idempotency key: fixed, so that a second start enrols nothing new. */
  readonly clientId: string;
  readonly name: string;
  readonly kind: 'turnstile' | 'kiosk';
  /**
   * `managed_web` cannot sign yet, and a `managed` device's scans also wait for a fresh worker
   * list, which would hide the scripted clock review. So both gates sign as vendor devices.
   */
  readonly credentialClass: 'vendor_hmac';
  /** What the device reports. The server grades a kiosk's `qr` as `unattended_qr` by its mode. */
  readonly verificationMethod: 'device_verified' | 'qr';
  /** The grade the seed file names. */
  readonly grade: 'device_verified' | 'unattended_qr';
  /** Events this device creates in one loop: its counter moves by this much per loop. */
  readonly eventsPerLoop: number;
}

export const SIMULATED_DEVICES: Readonly<Record<SimulatedDevice['key'], SimulatedDevice>> = {
  turnstile: {
    key: 'turnstile',
    clientId: '0a5d0000-0000-4000-8000-000000000001',
    name: 'Main gate turnstile',
    kind: 'turnstile',
    credentialClass: 'vendor_hmac',
    verificationMethod: 'device_verified',
    grade: 'device_verified',
    eventsPerLoop: TURNSTILE_EVENTS_PER_LOOP,
  },
  kiosk: {
    key: 'kiosk',
    clientId: '0a5d0000-0000-4000-8000-000000000002',
    name: 'Service gate kiosk',
    kind: 'kiosk',
    credentialClass: 'vendor_hmac',
    verificationMethod: 'qr',
    grade: 'unattended_qr',
    eventsPerLoop: KIOSK_EVENTS_PER_LOOP,
  },
};

/** How far the kiosk's clock runs ahead: its events wait for review as `CLOCK_SKEW`. */
export const KIOSK_SKEW_MS = KIOSK_SKEW_MINUTES * MINUTE;

/** Positions in `DEMO_WORKERS` of the seed's `wrk-NNN` numbers, both ends included. */
const workers = (first: number, last: number): number[] =>
  Array.from({ length: last - first + 1 }, (_, i) => first + i - 1);
const SEED = { kioskFirst: 31, kioskLast: 36, velocity: 5 };
/** Twenty-four who come through the turnstile, so that ten employers are on site. */
const TURNSTILE_SPANS = [
  [1, 17],
  [20, 20],
  [24, 25],
  [27, 28],
  [39, 40],
] as const;
const BREAK_COUNT = 20;
const TURNSTILE_WORKERS = TURNSTILE_SPANS.flatMap(([first, last]) => workers(first, last));
const KIOSK_WORKERS = workers(SEED.kioskFirst, SEED.kioskLast);
/** Punches at the turnstile and, seconds later, at the kiosk. */
const VELOCITY_WORKER = SEED.velocity - 1;
/** Out for a break and back while the turnstile is quiet. */
const BREAK_WORKERS = TURNSTILE_WORKERS.slice(0, BREAK_COUNT);
const REPEATED_IN_REPLAY = 3;

export interface ScriptedEvent {
  readonly deviceSeq: number;
  /** Position in `DEMO_WORKERS`. */
  readonly worker: number;
  readonly direction: 'in' | 'out';
  readonly deviceTime: Date;
}

export interface ScriptedBatch {
  readonly step: 'morning' | 'velocity' | 'replay' | 'evening';
  readonly device: SimulatedDevice['key'];
  /** When the device uploads it. */
  readonly sendAt: Date;
  /** What the device's clock adds to the true time. */
  readonly clockOffsetMs: number;
  readonly events: readonly ScriptedEvent[];
}

export const loopNumberAt = (time: Date): number => Math.floor(time.getTime() / LOOP_MS);

/** The batches of one loop, in the order they are sent. */
export function planLoop(loop: number): ScriptedBatch[] {
  const start = loop * LOOP_MS;
  const counters = {
    turnstile: loop * SIMULATED_DEVICES.turnstile.eventsPerLoop,
    kiosk: loop * SIMULATED_DEVICES.kiosk.eventsPerLoop,
  };
  const batch = (
    step: ScriptedBatch['step'],
    device: SimulatedDevice['key'],
    sendMinute: number,
    punches: readonly (readonly [worker: number, direction: 'in' | 'out', minute: number])[],
  ): ScriptedBatch => {
    const clockOffsetMs = device === 'kiosk' ? KIOSK_SKEW_MS : 0;
    return {
      step,
      device,
      sendAt: new Date(start + sendMinute * MINUTE),
      clockOffsetMs,
      events: punches.map(([worker, direction, minute], index) => ({
        deviceSeq: (counters[device] += 1),
        worker,
        direction,
        // A second apart, so that the order of a batch is the order of the gate.
        deviceTime: new Date(start + minute * MINUTE + index * SECOND + clockOffsetMs),
      })),
    };
  };
  const all = (workers: readonly number[], direction: 'in' | 'out', minute: number) =>
    workers.map((worker) => [worker, direction, minute] as const);

  const { punch: arrive, send: firstUpload } = AT.morning;
  const morning = batch('morning', 'turnstile', firstUpload, all(TURNSTILE_WORKERS, 'in', arrive));
  const kioskMorning = batch('morning', 'kiosk', firstUpload, all(KIOSK_WORKERS, 'in', arrive));
  const velocity = batch('velocity', 'kiosk', AT.velocity.send, [
    [VELOCITY_WORKER, 'in', AT.velocity.punch],
  ]);
  // Buffered while the turnstile has no link, then sent at once with three it had sent before.
  const buffered = batch('replay', 'turnstile', AT.replay.send, [
    ...all(BREAK_WORKERS, 'out', AT.breakOut.punch),
    ...all(BREAK_WORKERS, 'in', AT.breakIn.punch),
  ]);
  const replay = {
    ...buffered,
    events: [...morning.events.slice(0, REPEATED_IN_REPLAY), ...buffered.events],
  };
  const { punch: leave, send: lastUpload } = AT.evening;
  const evening = batch('evening', 'turnstile', lastUpload, all(TURNSTILE_WORKERS, 'out', leave));
  const kioskEvening = batch('evening', 'kiosk', lastUpload, all(KIOSK_WORKERS, 'out', leave));
  const kioskVelocityOut = batch('evening', 'kiosk', lastUpload, [
    [VELOCITY_WORKER, 'out', AT.velocityOut.punch],
  ]);

  return [morning, kioskMorning, velocity, replay, evening, kioskEvening, kioskVelocityOut];
}
