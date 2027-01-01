import assert from 'node:assert/strict';
import test from 'node:test';

import { CONTENT_PIPELINE_SCRIPTS, LARGE_CORPUS_CHANGE_THRESHOLD, changedNormSlugs, classifyChangeScope, classifyManualDeploy, addedPublicationData, scriptsReferencedBy } from '../scripts/classify-change-scope.mjs';
import { projectionClosure } from '../scripts/lib/d1-projection-closure.mjs';

// Realer Code-Abschluss der Projektion (Arbeitsbaum); die Fälle unten hängen von ihm ab.
const closure = await projectionClosure({ root: process.cwd() });
assert.equal(closure.uncertain, false, closure.reasons.join('; '));
const logicPaths = new Set(closure.files);
const classify = (paths, options = {}) => classifyChangeScope(paths, { logicPaths, ...options });

test('Bedarf je Ziel kombiniert sich ohne zusätzliche Veröffentlichungen', () => {
  const cases = [
    // Pfade, Build, Browser, Barrierefreiheit, Vollbestand, D1, Veröffentlichung
    [['README.md'], '', '', '', false, false, ''],
    [['knowledge/agenda.json', 'docs/ablauf.md'], '', '', '', false, false, ''],
    [['.github/workflows/deploy.yml', 'tests/a.test.ts'], '', '', '', false, false, ''],
    [['tests/accessibility.spec.ts'], 'portal,law', '', 'portal,law', false, false, ''],
    [['content/presse/mitteilungen/a.json', 'public/images/presse/a.jpg'], 'portal', '', '', false, true, 'portal'],
    [['content/service/a.json', 'content/kampagnen/b.json'], 'portal', '', '', false, false, 'portal'],
    [['content/normen/eins/meta.json', 'content/verkuendungen/blatt.json'], 'portal', '', '', false, true, 'portal'],
    [['content/normen/eins/meta.json', 'public/assets/recht/eins.pdf'], 'portal,law', '', '', false, true, 'portal,law'],
    [['apps/portal/src/styles/home.css'], 'portal', 'portal', 'portal', false, false, 'portal'],
    [['apps/recht/src/components/Aside.astro', 'content/themen/a.json'], 'portal,law', 'law', 'law', false, true, 'portal,law'],
    [['apps/recht/src/lib/runtime/store.ts'], 'law', 'law', '', true, false, 'law'],
    [['packages/shared/src/components/PageHead.astro'], 'portal,law', 'portal,law', 'portal,law', false, false, 'portal,law'],
    [['scripts/lib/norm-html-parser.mjs'], 'law', '', '', true, false, ''],
    [['packages/recht-search/src/search.ts'], 'law', 'law', 'law', true, true, 'law'],
    [['scripts/sync-recht-d1.mjs'], 'law', '', '', true, true, ''],
    [['data/recht/d1/schema.sql'], 'law', '', '', true, false, ''],
    [['unbekannt/teil'], 'portal,law', 'portal,law', 'portal,law', true, true, 'portal,law'],
    [[], 'portal,law', 'portal,law', 'portal,law', true, true, 'portal,law'],
  ];
  for (const [paths, ...expected] of cases) {
    const result = classify(paths);
    assert.deepEqual([result.buildTargets.join(), result.uiTargets.join(), result.a11yTargets.join(),
      result.runFullCorpusSmoke, result.runD1Sync, result.deployTargets.join()], expected, paths.join());
    assert.ok(result.reasons.length);
    if (result.runFullCorpusSmoke) assert.ok(result.runCorpusTests && !result.changedLaw);
  }
  assert.equal(classify(['knowledge/generated/register.json']).runKnowledgeCheck, true);
  assert.equal(classify(['content/presse/text.json']).editorialOnly, true);
  assert.equal(classify(['content/presse/text.json', 'Gesetze/a.html']).editorialOnly, false);
  assert.deepEqual(classify(['apps/portal/src/styles/home.css', 'content/normen/a/meta.json']).compatTargets, ['portal']);
  assert.deepEqual(classify(['apps/portal/src/lib/search-ranking.ts']).searchTargets, ['portal']);
});

test('Kleiner echter Ausschnitt zählt Normen statt Dateien, große Änderungen laufen vollständig', () => {
  const files = Array.from({ length: LARGE_CORPUS_CHANGE_THRESHOLD }, (_, i) => 'content/normen/n' + i + '/meta.json');
  const handful = [files[0], './content/normen/n0/history.json', 'content/verkuendungen/blatt.json'];
  assert.deepEqual(changedNormSlugs(handful), ['n0']);
  assert.deepEqual(classify(handful).changedLaw, { slugs: ['n0'], publications: ['blatt'] });
  assert.equal(classify(files.slice(1)).largeCorpusChange, false);
  assert.ok(classify(files).runFullCorpusSmoke);
  assert.deepEqual(classify(files).deployTargets, ['portal']);
  assert.ok(classify(files.map((_, i) => 'content/verkuendungen/a' + i + '.json')).runFullCorpusSmoke);
});

