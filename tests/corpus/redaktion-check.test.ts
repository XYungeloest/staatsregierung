import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { loadAllJobOffers } from '@ostrecht/shared/lib/portal/loader.ts';
import { addCalendarDays } from '@ostrecht/shared/lib/portal/press.ts';

test('Der lesende Durchlauf und die Vorschau nach der letzten Frist lassen den Stichtag unangetastet', async () => {
  const file = 'packages/shared/src/config/editorial.json';
  const before = readFileSync(file, 'utf8');
  const modified = statSync(file).mtimeMs;
  const check = (...args: string[]) => execFileSync(process.execPath, [
    '--experimental-strip-types', 'scripts/redaktion-check.ts', ...args,
  ], { encoding: 'utf8' });
  assert.ok(check().includes(JSON.parse(before).referenceDate + ' · Projektstichtag'));
  const jobs = await loadAllJobOffers();
  const after = addCalendarDays(jobs.map((job) => job.applicationDeadline).sort().at(-1)!, 1);
  const result = check('--as-of', after);
  assert.ok(result.includes(after + ' · Vorschau'));
  assert.ok(result.includes('0 offen, ' + jobs.length + ' im Archiv'));
  assert.ok(result.includes('/service/karriere/#einblicke'));
  assert.equal(readFileSync(file, 'utf8'), before);
  assert.equal(statSync(file).mtimeMs, modified);
});
