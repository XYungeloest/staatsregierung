import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

import { CONTENT_PIPELINE_SCRIPTS, LARGE_CORPUS_CHANGE_THRESHOLD, changedNormSlugs, changedLawSelection, classifyChangeScope, classifyManualDeploy, addedPublicationData, scriptsReferencedBy } from '../scripts/classify-change-scope.mjs';
import { browserGroups, groupNames } from '../scripts/lib/browser-groups.mjs';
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
    [['public/_redirects'], 'law', '', '', false, false, 'law'],
    [['public/_headers'], 'portal,law', 'portal,law', '', false, false, 'portal,law'],
    [['content/haushalt/2027-2028/verkuendung.json'], 'portal,law', 'portal', '', false, false, 'portal,law'],
    [['content/haushalt/2027-2028/verkuendung/alt.pdf', 'content/haushalt/2027-2028/verkuendung/neu.pdf'], 'portal,law', 'portal', '', false, false, 'portal,law'],
    [['content/haushalt/2027-2028/verkuendung/plan.html', 'content/haushalt/2027-2028/drucksachen/plan.pdf'], 'portal', 'portal', '', false, false, 'portal'],
    [['unbekannt/teil'], 'portal,law', 'portal,law', 'portal,law', true, true, 'portal,law'],
    [[], 'portal,law', 'portal,law', 'portal,law', true, true, 'portal,law'],
  ];
  for (const [paths, ...expected] of cases) {
    const result = classify(paths);
    assert.deepEqual([result.buildTargets.join(), result.uiTargets.join(), result.a11yTargets.join(),
      result.runFullCorpusSmoke, result.runD1Sync, result.deployTargets.join()], expected, paths.join());
    assert.equal(result.runD1Check, result.runD1Sync);
    assert.ok(result.reasons.length);
    if (result.runFullCorpusSmoke) assert.ok(result.runCorpusTests && !result.changedLaw);
  }
  assert.equal(classify(['knowledge/generated/register.json']).runKnowledgeCheck, true);
  assert.equal(classify(['content/presse/text.json']).editorialOnly, true);
  assert.equal(classify(['content/presse/text.json', 'Gesetze/a.html']).editorialOnly, false);
  assert.deepEqual(classify(['apps/portal/src/styles/home.css', 'content/normen/a/meta.json']).compatTargets, ['portal']);
  assert.deepEqual(classify(['apps/portal/src/lib/search-ranking.ts']).detailGroups, ['portalsuche']);
});

test('Schema verlangt immer das bereits abgeschlossene Ziel, auch mit Worker und neuen Inhalten', () => {
  for (const [extra, deploy] of [[[], []], [['apps/recht/src/lib/runtime/store.ts'], ['law']],
    [['apps/recht/src/lib/runtime/store.ts', 'content/normen/neu/meta.json'], ['portal', 'law']]]) {
    const scope = classify(['data/recht/d1/schema.sql', ...extra]);
    assert.deepEqual(scope.deployTargets, deploy);
    assert.ok(scope.runFullCorpusSmoke && scope.runD1Check && !scope.runD1Sync);
    assert.ok(scope.buildTargets.includes('law') && scope.releaseTargets.includes('law'));
  }
});

test('Lokale Suchskripte wählen Fachfälle ohne Rechtsbestand, gemeinsame Änderungen beide Wege', () => {
  for (const script of ['kreisreform-search', 'haushalt-suche']) {
    const file = 'apps/portal/src/scripts/' + script + '.ts';
    const local = classify([file]);
    for (const targets of [local.buildTargets, local.releaseTargets, local.uiTargets,
      local.a11yTargets, local.deployTargets]) assert.deepEqual(targets, ['portal']);
    assert.ok(!local.runFullCorpusSmoke && !local.runD1Check);
    const mixed = classify([file, 'packages/recht-search/src/search.ts']);
    const group = script.split('-')[0];
    assert.deepEqual(local.detailGroups, [group]);
    assert.deepEqual(mixed.detailGroups, [group, 'rechtssuche']);
    assert.ok(mixed.runFullCorpusSmoke && mixed.runD1Sync);
  }
  assert.ok(classify(['apps/portal/src/lib/search-index.ts']).runFullCorpusSmoke);
});

