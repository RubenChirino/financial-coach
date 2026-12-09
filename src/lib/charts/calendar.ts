const DAY = 86_400_000;

const toDay = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const toIso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * The weeks (columns) of a calendar heatmap covering `from`..`to` (UTC
 * "YYYY-MM-DD", inclusive). Each week has seven slots, starting on Monday by
 * default; slots outside the range are null. `months` says in which week each
 * month starts, for the labels along the top.
 */
export function calendarWeeks(
  from: string,
  to: string,
  weekStartsOn: 0 | 1 = 1,
): { weeks: (string | null)[][]; months: { month: number; year: number; week: number }[] } {
  const start = toDay(from);
  const end = toDay(to);
  if (!(start <= end)) return { weeks: [], months: [] };
  const lead = (new Date(start).getUTCDay() - weekStartsOn + 7) % 7;
  const weeks: (string | null)[][] = [];
  const months: { month: number; year: number; week: number }[] = [];
  let week: (string | null)[] = new Array(lead).fill(null);
  for (let t = start; t <= end; t += DAY) {
    const d = new Date(t);
    if (d.getUTCDate() === 1 || t === start) {
      months.push({ month: d.getUTCMonth(), year: d.getUTCFullYear(), week: weeks.length });
    }
    week.push(toIso(t));
    if (week.length === 7) {
      weeks.push(week);
      week = [];
    }
  }
  if (week.length > 0) weeks.push([...week, ...new Array(7 - week.length).fill(null)]);
  return { weeks, months };
}
