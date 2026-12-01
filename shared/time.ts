import { DateTime } from 'luxon';

export const zone = 'Asia/Jerusalem';

/** Meeting slots are quarter-hour ticks from 00:00 through 24:00. */
export const slotStepMinutes = 15;
export const slotMinuteOptions = ['00', '15', '30', '45'] as const;
export const weekendWeekdays = [5, 6] as const;
export const minutesToClock = (total: number) =>
  String(Math.floor(total / 60)).padStart(2, '0') + ':' + String(total % 60).padStart(2, '0');
export const slots = Array.from({ length: (24 * 60) / slotStepMinutes }, (_, index) =>
  minutesToClock(index * slotStepMinutes),
);

export const local = (value: string) => DateTime.fromISO(value, { zone }).setLocale('he');
export const now = () => DateTime.now().setZone(zone).setLocale('he');
export const today = () => now().toISODate()!;

export const shortDate = (value: string) => local(value).toFormat('dd/MM/yy');
export const clock = (value: string) => local(value).toFormat('HH:mm');

// Meeting times use 24:00 for midnight at the end of the selected day.
export const endClock = (start: string, end: string) =>
  local(start).toISODate() !== local(end).toISODate() && clock(end) === '00:00'
    ? '24:00'
    : clock(end);

export const fullDate = (value: string) => local(value).toFormat('cccc, dd/MM/yy');

export const sunday = () =>
  now()
    .startOf('day')
    .minus({ days: now().weekday % 7 });

// Round up in Jerusalem time so opening a form late in the day still
// offers a future slot. Friday and Saturday roll forward to Sunday.
export function nextMeetingSlot(selectedDate?: string) {
  const current = now();
  const selectedDay =
    selectedDate && selectedDate > current.toISODate()! ? local(selectedDate) : current;
  const roundedMinutes = selectedDay.hasSame(current, 'day')
    ? (Math.floor((current.hour * 60 + current.minute) / slotStepMinutes) + 1) * slotStepMinutes
    : 9 * 60;
  const rolledDay = roundedMinutes >= 1440 ? selectedDay.plus({ days: 1 }) : selectedDay;
  const weekendOffset = rolledDay.weekday === 5 ? 2 : rolledDay.weekday === 6 ? 1 : 0;
  const day = rolledDay.plus({ days: weekendOffset });
  const minutes = roundedMinutes >= 1440 || weekendOffset ? 9 * 60 : roundedMinutes;
  return {
    date: day.toISODate()!,
    from: minutesToClock(minutes),
    until: minutesToClock(Math.min(1440, minutes + 60)),
  };
}
