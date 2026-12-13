// Offline comparison of a complete ODK export and one Overmap inspection.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function id(value) {
  check(typeof value === 'string' && value.trim() !== '', 'Missing ID or mapping');
  check(value === value.trim(), 'Remove surrounding whitespace from IDs and mappings');
  return value;
}

// Normalize offsets to UTC and retain sub-millisecond ordering.
function instant(value) {
  const parts = typeof value === 'string' &&
    /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,9}))?(Z|[+-]\d\d:\d\d)$/.exec(value);
  const local = parts && Date.parse(parts[1] + 'Z');
  const time = parts && Date.parse(parts[1] + parts[3]);
  check(Number.isFinite(time) && Number.isFinite(local) &&
    new Date(local).toISOString().slice(0, 19) === parts[1], 'Invalid inspection timestamp or missing offset');
  return BigInt(time) * 1000000n + BigInt((parts[2] ?? '').padEnd(9, '0'));
}

function pressure(value) {
  check(Number.isFinite(value), 'Expected a numeric pressure in kPa');
  return value;
}

export function compare(mapping, odk, submission, answers) {
  const equipment = id(mapping.equipmentId);
  check(id(mapping.odkContext) === odk['@odata.context'], 'Unexpected ODK form');
  check(Array.isArray(odk.value) && !odk['@odata.nextLink'] &&
    [odk.value.length, String(odk.value.length)].includes(odk['@odata.count']), 'Supply a complete counted ODK export');
  check(id(mapping.project) === submission.project && id(mapping.asset) === submission.asset &&
    id(mapping.formRevision) === submission.form_revision, 'Check Overmap project, asset and form revision');
  const submissionId = id(submission.uuid);
  check(Array.isArray(answers) && answers.every(a => a.form_submission === submissionId),
    'Unexpected Overmap submission');
  const published = answers.filter(a => a.published_at !== null);
  check(published.length === 1, 'Select one published Overmap answer version');
  const [answer] = published;
  instant(answer.published_at);
  const inspected = answer.values[id(mapping.inspectedAtField)];
  const visit = instant(inspected);
  const current = pressure(answer.values[id(mapping.pressureKpaField)]);

  const seen = new Set();
  const prior = [];
  for (const row of odk.value) {
    check(!seen.has(id(row.__id)), 'Duplicate ODK submission');
    seen.add(row.__id);
    check(row.__system && Object.hasOwn(row.__system, 'deletedAt') &&
      Object.hasOwn(row.__system, 'reviewState'), 'Include ODK review and deletion metadata');
    const { reviewState, deletedAt } = row.__system;
    check([null, 'edited', 'hasIssues', 'rejected', 'approved'].includes(reviewState), 'Unknown ODK review state');
    if (deletedAt !== null) instant(deletedAt);
    if (reviewState !== 'approved' || deletedAt !== null) continue;
    if (id(row.equipment_id) !== equipment) continue;
    const time = instant(row.inspected_at);
    if (time < visit) prior.push({ time, row });
  }
  prior.sort((a, b) => a.time === b.time ? 0 : a.time > b.time ? -1 : 1);
  check(prior.length, 'No earlier approved ODK visit for this equipment');
  check(prior[0].time !== prior[1]?.time, 'Ambiguous ODK baseline');
  const { row } = prior[0];
  const baseline = pressure(row.pressure_kpa);
  return {
    equipment_id: equipment,
    odk: { submission_id: row.__id, inspected_at: row.inspected_at, pressure_kpa: baseline,
      photo_reference: row.photo ?? null },
    overmap: { asset: submission.asset, submission_id: submissionId, answer_id: id(answer.uuid),
      inspected_at: inspected, published_at: answer.published_at, pressure_kpa: current },
    change_kpa: current - baseline
  };
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const folder = process.argv[2] ?? fileURLToPath(new URL('./sample/', import.meta.url));
    const load = name => JSON.parse(readFileSync(join(folder, name + '.json'), 'utf8'));
    const report = compare(load('mapping'), load('odk'), load('submission'), load('answers'));
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
