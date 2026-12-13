import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { installations, motorAt, singlePublication } from './motor-history.mjs';

for (const script of ['pump.mjs', 'pump-history.mjs']) {
  test(`${script} rejects filenames instead of returning unrelated sample readings`, () => {
    const example = fileURLToPath(new URL('./' + script, import.meta.url));
    const result = spawnSync(process.execPath, [example, 'private-readings.csv'], {
      encoding: 'utf8', timeout: 10000, env: {}
    });
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /synthetic records only/i);
    assert.doesNotMatch(result.stderr, /private-readings/);
  });
}

test('a late publication stays with the original motor and a draft-only page is skipped', () => {
  const example = fileURLToPath(new URL('./pump-history.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [example], {
    encoding: 'utf8', timeout: 10000, env: { OVERMAP_API_KEY: '' }
  });
  assert.equal(result.status, 0);
  assert.match(result.stderr, /Synthetic motor history/);
  const rows = JSON.parse(result.stdout);
  assert.deepEqual(rows.map(row => [
    row.pump_id, row.inspected_at_utc, row.published_at_utc, row.component_id, row.pressure_kpa
  ]), [
    ['P-002', '2026-01-10T14:55:00Z', '2026-01-17T14:00:00Z', 'M-017', 420],
    ['P-002', '2026-01-16T09:00:00Z', '2026-01-16T09:05:00Z', 'M-024', 435]
  ]);
  assert.notEqual(rows[0].submission_id, rows[1].submission_id);
});

test('the new motor owns the exact changeover instant, scoped to one pump', () => {
  const other = { ...installations[1], pump: 'P-003', motor: 'M-025' };
  assert.equal(motorAt([...installations, other], 'P-002', '2026-01-15T12:00:00Z'), 'M-024');
});

test('gaps and overlaps stop the lookup', () => {
  const [old, current] = installations;
  const lookup = rows => motorAt(rows, 'P-002', '2026-01-16T09:00:00Z');
  assert.throws(() => lookup([old]), /found 0/);
  assert.throws(() => lookup([{ ...old, end: null }, current]), /found 2/);
});

test('missing or invalid visit times fail without a publication-time fallback', () => {
  for (const value of [undefined, '2026-01-10', '2026-02-30T12:00:00Z']) {
    assert.throws(() => motorAt(installations, 'P-002', value), /Expected a UTC time/);
  }
});

test('fractional UTC times preserve a visit just before a swap', () => {
  const swap = '2026-01-15T12:00:00.000000200Z';
  const rows = [{ ...installations[0], end: swap }, { ...installations[1], start: swap }];
  assert.equal(motorAt(rows, 'P-002', '2026-01-15T12:00:00.0000001Z'), 'M-017');
  assert.equal(motorAt(rows, 'P-002', '2026-01-15T12:00:00.0000002Z'), 'M-024');
});

test('one physical motor cannot belong to two pumps at the same instant', () => {
  const visit = '2026-01-16T09:00:00Z';
  const [old, current] = installations;
  const moved = { ...current, pump: 'P-003', start: visit };
  const log = [old, current, moved];
  for (const pump of ['P-002', 'P-003']) {
    assert.throws(() => motorAt(log, pump, visit), /multiple pumps/);
  }
  const transfer = [old, { ...current, end: visit }, moved];
  assert.equal(motorAt(transfer, 'P-002', '2026-01-16T08:59:59.999Z'), current.motor);
  assert.equal(motorAt(transfer, 'P-003', visit), current.motor);
});

test('a typo cannot silently leave an older motor in place', () => {
  const [old, current] = installations;
  const lookup = row => motorAt([{ ...old, end: null }, row], 'P-002', '2026-01-16T09:00:00Z');
  assert.throws(() => lookup({ ...current, pump: 'P-002 ' }), /identifier/);
  assert.throws(() => lookup({ ...current, end: current.start }), /interval/);
  assert.throws(() => lookup({ ...current, end: old.start }), /interval/);
  assert.throws(() => motorAt([{ ...current, motor: ' ' }], 'P-002', current.start), /identifier/);
});

test('one visit with two publications across pages needs review before reporting', async () => {
  const answer = { submission: 'visit', uuid: 'original' };
  async function* pages() {
    yield answer;
    yield { ...answer, uuid: 'correction' };
  }
  assert.equal(await singlePublication([], 'visit'), null);
  assert.equal(await singlePublication([answer], 'visit'), answer);
  await assert.rejects(singlePublication(pages(), 'visit'), /Review published versions/);
  await assert.rejects(singlePublication([answer], 'another'), /different inspection/);
});
