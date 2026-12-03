// The CLI deliberately accepts dates and explicitly zoned timestamps only.
// Date.parse alone also accepts values such as "9" and normalizes February 30.
export function parseDate(value, label) {
  const match = typeof value === "string" && /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(Z|[+-]\d{2}:\d{2}))?$/.exec(value);
  const time = match ? Date.parse(value) : NaN;
  if (!match || !Number.isFinite(time)) throw new Error(`${label} must be a valid ISO 8601 date (YYYY-MM-DD or a timestamp with a timezone)`);
  const [, year, month, day, hour, minute, second, zone] = match;
  const calendar = new Date(`${year}-${month}-${day}T00:00:00Z`);
  if (!Number.isFinite(calendar.getTime()) || calendar.toISOString().slice(0, 10) !== `${year}-${month}-${day}`
      || (hour !== undefined && (Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59))
      || (zone && zone !== "Z" && (Number(zone.slice(1, 3)) > 23 || Number(zone.slice(4)) > 59))) {
    throw new Error(`${label} must be a valid ISO 8601 date`);
  }
  return time;
}

export function optionValue(argv, index) {
  const value = argv[index + 1];
  if (typeof value !== "string" || !value.trim() || value.startsWith("--")) throw new Error(`${argv[index]} requires a value`);
  return value;
}

export function dateRange(since, until) {
  const start = since === undefined ? -Infinity : parseDate(since, "--since");
  const end = until === undefined ? Infinity : parseDate(until, "--until");
  if (start >= end) throw new Error("--since must be earlier than --until");
  return { start, end };
}

export function filterDates(records, since, until) {
  const { start, end } = dateRange(since, until);
  if (since === undefined && until === undefined) return records;
  return records.filter((record) => {
    const time = Date.parse(record.created_at ?? record.createdAt ?? record.timestamp ?? record.date ?? "");
    return Number.isFinite(time) && time >= start && time < end;
  });
}
