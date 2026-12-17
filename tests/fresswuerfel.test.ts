import { purgeExpired, type CampaignDB, type PrivateSketches } from '../apps/portal/src/lib/fresswuerfel/retention.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { campaign, campaignSummary, validateCampaign } from '../apps/portal/src/lib/fresswuerfel/config.ts';

function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../data/fresswuerfel/schema.sql', import.meta.url), 'utf8'));
  db.exec(readFileSync(new URL('../data/fresswuerfel/002-skizzen.sql', import.meta.url), 'utf8'));
  function statement(sql: string, values: unknown[] = []): any {
    return { bind: (...args: unknown[]) => statement(sql, args), all: async () => ({ results: db.prepare(sql).all(...values as any[]) }), run: async () => { db.prepare(sql).run(...values as any[]); return { success: true }; }, execute: () => db.prepare(sql).run(...values as any[]) };
  }
  const adapter = { prepare: statement, batch: async (statements: any[]) => {
    db.exec('BEGIN');
    try { const results = statements.map(s => { s.execute(); return { success: true }; }); db.exec('COMMIT'); return results; }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  } } as CampaignDB;
  const objects = new Set<string>();
  const sketches: PrivateSketches = { delete: async key => { for (const k of Array.isArray(key) ? key : [key]) objects.delete(k); } };
  const insert = db.prepare('INSERT INTO submissions (request_id, request_hash, number, name, description, email, created_at, expires_at, sketch_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  return { db, adapter, objects, sketches, insert };
}

test('Ergebnisdaten des abgeschlossenen Wettbewerbs sind vollständig und streng geprüft', () => {
  assert.match(campaignSummary(campaign).title, /das Fresswürfel-Maskottchen$/u);
  assert.equal(campaignSummary(campaign).description, campaign.result.description);
  assert.throws(() => validateCampaign({ ...campaign, phase: 'einreichung' }), /Kampagnenangaben/u);
  assert.throws(() => validateCampaign({ ...campaign, result: { ...campaign.result, publishedOn: '2026-02-30' } }), /Veröffentlichungsdatum/u);
  assert.throws(() => validateCampaign({ ...campaign, result: { ...campaign.result, email: 'privat@example.org' } }), /Ergebnis/u);
  assert.throws(() => validateCampaign({ ...campaign, retentionDays: 0 }), /Löschfrist/u);
});

test('tägliche Löschung entfernt abgelaufene Einreichungen samt Originalen und behält laufende', async () => {
  const { db, adapter, objects, sketches, insert } = fixture();
  const now = Date.parse('2027-02-16T02:17:00Z');
  insert.run('a', 'h1', 'FW-a', '', 'Abgelaufene Idee mit Bild.', 'a@example.org', 1, now - 1, 'originals/a');
  insert.run('b', 'h2', 'FW-b', '', 'Abgelaufene Idee ohne Bild.', 'b@example.org', 1, now, null);
  insert.run('c', 'h3', 'FW-c', '', 'Noch nicht abgelaufene Idee.', 'c@example.org', 1, now + 1, 'originals/c');
  for (const key of ['originals/a', 'review/FW-a.webp', 'originals/c']) objects.add(key);
  db.prepare('INSERT INTO rate_limits (bucket, count, expires_at) VALUES (?, ?, ?)').run('alt', 1, now - 1);
  assert.equal(await purgeExpired(adapter, sketches, now), 2);
  assert.deepEqual([...objects], ['originals/c']);
  assert.deepEqual(db.prepare('SELECT number FROM submissions').all().map(row => row.number), ['FW-c']);
  assert.equal(db.prepare('SELECT count(*) AS n FROM rate_limits').get()!.n, 0);
  assert.equal(await purgeExpired(adapter, sketches, now), 0, 'Wiederholung ist sicher');
});
