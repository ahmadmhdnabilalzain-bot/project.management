/** One line of a meeting's attendance, as far as the minutes ask. */
interface Attendance {
  readonly organisationId: string;
  readonly userId: string | null;
  readonly attendance: string | null;
}

export type Attended<Row extends Attendance> = Row & { readonly userId: string };

/** The people with a login who came: the only ones an action may name. */
export const whoCame = <Row extends Attendance>(attendees: readonly Row[]): Attended<Row>[] =>
  attendees.filter(
    (one): one is Attended<Row> =>
      one.userId !== null && one.attendance !== null && !one.attendance.startsWith('absent'),
  );
