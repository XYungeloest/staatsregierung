import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { buildSeedSnapshot, verifySeedSnapshot } from './lib/d1-runtime-seed.mjs';

// Der PR projiziert die echten Änderungen in eine eigene Datei. Kein Worker-Persist,
// kein Cloudflare-Zugriff und kein geteiltes Fixture für unterschiedliche Eingänge.
const { slugs, publications } = JSON.parse(process.env.CHANGED_LAW);
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const id = (value) => {
  assert.match(value, /^[a-z0-9][a-z0-9_-]*$/iu);
  return value;
};
const issues = publications.map((slug) => {
  const file = join('content/verkuendungen', id(slug) + '.json');
  return [slug, existsSync(file) ? read(file) : null];
});
const selected = new Set(slugs.map(id));
for (const [, issue] of issues) {
  for (const entry of issue?.entries ?? []) if (entry.normSlug) selected.add(id(entry.normSlug));
}
const norms = [...selected].filter((slug) => existsSync(join('content/normen', slug, 'meta.json')));
// Auch eine normlose Ausgabe braucht das echte Verkündungsregister im Seed.
if (!norms.length) norms.push(readdirSync('content/normen').sort().find((slug) => existsSync(join('content/normen', slug, 'meta.json'))));
const dir = mkdtempSync(join(tmpdir(), 'ostrecht-eingang-'));
const fixture = join(dir, 'auswahl.json');
const snapshot = join(dir, 'recht.sqlite');
try {
  writeFileSync(fixture, JSON.stringify({ slugs: norms }));
  await buildSeedSnapshot({ fixture, out: snapshot });
  await verifySeedSnapshot({ fixture, snapshot });
  const db = new DatabaseSync(snapshot, { readOnly: true });
  try {
    for (const [slug, issue] of issues) {
      const row = db.prepare('SELECT publication_json FROM law_publications WHERE slug = ?').get(slug);
      assert.deepEqual(row ? JSON.parse(row.publication_json) : null, issue, slug);
    }
    for (const slug of norms) {
      const root = join('content/normen', slug);
      const row = db.prepare('SELECT id, meta_json, history_json FROM law_norms WHERE slug = ?').get(slug);
      assert.deepEqual(JSON.parse(row.meta_json), read(join(root, 'meta.json')), slug);
      assert.deepEqual(JSON.parse(row.history_json), read(join(root, 'history.json')), slug);
      for (const file of readdirSync(join(root, 'versions')).filter((name) => name.endsWith('.json'))) {
        const version = read(join(root, 'versions', file));
        const doc = db.prepare(`SELECT d.document_json, v.citation, v.full_citation FROM law_search_documents d
          JOIN law_versions v USING (norm_id, version_id) WHERE d.norm_id = ? AND d.version_id = ?`).get(row.id, version.versionId);
        assert.ok(doc, slug + '/' + file);
        const indexed = JSON.parse(doc.document_json);
        assert.equal(indexed.slug, slug);
        assert.equal(doc.citation, version.citation);
        assert.equal(indexed.citation, doc.full_citation);
        for (const key of ['validFrom', 'validTo']) assert.equal(indexed[key] ?? null, version[key] ?? null, slug + '/' + key);
      }
    }
    console.log('Rechtsdaten und Suchdokumente geprüft', norms, publications);
  } finally {
    db.close();
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
