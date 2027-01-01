import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { buildSeedSnapshot, verifySeedSnapshot } from './lib/d1-runtime-seed.mjs';

// Der PR projiziert die echten Änderungen in eine eigene Datei. Kein Worker-Persist,
// kein Cloudflare-Zugriff und kein geteiltes Fixture für unterschiedliche Eingänge.
const { slugs, publications, deletedSlugs = [], deletedPublications = [] } = JSON.parse(process.env.CHANGED_LAW);
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const id = (value) => {
  assert.match(value, /^[a-z0-9][a-z0-9_-]*$/iu);
  return value;
};
const normRoot = (slug) => join('content/normen', id(slug));
const issueFile = (slug) => join('content/verkuendungen', id(slug) + '.json');
const removed = new Set(deletedSlugs.map(id));
for (const slug of removed) assert.ok(!existsSync(normRoot(slug)), `Normordner trotz gelöschter Metadaten vorhanden: ${slug}`);
for (const slug of deletedPublications) assert.ok(!existsSync(issueFile(slug)), `Ausgabe noch vorhanden: ${slug}`);
if (removed.size) {
  // Auch eine unveränderte Ausgabe darf nach einer Umbenennung nicht ins Leere verweisen.
  for (const name of readdirSync('content/verkuendungen').filter((file) => file.endsWith('.json'))) {
    for (const entry of read(join('content/verkuendungen', name)).entries) {
      assert.ok(!removed.has(entry.normSlug), `${name} verweist noch auf die entfernte Norm ${entry.normSlug}`);
    }
  }
}
if (removed.size || deletedPublications.length) {
  console.log('Löschungen laut Git-Diff und D1-Sync-Umfang geprüft', { deletedSlugs, deletedPublications });
}
const issues = publications.map((slug) => [slug, read(issueFile(slug))]);
const selected = new Set(slugs.map(id));
for (const [slug, issue] of issues) {
  assert.ok(issue.entries.length, `Ausgabe ohne Einträge: ${slug}`);
  for (const entry of issue.entries) {
    if (entry.normSlug) selected.add(id(entry.normSlug));
    else assert.ok(!entry.versionId, `Fassung ohne Norm in ${slug}`);
  }
}
for (const slug of selected) {
  assert.ok(existsSync(join(normRoot(slug), 'meta.json')), `Norm fehlt ohne Löschbeleg oder ist weiterhin referenziert: ${slug}`);
}

if (selected.size || issues.length) await verifyIncoming();
else assert.ok(removed.size || deletedPublications.length, 'Keine Rechtsänderung belegt.');

async function verifyIncoming() {
  const norms = [...selected];
  if (!norms.length) {
    // Der Seed erfordert eine nichtleere Slug-Liste, auch für eine normlose Ausgabe.
    const helper = readdirSync('content/normen').sort().find((slug) => existsSync(join('content/normen', slug, 'meta.json')));
    assert.ok(helper, 'Keine Hilfsnorm für das Verkündungsregister gefunden.');
    console.log('Nur technischer Seed für normlose Ausgabe, kein Normnachweis:', helper);
    norms.push(helper);
  }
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
      for (const slug of selected) {
        const root = normRoot(slug);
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
      console.log('Geprüfte Normen mit Suchdokumenten und Ausgaben', { slugs: [...selected], publications });
    } finally {
      db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
