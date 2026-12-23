/** The moment a UAE date ends, which keeps no daylight saving. */
export const endOfDubaiDay = (date: string): Date => new Date(`${date}T23:59:59+04:00`);