test('Nur zusätzliche literale Ausgaben ohne geänderten Rahmen sind Eintragsdaten', () => {
  const old = "const NEW_PUBLICATION_CONFIG = { 'A': [{ flag: true }] };";
  const add = (value) => old.replace("{ 'A'", "{ 'B': [" + value + "], 'A'");
  assert.ok(addedPublicationData(old, add("{ id: 'b', count: 1, parts: [true, null] }")));
  for (const code of ['fn()', '...list', '{[x]: true}', '{get n() {return 1}}', 'lookup']) {
    assert.equal(addedPublicationData(old, add(code)), false);
  }
  assert.equal(addedPublicationData(old, add('1') + ' fn()'), false);
  assert.equal(addedPublicationData(old, add('1').replace('true', 'false')), false);
  for (const file of ['scripts/import-normen.mjs', 'packages/shared/src/config/editorial.json', 'package.json', 'package-lock.json']) {
    assert.ok(classify([file], { base: 'nicht-belegt' }).runFullCorpusSmoke, file);
  }
});

test('Manuelle Ziele bleiben getrennt. Nur der Rechtsworker verlangt den Vollbestand', () => {
  for (const site of ['portal', 'law', 'both']) {
    const result = classifyManualDeploy(site);
    assert.deepEqual(result.deployTargets, site === 'both' ? ['portal', 'law'] : [site]);
    assert.equal(result.runFullCorpusSmoke, site !== 'portal');
    assert.equal(result.runD1Sync, false);
  }
  assert.throws(() => classifyManualDeploy('fremd'));
});

test('Projektionsabschluss und konservativer Rückfall bleiben getrennt', () => {
  for (const [file, projected] of [
    ['packages/shared/src/lib/norms/diff-render.ts', false],
    ['packages/shared/src/lib/norms/origin.ts', true],
    ['packages/shared/src/config/site-routing.ts', true],
    ['packages/recht-search/src/search-query.ts', false],
  ]) assert.equal(classify([file]).runD1Sync, projected, file);
  const unknown = 'packages/shared/src/lib/norms/neue-datei.ts';
  assert.equal(classify([unknown]).runD1Sync, false);
  const conservative = classifyChangeScope([unknown], { logicPaths: null });
  assert.equal(conservative.runD1Sync, true);
  assert.equal(conservative.runFullCorpusSmoke, true);
  assert.equal(conservative.closureKnown, false);
  assert.equal(classifyChangeScope(['packages/shared/src/lib/norms/diff-render.ts'], { logicPaths: null }).runD1Sync, true);
  assert.equal(classifyChangeScope(['packages/recht-search/src/search-query.ts'], { logicPaths: null }).runD1Sync, true);

  // Content-Pipeline aus package.json: Importer, Audits und Validatoren, nicht die Testskripte.
  assert.ok(CONTENT_PIPELINE_SCRIPTS.has('scripts/import-normen.mjs'));
  assert.ok(CONTENT_PIPELINE_SCRIPTS.has('scripts/knowledge.mjs'));
  assert.ok(!CONTENT_PIPELINE_SCRIPTS.has('scripts/measure-font-fallbacks.mjs'));
  assert.deepEqual([...scriptsReferencedBy(['x:'], { 'x:a': 'node scripts/a.mjs --flag && node --experimental-strip-types scripts/lib/b.ts', 'y:b': 'node scripts/c.mjs' })].sort(), ['scripts/a.mjs', 'scripts/lib/b.ts']);
});

test('Interne npm-Einstiege und exklusive MCP-Abhängigkeiten sind nur bei belegtem Manifestvergleich intern', async () => {
  const { internalManifestChange } = await import('../scripts/classify-change-scope.mjs');
  const root = { scripts: { build: 'astro build' } };
  assert.equal(internalManifestChange('package.json', root, { scripts: { ...root.scripts, 'knowledge:mcp': 'node server.mjs' } }), true);
  assert.equal(internalManifestChange('package.json', root, { scripts: { ...root.scripts, 'norms:preview': 'node scripts/preview-norm-source.mjs' } }), true);
  assert.deepEqual(classifyChangeScope(['scripts/preview-norm-source.mjs', 'scripts/lib/norm-source-preview.mjs']).deployTargets, []);
  assert.equal(internalManifestChange('package.json', root, { scripts: { build: 'changed' } }), false);
  const lock = { packages: { '': {}, 'node_modules/zod': { version: '1' } } };
  const internal = structuredClone(lock);
  internal.packages['node_modules/@modelcontextprotocol/server'] = { version: '2' };
  assert.equal(internalManifestChange('package-lock.json', lock, internal), true);
  internal.packages['node_modules/zod'].version = '2';
  assert.equal(internalManifestChange('package-lock.json', lock, internal), false);
  const publicUse = structuredClone(lock);
  publicUse.packages['apps/recht'] = { dependencies: { '@modelcontextprotocol/server': '1' } };
  assert.equal(internalManifestChange('package-lock.json', publicUse, publicUse), false);
});
