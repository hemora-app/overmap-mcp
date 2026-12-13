import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { compare } from './compare.mjs';

function sample() {
  return ['mapping', 'odk', 'submission', 'answers'].map(name =>
    JSON.parse(readFileSync(new URL('./sample/' + name + '.json', import.meta.url), 'utf8')));
}

test('offline ODK comparison uses the visit date even when uploaded after the Overmap visit', () => {
  const output = execFileSync(process.execPath, [fileURLToPath(new URL('./compare.mjs', import.meta.url))],
    { encoding: 'utf8', env: {}, timeout: 5000 });
  const report = JSON.parse(output);
  assert.deepEqual([report.equipment_id, report.odk.pressure_kpa, report.overmap.pressure_kpa, report.change_kpa],
    ['P-002', 420, 435, 15]);
  const [, odk, submission, answers] = sample();
  assert.equal(report.odk.submission_id, odk.value[0].__id);
  assert.equal(report.odk.photo_reference, 'pump02-jan10.jpg');
  assert.equal(report.overmap.submission_id, submission.uuid);
  assert.equal(report.overmap.answer_id, answers[0].uuid);
});

test('choose the last earlier approved visit in UTC and omit drafts, later visits and other assets', () => {
  const [map, odk, submission, answers] = sample();
  const add = (key, time, reading, deletedAt = null) => {
    odk.value.push({ ...odk.value[0], __id: key, inspected_at: time, photo: null,
      __system: { reviewState: 'approved', deletedAt }, pressure_kpa: reading });
    odk['@odata.count']++;
  };
  add('before', '2026-01-16T09:59:59.999999999+01:00', 445);
  add('same', '2026-01-16T10:00:00+01:00', 100);
  add('after', '2026-01-16T08:30:00-01:00', 700);
  add('deleted', '2026-01-16T08:59:59.999999999Z', 900, '2026-02-03T12:00:00Z');
  answers.unshift({ ...answers[0], uuid: 'draft', published_at: null, values: {} });
  const result = compare(map, odk, submission, answers);
  assert.equal(result.change_kpa, -10);
  assert.equal(result.odk.submission_id, 'before');
  assert.equal(result.odk.photo_reference, null);
});

test('reject incomplete OData pages, duplicate IDs and missing approval metadata', () => {
  const args = sample();
  const [, odk] = args;
  odk['@odata.nextLink'] = 'https://central.example/page2';
  assert.throws(() => compare(...args), /complete counted/);
  delete odk['@odata.nextLink'];
  odk['@odata.count']++;
  assert.throws(() => compare(...args), /complete counted/);
  odk.value.push(odk.value[0]);
  assert.throws(() => compare(...args), /Duplicate/);
  odk.value[3] = { ...odk.value[0], __id: 'other' };
  assert.throws(() => compare(...args), /Ambiguous/);
  delete odk.value[0].__system.deletedAt;
  assert.throws(() => compare(...args), /metadata/);
});

test('reject mismatched sources, revisions and ambiguous publications', () => {
  const [map, odk, submission, answers] = sample();
  for (const key of ['odkContext', 'project', 'asset', 'formRevision']) {
    assert.throws(() => compare({ ...map, [key]: 'other' }, odk, submission, answers), /ODK form|Overmap project/);
  }
  assert.throws(() => compare(map, odk, submission, [{ ...answers[0], form_submission: 'other' }]), /submission/);
  for (const versions of [[], [{ ...answers[0], published_at: null }], [...answers, ...answers]]) {
    assert.throws(() => compare(map, odk, submission, versions), /one published/);
  }
});

test('require usable dates, measurements and a confirmed earlier visit', () => {
  const args = sample();
  const row = args[1].value[0];
  row.pressure_kpa = null;
  assert.throws(() => compare(...args), /numeric/);
  row.pressure_kpa = 0;
  assert.equal(compare(...args).change_kpa, 435);
  for (const value of ['2026-02-30T01:00:00Z', '2026-01-10T11:00:00']) {
    row.inspected_at = value;
    assert.throws(() => compare(...args), /timestamp/);
  }
  row.__system.reviewState = null;
  assert.throws(() => compare(...args), /No earlier/);
});

test('a padded equipment tag cannot silently hide a more recent reading', () => {
  const args = sample();
  const [mapping, odk] = args;
  const newer = { ...odk.value[0], __id: 'newer', equipment_id: 'P-002 ',
    inspected_at: '2026-01-15T07:00:00Z', pressure_kpa: 460, photo: 'new.jpg' };
  odk.value.push(newer);
  odk['@odata.count']++;
  assert.throws(() => compare(...args), /whitespace/);
  newer.equipment_id = 'P-002';
  assert.equal(compare(...args).change_kpa, -25);
  assert.equal(compare(...args).odk.photo_reference, 'new.jpg');
  mapping.equipmentId = ' P-002';
  assert.throws(() => compare(...args), /whitespace/);
});

test('review and deletion status come before an optional tag, but never bypass snapshot checks', () => {
  const args = sample();
  const [, odk] = args;
  const row = odk.value[1];
  row.equipment_id = null;
  for (const reviewState of ['rejected', null, 'edited', 'hasIssues']) {
    row.__system.reviewState = reviewState;
    assert.equal(compare(...args).change_kpa, 15);
  }
  row.__system.reviewState = 'approved';
  assert.throws(() => compare(...args), /Missing ID/);
  row.__system.deletedAt = '2026-01-14T09:00:00Z';
  assert.equal(compare(...args).change_kpa, 15);
  delete row.__system.deletedAt;
  assert.throws(() => compare(...args), /metadata/);
  row.__id = odk.value[0].__id;
  assert.throws(() => compare(...args), /Duplicate/);
});

test('malformed review status cannot hide a newer reading', () => {
  const args = sample();
  const row = args[1].value[1];
  row.__system.reviewState = 'approved ';
  assert.throws(() => compare(...args), /review state/);
  row.__system.reviewState = 'approved';
  row.__system.deletedAt = '';
  assert.throws(() => compare(...args), /timestamp/);
});
