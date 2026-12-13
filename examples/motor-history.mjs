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

function checkId(value) {
  if (typeof value !== 'string' || !value || value.trim() !== value) {
    throw Error('Expected a nonempty pump or motor identifier without surrounding whitespace');
  }
}

export function motorAt(history, pump, inspectedAt) {
  checkId(pump);
  const visit = utc(inspectedAt);
  const active = history.filter(row => {
    checkId(row.pump);
    checkId(row.motor);
    const start = utc(row.start);
    const end = row.end === null ? null : utc(row.end);
    if (end !== null && end <= start) throw Error('Invalid motor installation interval');
    return start <= visit && (end === null || visit < end);
  });
  const matches = active.filter(row => row.pump === pump);
  if (matches.length !== 1) {
    throw Error(`Expected one motor for ${pump} at ${inspectedAt}, found ${matches.length}`);
  }
  const motor = matches[0].motor;
  if (active.some(row => row.motor === motor && row.pump !== pump)) {
    throw Error(`Motor ${motor} belongs to multiple pumps at ${inspectedAt}`);
  }
  return motor;
}

// The MCP tool already filters drafts. A second publication is an edit, not another visit.
export async function singlePublication(answers, submission) {
  let selected = null;
  for await (const answer of answers) {
    if (answer.submission !== submission) throw Error('Answer belongs to a different inspection');
    if (selected) throw Error(`Review published versions of inspection ${submission}`);
    selected = answer;
  }
  return selected;
}