test('Fachgruppen bleiben auch bei gemeinsamen Komponenten und gemischten Diffs an ihr Ziel gebunden', () => {
  const map = 'apps/portal/src/scripts/kreisreform-map.ts';
  const search = 'apps/recht/src/scripts/search-page.ts';
  const component = 'apps/recht/src/components/norms/';
  const budget = 'apps/portal/src/components/haushalt/RessortHaushalt.astro';
  for (const [paths, expected] of [
    [['content/presse/mitteilungen/a.json', 'content/normen/eins/meta.json'], []],
    [[map], ['kreisreform']],
    [['apps/portal/src/scripts/mieterschutz.ts'], ['mieterschutz']],
    [['apps/portal/src/scripts/dossier.ts'], ['dossiers']],
    [['apps/portal/src/scripts/holdings-navigator.ts'], ['beteiligungen']],
    [['apps/portal/src/scripts/line-marker.ts'], ['mieterschutz', 'dossiers']],
    [['apps/recht/src/scripts/shell.ts'], ['norm', 'werkzeuge']],
    [['apps/recht/src/styles/norm.css'], ['norm', 'werkzeuge', 'fassungen']],
    [[component + 'NormBody.astro'], ['norm', 'werkzeuge', 'fassungen']],
    [[component + 'NormOutlineGroup.astro'], ['norm', 'fassungen']],
    [[component + 'NormOutline.astro'], ['norm', 'fassungen']],
    [[component + 'NormOutlineSheet.astro'], ['norm', 'fassungen']],
    [['packages/shared/src/lib/portal/search-text.ts'], ['portal', 'portalsuche', 'rechtssuche']],
    [[budget], ['portal', 'haushalt']],
    [[budget, component + 'NormOutline.astro'], ['portal', 'haushalt', 'norm', 'fassungen']],
    [['apps/portal/src/components/portal/CardLight.astro'], []],
    [['apps/portal/src/components/portal/Photo.astro'], ['portal']],
    [['packages/shared/src/components/portal/CountUp.astro'], ['haushalt']],
    [[component + 'NormFundingLink.astro'], ['verzeichnisse']],
    [['apps/recht/src/styles/shell.css'], ['rechtssuche', 'norm', 'werkzeuge', 'fassungen', 'verzeichnisse', 'veroeffentlichungen']],
    [[map, search, 'tests/details/kreisreform.spec.ts'], ['kreisreform', 'rechtssuche']],
    [['tests/details/mieterschutz.spec.ts', search], ['mieterschutz', 'rechtssuche']],
    [['tests/helpers/browser.ts'], groupNames],
    [['tests/details/unbekannt.spec.ts', 'tests/details/norm.spec.ts'], groupNames],
    [['unbekannt/technik.ts'], groupNames],
  ]) assert.deepEqual(classify(paths).detailGroups, expected, paths.join());
});

test('Jede Fachspec wählt allein ihre Gruppe ohne Veröffentlichung oder D1-Abgleich', () => {
  const files = readdirSync(new URL('./details/', import.meta.url)).filter(file => file.endsWith('.spec.ts'));
  assert.deepEqual(files.sort(), groupNames.map(name => `${name}.spec.ts`).sort());
  for (const name of groupNames) {
    const scope = classify([`tests/details/${name}.spec.ts`]);
    assert.deepEqual(scope.detailGroups, [name]);
    assert.deepEqual(scope.uiTargets, [browserGroups[name].site]);
    assert.deepEqual(scope.buildTargets, scope.uiTargets);
    assert.deepEqual(scope.releaseTargets, []);
    assert.ok(!scope.runD1Check && !scope.runD1Sync && !scope.runFullCorpusSmoke);
  }
});

test('Kleiner echter Ausschnitt zählt Normen statt Dateien, große Änderungen laufen vollständig', () => {
  const files = Array.from({ length: LARGE_CORPUS_CHANGE_THRESHOLD }, (_, i) => 'content/normen/n' + i + '/meta.json');
  const handful = [files[0], './content/normen/n0/history.json', 'content/verkuendungen/blatt.json'];
  assert.deepEqual(changedNormSlugs(handful), ['n0']);
  assert.deepEqual(classify(handful).changedLaw, { slugs: ['n0'], publications: ['blatt'], deletedSlugs: [], deletedPublications: [] });
  assert.equal(classify(files.slice(1)).largeCorpusChange, false);
  assert.ok(classify(files).runFullCorpusSmoke);
  assert.deepEqual(classify(files).deployTargets, ['portal']);
  assert.ok(classify(files.map((_, i) => 'content/verkuendungen/a' + i + '.json')).runFullCorpusSmoke);
});

test('Der Sync unterscheidet Löschung, Umbenennung und eine fehlende Datei ohne Löschbeleg', () => {
  const old = 'content/normen/alt/meta.json';
  const issue = 'content/verkuendungen/blatt.json';
  for (const added of [[], ['neu']]) {
    const paths = [old, issue, ...added.map((slug) => 'content/normen/' + slug + '/meta.json')];
    const change = changedLawSelection(paths, ['alt', ...added], ['blatt'], new Set([old]));
    assert.deepEqual(change, { slugs: added, publications: ['blatt'], deletedSlugs: ['alt'], deletedPublications: [] });
    assert.ok(classify(paths).changedLaw.slugs.includes('alt'));
  }
  const previous = 'content/normen/alt/versions/v1.json';
  assert.deepEqual(changedLawSelection([previous, issue], ['alt'], ['blatt'], new Set([previous, issue])),
    { slugs: ['alt'], publications: [], deletedSlugs: [], deletedPublications: ['blatt'] });
});

test('Die Eingangsprüfung ersetzt weder fehlende noch weiter referenzierte Normen durch eine Hilfsnorm', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'rechtsdiff-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const issues = join(cwd, 'content/verkuendungen');
  mkdirSync(issues, { recursive: true });
  const run = (change) => spawnSync(process.execPath, ['--experimental-strip-types', resolve('scripts/check-changed-law.mjs')], {
    cwd, encoding: 'utf8', env: { ...process.env, CHANGED_LAW: JSON.stringify({ publications: [], slugs: [], ...change }) },
  });
  assert.match(run({ slugs: ['alt'] }).stderr, /Norm fehlt ohne Löschbeleg/u);
  const deletion = { deletedSlugs: ['alt'] };
  assert.equal(run(deletion).status, 0);
  writeFileSync(join(issues, 'blatt.json'), JSON.stringify({ entries: [{ normSlug: 'alt' }] }));
  assert.match(run(deletion).stderr, /verweist noch auf die entfernte Norm alt/u);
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

  for (const file of logicPaths) {
    const fallback = classify([file], { logicPaths: null });
    assert.ok(fallback.runD1Sync && fallback.runD1Check && fallback.runFullCorpusSmoke && !fallback.closureKnown, file);
  }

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
