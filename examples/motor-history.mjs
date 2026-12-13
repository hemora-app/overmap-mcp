// Your application keeps these rows separately from the pump's inspection record.
const swap = '2026-01-15T12:00:00Z';
export const installations = [
  { pump: 'P-002', motor: 'M-017', start: '2025-12-01T00:00:00Z', end: swap },
  { pump: 'P-002', motor: 'M-024', start: swap, end: null }
];

// Preserve up to nine fractional digits so a visit just before a swap stays there.
export function utc(value) {
  const parts = typeof value === 'string' &&
    /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?Z$/.exec(value);
  const time = parts && Date.parse(parts[1] + 'Z');
  if (!Number.isFinite(time) || new Date(time).toISOString() !== parts[1] + '.000Z') {
    throw Error('Expected a UTC time such as 2026-01-15T12:00:00Z');
  }
  return parts[1] + '.' + (parts[2] ?? '').padEnd(9, '0');
}

export function motorAt(history, pump, inspectedAt) {
  const visit = utc(inspectedAt);
  const matches = history.filter(row => row.pump === pump &&
    utc(row.start) <= visit && (row.end === null || visit < utc(row.end)));
  if (matches.length !== 1) {
    throw Error(`Expected one motor for ${pump} at ${inspectedAt}, found ${matches.length}`);
  }
  return matches[0].motor;
}
