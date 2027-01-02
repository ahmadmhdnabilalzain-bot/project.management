/** The current month in the UAE, `YYYY-MM`: the payroll's calendar, not the device's. */
export const currentMonth = (now = new Date()): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(now).slice(0, 7);
