#!/usr/bin/env node

import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { readFileSync } from 'node:fs';
import { appendFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

import { browserGroups, groupForSpec, groupNames, groupsForPath } from './lib/browser-groups.mjs';
import { sourceCheckKey } from './ci-source-checks.mjs';
import { isProjectionLogicPath, SCHEMA_TRIGGER_PATTERN, scopeFromChangedPaths } from './lib/d1-sync-scope.mjs';

/**
 * Änderungsscope: bestimmt aus geänderten Pfaden, was gebaut, geprüft und veröffentlicht wird.
 *
 * `scope` remains the compact deployment-facing value used by the workflows.
 * Verification-only changes use `ci-only`; their checks are described by the
 * separate flags below and must never imply a production deployment.
 *
 * D1-Relevanz wird nicht aus Verzeichnissen geraten: Mit `logicPaths` (transitiver Code-Abschluss
 * der Projektion, scripts/lib/d1-projection-closure.mjs, im Workflow über die CLI berechnet)
 * zählt genau eine geänderte Datei dieses Abschlusses – oder das Schema – als Projektionscode.
 * Reine Darstellung in denselben Verzeichnissen (z. B. norms/diff-render.ts) löst weder D1-Sync
 * noch Vollbestand-Smoke aus. Ohne Abschluss (esbuild fehlt, unsicherer Abschluss) gilt
 * für mögliche Abhängigkeiten die vollständige Prüfung. CI gibt dann keinen D1-Lauf frei.
 *
 * Content-Pipeline-Skripte (Importer, Audits, Validatoren) werden aus package.json abgeleitet:
 * jedes Skript, das ein content:-, knowledge:-, holdings:-, norms:-, kreisreform:-, images:-
 * oder haushalt:-Kommando aufruft, verlangt die Content-Prüfung; Bibliotheken unter scripts/lib/
 * ebenfalls (konservativ). Ein Werkzeug, das kein npm-Skript aufruft, kann Build, Inhalte oder
 * Laufzeit nicht beeinflussen und braucht nur die Unit-Tests.
 */
export const CHANGE_SCOPES = ['docs-only', 'ci-only', 'portal', 'law', 'shared'];

const SITE_TARGETS = ['portal', 'law'];
const PACKAGE_SCRIPTS = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).scripts ?? {};
const CONTENT_PIPELINE_PREFIXES = ['content:', 'knowledge:', 'holdings:', 'norms:', 'kreisreform:', 'images:', 'haushalt:'];

/** Skripte, die ein npm-Kommando mit einem der Präfixe aufruft. */
export function scriptsReferencedBy(prefixes, scripts = PACKAGE_SCRIPTS) {
  const referenced = new Set();
  for (const [name, command] of Object.entries(scripts)) {
    if (!prefixes.some((prefix) => name.startsWith(prefix))) continue;
    for (const match of String(command).matchAll(/scripts\/[\w./-]+\.(?:mjs|ts|js)/gu)) referenced.add(match[0]);
  }
  return referenced;
}

export const CONTENT_PIPELINE_SCRIPTS = scriptsReferencedBy(CONTENT_PIPELINE_PREFIXES);

const RUNTIME_BUILD_SCRIPTS = new Set([
  'scripts/prepare-site-public.mjs',
  'scripts/stamp-build.mjs',
  'scripts/lib/cloudflare-config.mjs',
  'scripts/lib/cloudflare-output.mjs',
  'scripts/lib/build-commit.mjs',
  'scripts/lib/release-info.mjs',
  'scripts/lib/internal-knowledge.mjs',
]);

const UI_TEST_SUPPORT_SCRIPTS = new Set([
  'scripts/serve-site.mjs',
  'scripts/serve-law-worker.mjs',
  'scripts/lib/site-targets.mjs',
]);

const RELEASE_VALIDATOR_SCRIPTS = new Set([
  'scripts/check-deploy-assets.mjs',
  'scripts/check-links.mjs',
  'scripts/check-seo.mjs',
]);

const CI_ONLY_SCRIPTS = new Set([
  'scripts/classify-change-scope.mjs',
  'scripts/check-deployment.mjs',
  'scripts/check-docs.mjs',
  'scripts/d1-write-probe.mjs',
  'scripts/npm-audit-retry.mjs',
  'scripts/check-changed-law.mjs',
  'scripts/ci-source-checks.mjs',
]);

/**
 * Skripte der lokalen D1-Laufzeit (Seed, Verifikation, Worker-Start): eine Änderung wird
 * nur mit dem gesamten Rechtsbestand bewiesen, nicht mit dem Testfixture.
 */
const RUNTIME_CORPUS_SCRIPTS = new Set([
  'scripts/sync-recht-d1.mjs',
  'scripts/d1-projection-snapshot.mjs',
  'scripts/d1-runtime-seed.mjs',
  'scripts/serve-law-worker.mjs',
  'scripts/verify-recht-d1.mjs',
]);

/**
 * Ab dieser Zahl geänderter Normen gilt eine Bestandsänderung als umfangreich: der
 * Vollbestand-Smoke läuft dann zusätzlich zum Fixture, weil das Fixture eine so breite
 * Änderung nicht mehr repräsentativ abdeckt (Bulk-Import, Massenkorrektur).
 */
export const LARGE_CORPUS_CHANGE_THRESHOLD = 25;

function targets(...values) {
  const selected = new Set(values.flat(Infinity));
  return SITE_TARGETS.filter((target) => selected.has(target));
}

// Jede Datei trägt nur ihren tatsächlichen Bedarf bei. Prüfumfang und Release sind unabhängig.
function impact(reason, { deploy = [], build = deploy, check = [], ui = [], a11y = [], compat = [],
  content = false, editorial = false, knowledge = false, unit = true, corpus = false, full = false,
  d1 = false, documentation = false } = {}) {
  return { reason, deploy, build, check, ui, a11y, compat, content, editorial, knowledge, unit, corpus, full, d1, documentation };
}

// Diese Eingabefelder lesen ausschließlich die eigenen statischen Portalindizes.
const PORTAL_LOCAL_SEARCH = new Set([
  'apps/portal/src/scripts/kreisreform-search.ts',
  'apps/portal/src/scripts/haushalt-suche.ts',
]);

function application(sites, path, logicPaths) {
  const d1 = isD1ProjectionCodePath(path, logicPaths);
  const dependency = /(?:^|\/)package(?:-lock)?\.json$/u.test(path);
  const search = /(?:search|suche|autocomplete)/u.test(path);
  const full = isFullCorpusPath(path, logicPaths) || dependency || (search && !PORTAL_LOCAL_SEARCH.has(path));
  const interactive = /(?:\.astro|\.css)$|\/(?:scripts|components|layouts|styles)\//u.test(path);
  return impact(full ? 'Laufzeit, Suche oder Projektion' : 'Anwendung', {
    deploy: sites, check: sites, ui: sites, d1, full,
    content: dependency || d1 || path.startsWith('apps/portal/src/lib/haushalt/'),
    a11y: interactive || dependency || search ? sites : [],
    compat: interactive || dependency ? sites : [],
  });
}

function conservative(reason) {
  return impact(reason, { deploy: SITE_TARGETS, check: SITE_TARGETS, ui: SITE_TARGETS, a11y: SITE_TARGETS,
    compat: SITE_TARGETS, content: true, knowledge: true, d1: true, full: true });
}

/**
 * Rechtsdaten, die OstRecht zur Laufzeit aus der D1-Projektion liest. Eine
 * Änderung braucht Content-Prüfung und D1-Sync, aber kein OstRecht-Deployment;
 * das Staatsportal rendert aus denselben Dateien weiterhin statisch.
 */
function isLawContentPath(path) {
  return path.startsWith('content/normen/')
    || path.startsWith('content/verkuendungen/')
    // Das redaktionelle Stichwortregister ist eine Eingabe der Projektion (law_norm_keywords).
    || path === 'content/stichwortregister.json';
}

/**
 * Portalinhalte, die in die abgeleiteten D1-Daten einfließen (Themen- und
 * Presseempfehlungen der Normen).
 */
function isDerivedPortalContentPath(path) {
  return path.startsWith('content/themen/')
    || path.startsWith('content/presse/');
}

/**
 * Code, der die D1-Projektion bestimmt: genau der Code-Abschluss des Syncs (mit Schema); ohne
 * bekannten Abschluss die konservative Obermenge. Nach einer Änderung muss die Projektion neu
 * geschrieben oder ihre Äquivalenz nachgewiesen werden.
 */
export function isD1ProjectionCodePath(path, logicPaths = null) {
  return isProjectionLogicPath(path, logicPaths)
    || (!logicPaths && /^(?:(?:scripts|packages|apps)\/|package(?:-lock)?\.json$)/u.test(path));
}

/**
 * Laufzeitlogik von OstRecht, die keine Projektionslogik ist, aber gegen die Datenbank rechnet
 * (Kandidatenabfragen der Suche). Ihre Wirkung zeigt sich erst im Vollbestand.
 */
const LAW_RUNTIME_QUERY_PATHS = new Set(['packages/recht-search/src/search-query.ts']);

/**
 * Änderungen, deren Wirkung auf die OstRecht-Laufzeit nur mit dem gesamten Rechtsbestand
 * bewiesen werden kann (D1-Schema, Projektionscode, Runtime-Store und Routen mit
 * Datenbankzugriff, Kandidatenabfragen der Suche, Seed-Werkzeuge, Laufzeitkonfiguration und
 * Abhängigkeiten). Rein visuelle Änderungen (Komponenten, Layouts, Styles, Browserskripte,
 * Darstellungslogik außerhalb des Abschlusses, statische Hilfe- und Fehlerseite) genügen dem
 * Fixture.
 */
export function isFullCorpusPath(path, logicPaths = null) {
  if (SCHEMA_TRIGGER_PATTERN.test(path)) return true;
  if (RUNTIME_CORPUS_SCRIPTS.has(path) || path.startsWith('scripts/lib/d1-')) return true;
  if (path.startsWith('apps/recht/src/lib/runtime/') || path === 'apps/recht/src/middleware.ts') return true;
  if (path.startsWith('apps/recht/src/pages/')) {
    return !(path.startsWith('apps/recht/src/pages/hilfe/')
      || path === 'apps/recht/src/pages/404.astro'
      || path === 'apps/recht/src/pages/robots.txt.ts');
  }
  if (isD1ProjectionCodePath(path, logicPaths) || LAW_RUNTIME_QUERY_PATHS.has(path)) return true;
  return path === 'apps/recht/wrangler.jsonc'
    || path === 'apps/recht/cloudflare.config.ts'
    || path === 'scripts/lib/cloudflare-config.mjs'
    || path === 'scripts/lib/cloudflare-output.mjs'
    || path === 'apps/recht/astro.config.mjs'
    || path === 'apps/recht/package.json'
    || path === 'package-lock.json';
}

function isRootDocumentation(path) {
  return /^[^/]+\.md$/u.test(path) || path.startsWith('docs/');
}

function isLawRuntimePath(path) {
  return path.startsWith('apps/recht/')
    || path.startsWith('packages/recht-')
    || path.startsWith('public/assets/recht/');
}

function isPortalRuntimePath(path) {
  return path.startsWith('apps/portal/') || path.startsWith('packages/portal-');
}

function isSharedRuntimePath(path) {
  return path.startsWith('packages/')
    || RUNTIME_BUILD_SCRIPTS.has(path)
    || path === 'public/_headers'
    || path === 'public/favicon.ico'
    || path === 'public/favicon.svg'
    // These assets are copied into both app-local public directories.
    || path === 'public/images/ui/ost-flagge.png'
    || path === 'public/images/generated/ui/ost-flagge-480.webp'
    || path === 'public/images/social/recht-preview.png'
    || /^(?:package(?:-lock)?\.json|tsconfig[^/]*|astro\.config\.[^/]+)$/u.test(path);
}

function scriptImpact(path, logicPaths) {
  if (RUNTIME_BUILD_SCRIPTS.has(path)) return application(SITE_TARGETS, path, logicPaths);
  if (isD1ProjectionCodePath(path, logicPaths)) return impact('D1-Projektion', { content: true, d1: true, full: true });
  if (isFullCorpusPath(path, logicPaths)) return impact('D1-Werkzeuge', { full: true });
  if (UI_TEST_SUPPORT_SCRIPTS.has(path)) return impact('Testserver', { ui: SITE_TARGETS });
  if (RELEASE_VALIDATOR_SCRIPTS.has(path)) return impact('Buildprüfung', { build: SITE_TARGETS });
  if (CI_ONLY_SCRIPTS.has(path)) return impact('CI');
  if (/^scripts\/(?:lib\/(?:.*parser|consolidation-|publication-pdf)|import-normen|consolidate-norms)/u.test(path)) {
    return impact('Parser oder Konsolidierung', { content: true, full: true });
  }
  return impact('Werkzeuge', { content: CONTENT_PIPELINE_SCRIPTS.has(path) || path.startsWith('scripts/lib/') });
}

// Nur Änderungen an diesen internen Einstiegen können den Laufzeitvertrag des Root-Manifests
// unverändert lassen. Andere Felder und gemeinsam benutzte Lockfile-Einträge werden vollständig verglichen.
const internalCommands = new Set(['knowledge:query', 'knowledge:mcp', 'content:impact', 'docs:diagram', 'norms:preview']);
const privatePackages = new Set(['@ostrecht/knowledge-query', '@modelcontextprotocol/server', '@modelcontextprotocol/core']);

export function internalManifestChange(path, before, after) {
  function publicPart(value) {
    const copy = structuredClone(value);
    if (path === 'package.json') {
      for (const name of internalCommands) delete copy.scripts?.[name];
    } else if (path === 'package-lock.json' && copy.packages) {
      for (const key of Object.keys(copy.packages)) {
        if (key === 'packages/knowledge-query' || key.startsWith('packages/knowledge-query/node_modules/')
            || (key.startsWith('node_modules/') && privatePackages.has(key.slice('node_modules/'.length)))) delete copy.packages[key];
      }
      for (const entry of Object.values(copy.packages)) {
        for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
          if (Object.keys(entry[field] ?? {}).some((name) => privatePackages.has(name))) return null;
        }
      }
    } else return null;
    return copy;
  }
  const a = publicPart(before);
  const b = publicPart(after);
  return a !== null && b !== null && isDeepStrictEqual(a, b);
}

// Nur neue, rein deklarative Einträge. Der Importer wird dazu nicht ausgeführt.
// Ohne verfügbaren Parser aus dem Astro-Werkzeugbestand greift der volle Prüfweg.
export function addedPublicationData(before, after) {
  const { parse } = createRequire(import.meta.url)('@babel/parser');
  function split(source) {
    const declaration = parse(source, { sourceType: 'module' }).program.body
      .find((node) => node.type === 'VariableDeclaration' && node.declarations[0].id.name === 'NEW_PUBLICATION_CONFIG');
    const config = declaration?.declarations[0].init;
    if (config?.type !== 'ObjectExpression') return null;
    return { outside: [source.slice(0, config.start), source.slice(config.end)], entries: config.properties };
  }
  const property = (item) => item.type === 'ObjectProperty' && !item.computed && !item.shorthand;
  const literal = (node) => node && (['StringLiteral', 'NumericLiteral', 'BooleanLiteral', 'NullLiteral'].includes(node.type)
    || (node.type === 'ArrayExpression' && node.elements.every(literal))
    || (node.type === 'ObjectExpression' && node.properties.every((p) => property(p) && literal(p.value))));
  const left = split(before);
  const right = split(after);
  if (!left || !right || !isDeepStrictEqual(left.outside, right.outside) || left.entries.length >= right.entries.length) return false;
  const seen = new Set();
  let index = 0;
  for (const entry of right.entries) {
    if (!property(entry) || entry.key.type !== 'StringLiteral' || seen.has(entry.key.value)) return false;
    seen.add(entry.key.value);
    const old = left.entries[index];
    if (old && before.slice(old.start, old.end) === after.slice(entry.start, entry.end)) index++;
    else if (!literal(entry.value) || entry.value.type !== 'ArrayExpression') return false;
  }
  return index === left.entries.length;
}

function comparedImpact(file, base, head) {
  if (![base, head].every((sha) => typeof sha === 'string' && /^[a-f0-9]{40}$/u.test(sha))) return;
  const read = (ref) => execFileSync('git', ['show', ref + ':' + file], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  try {
    if (file === 'scripts/import-normen.mjs') {
      if (addedPublicationData(read(base), read(head))) return impact('Neue Eintragsdaten', { content: true });
      return;
    }
    const before = JSON.parse(read(base));
    const after = JSON.parse(read(head));
    if (file === 'packages/shared/src/config/editorial.json') {
      const dateOnly = (config) => Object.keys(config).length === 1 && /^\d{4}-\d\d-\d\d$/u.test(config.referenceDate)
        && new Date(config.referenceDate).toISOString().slice(0, 10) === config.referenceDate;
      // Auch ohne geänderte Normdateien können Fassungen, Indizes und Freigaben wechseln.
      if (dateOnly(before) && dateOnly(after)) return impact('Stichtag und zeitliche Rechtswirkung', {
        deploy: SITE_TARGETS, content: true, knowledge: true, d1: true, full: true, ui: SITE_TARGETS,
      });
    } else if (internalManifestChange(file, before, after)) {
      return impact('Interne npm-Einstiege', { knowledge: true });
    } else if (file === 'package.json') {
      const editorial = before.scripts['content:portal'] !== after.scripts['content:portal'];
      for (const config of [before, after]) {
        for (const key of Object.keys(config.scripts)) if (key.startsWith('test:') || key === 'content:portal') delete config.scripts[key];
      }
      if (isDeepStrictEqual(before, after)) return impact('Nur Prüfbefehle', { editorial, ui: SITE_TARGETS, a11y: SITE_TARGETS, compat: SITE_TARGETS });
    }
  } catch {
    // Fehlende oder nicht lesbare Stände gelten als Codeänderung.
  }
}

function pathImpact(path, logicPaths = null, base, head) {
  if (isRootDocumentation(path)) return impact('Dokumentation', { documentation: true, unit: false });
  if (path.startsWith('knowledge/')) return impact('Wissenshub', { knowledge: true, unit: false });
  if (path.startsWith('packages/knowledge-query/')) return impact('Wissensabfrage', { knowledge: true });
  if (logicPaths && ['scripts/import-normen.mjs', 'package.json', 'package-lock.json', 'packages/shared/src/config/editorial.json'].includes(path)) {
    const compared = comparedImpact(path, base, head);
    if (compared && (compared.d1 || !isD1ProjectionCodePath(path, logicPaths))) return compared;
  }

  if (isLawContentPath(path)) return impact('Rechtsbestand und Portalindex', { deploy: ['portal'], content: true, d1: true, unit: false });
  if (path === 'public/_redirects') return impact('Weiterleitungen von OstRecht', { deploy: ['law'], unit: false });
  if (path.startsWith('public/assets/recht/')) return impact('Rechtsdownload', { deploy: ['law'], content: true, unit: false });
  if (SCHEMA_TRIGGER_PATTERN.test(path)) return impact('D1-Schema, manuelle Migration', { content: true, full: true });
  if (path.startsWith('content/haushalt/') || path.startsWith('data/haushalt/')) {
    // prepare-site-public kopiert die Beilagen aus diesem Verzeichnis. Auch entfernte Pfade zählen.
    const lawAsset = /^content\/haushalt\/2027-2028\/verkuendung(?:\.json|\/.+\.pdf)$/u.test(path);
    return impact('Haushaltsfreigabe', { deploy: lawAsset ? SITE_TARGETS : ['portal'], content: true, ui: ['portal'] });
  }
  if (/^content\/(?:dashboard|freistaat|gesetzgebung|kampagnen|organisation|portal|presse|regierung|ressorts|service|themen)\//u.test(path)) {
    return impact('Redaktion', { deploy: ['portal'], editorial: true, unit: false, d1: isDerivedPortalContentPath(path) });
  }
  if (path === 'data/responsive-images.json') return impact('Bildnachweise', { editorial: true, unit: false });
  if (path.startsWith('public/images/')) return impact('Bild', {
    deploy: isSharedRuntimePath(path) ? SITE_TARGETS : ['portal'], editorial: true, unit: false,
  });
  if (isLawRuntimePath(path)) return application(['law'], path, logicPaths);
  if (isPortalRuntimePath(path)) return application(['portal'], path, logicPaths);
  if (isSharedRuntimePath(path)) return application(SITE_TARGETS, path, logicPaths);
  if (path.startsWith('public/')) return impact('Portalanlage', { deploy: ['portal'], editorial: true, unit: false });
  if (path === 'tests/helpers/fixture-corpus.ts' || path === 'scripts/lib/runtime-fixture.mjs' || path === 'data/recht/runtime-fixture.json') {
    return impact('Testbestand', { ui: SITE_TARGETS, a11y: SITE_TARGETS, corpus: true });
  }
  if (path === 'tests/accessibility.spec.ts') return impact('Barrierefreiheit', { a11y: SITE_TARGETS });
  const spec = groupForSpec(path);
  if (spec) {
    const { site } = browserGroups[spec];
    return impact('Fachtest', { ui: [site], compat: [site] });
  }
  if (path === 'scripts/lib/browser-groups.mjs' || /^playwright[^/]*\.ts$|^tests\/(?:.*\.spec\.ts|helpers\/.*\.ts)$/u.test(path)) {
    return impact('Browsertests', { ui: SITE_TARGETS, compat: SITE_TARGETS,
      a11y: path.startsWith('playwright') ? SITE_TARGETS : [], corpus: path.startsWith('tests/helpers/') });
  }
  if (path.startsWith('tests/')) return impact('Tests', { corpus: /^tests\/(?:corpus|fixtures|helpers)\//u.test(path) });
  if (path.startsWith('scripts/')) return scriptImpact(path, logicPaths);
  if (path.startsWith('.github/') || /^(?:mise\.toml|\.editorconfig|\.gitattributes|\.gitignore|\.npmrc)$/u.test(path)) return impact('CI');
  if (/^(Gesetze|data\/recht|context)\//u.test(path)) return impact('Quellprüfung', { content: true, unit: false });
  if (path.startsWith('temp-neu/')) return impact('Eingang');
  return conservative('Unbekannter Pfad, umfassende Prüfung');
}

function scopeForTargets(runtimeTargets, documentation = false) {
  if (runtimeTargets.length === 2) return 'shared';
  if (runtimeTargets[0] === 'portal') return 'portal';
  if (runtimeTargets[0] === 'law') return 'law';
  return documentation ? 'docs-only' : 'ci-only';
}

/** Zahl der Normen, deren Verzeichnis unter content/normen berührt ist. */
export function changedNormSlugs(paths) {
  const slugs = new Set();
  for (const path of paths) {
    const match = normalizeChangedPath(path).match(/^content\/normen\/([^/]+)\//u);
    if (match) slugs.add(match[1]);
  }
  return [...slugs].sort();
}

// Nur der vollständige Checkout in classify hat beide Git-Bäume. Eine fehlende
// Quelle darf der nachfolgende flache Checkout nicht selbst als Löschung deuten.
export function changedLawSelection(paths, slugs, publications, removed) {
  const relevant = paths.filter((path) => /^content\/(?:normen|verkuendungen)\//u.test(path));
  const scope = scopeFromChangedPaths(relevant, {
    existingSlugs: new Set(slugs.filter((slug) => !removed.has(`content/normen/${slug}/meta.json`))),
    existingPublications: new Set(publications.filter((slug) => !removed.has(`content/verkuendungen/${slug}.json`))),
  });
  if (scope.mode !== 'incremental') throw new Error('Ungeklärter Rechtsdiff: ' + scope.reasons.join(', '));
  return { slugs: scope.slugs, publications: scope.publicationSlugs,
    deletedSlugs: scope.deletedSlugs, deletedPublications: scope.deletedPublications };
}

function resultFor(impacts, paths, { closureKnown = true, base, head } = {}) {
  const sites = (key) => targets(impacts.map((item) => item[key]));
  const any = (key) => impacts.some((item) => item[key]);
  const deployTargets = sites('deploy');
  const slugs = changedNormSlugs(paths);
  const publications = paths.flatMap((path) => path.match(/^content\/verkuendungen\/([^/]+)\.json$/u)?.slice(1) ?? []);
  const largeCorpusChange = Math.max(slugs.length, publications.length) >= LARGE_CORPUS_CHANGE_THRESHOLD;
  const runFullCorpusSmoke = any('full') || largeCorpusChange;
  const schema = paths.some((path) => SCHEMA_TRIGGER_PATTERN.test(path));
  const runD1Check = schema || any('d1');
  let changedLaw = null;
  if (!runFullCorpusSmoke && (slugs.length || publications.length)) {
    const removed = [base, head].every((ref) => /^[0-9a-f]{40}$/u.test(ref)) ? execFileSync('git', ['diff', '--no-renames', '--diff-filter=D', '--name-only', '-z',
      base, head, '--', 'content/normen', 'content/verkuendungen'], { encoding: 'utf8' }).split('\0') : [];
    changedLaw = changedLawSelection(paths, slugs, publications, new Set(removed));
  }
  const corpusWorker = runFullCorpusSmoke ? ['law'] : [];
  const uiTargets = sites('ui');
  // Erst je Pfad auf seine Anwendung begrenzen, dann vereinigen. Kein Kreuzprodukt im Misch-Diff.
  const selected = new Set(impacts.flatMap((item, index) => groupsForPath(paths[index] ?? '', item.ui)));
  const detailGroups = groupNames.filter((name) => selected.has(name));
  const a11yTargets = sites('a11y');
  const scope = scopeForTargets(deployTargets, impacts.every((item) => item.documentation));
  const reasons = [...new Set(impacts.map((item) => item.reason))];
  if (largeCorpusChange) reasons.push('Umfangreiche Bestandsänderung');
  if (!closureKnown) reasons.push('Code-Abschluss unbekannt, konservative D1-Auswahl');
  return {
    scope, paths, reasons, closureKnown,
    targets: deployTargets, deployTargets,
    deployPortal: deployTargets.includes('portal'),
    deployLaw: deployTargets.includes('law'),
    buildTargets: targets(sites('build'), uiTargets, a11yTargets, corpusWorker),
    releaseTargets: targets(deployTargets, runD1Check || deployTargets.length ? corpusWorker : []),
    uiTargets, a11yTargets, compatTargets: sites('compat'), detailGroups,
    checkPortal: sites('check').includes('portal'),
    checkLaw: sites('check').includes('law'),
    runContentCheck: any('content') || any('editorial'),
    editorialOnly: any('editorial') && !any('content'),
    runKnowledgeCheck: any('knowledge'),
    runUnitTests: any('unit'),
    runCorpusTests: any('corpus') || runFullCorpusSmoke,
    runD1Check,
    runD1Sync: runD1Check && !schema,
    runUiSmoke: uiTargets.length > 0,
    runFullCorpusSmoke, largeCorpusChange,
    changedLaw,
  };
}

export function normalizeChangedPath(value) {
  return String(value ?? '').trim().replaceAll('\\', '/').replace(/^\.\//u, '');
}

export function classifyChangedPath(value, { logicPaths = null } = {}) {
  const path = normalizeChangedPath(value);
  const impact = pathImpact(path, logicPaths);
  return scopeForTargets(impact.deploy, impact.documentation);
}

/**
 * @param {string[]} values geänderte Pfade
 * @param {{ logicPaths?: Set<string> | null }} options Code-Abschluss der Projektion (null = unbekannt, fail-closed Obermenge)
 */
export function classifyChangeScope(values = [], { logicPaths = null, base, head } = {}) {
  const paths = values.map(normalizeChangedPath).filter(Boolean);
  const impacts = paths.length ? paths.map((path) => pathImpact(path, logicPaths, base, head))
    : [conservative('Keine verlässliche Änderungsliste')];
  return resultFor(impacts, paths, { closureKnown: Boolean(logicPaths), base, head });
}

/**
 * Code-Abschluss der Projektion für die CLI: Arbeitsbaum (bzw. --closure-ref <Ref>); bei jedem
 * Problem null (konservative Obermenge) mit Hinweis auf stderr.
 */
export async function resolveLogicPaths({ ref = null, root = process.cwd() } = {}) {
  try {
    const { projectionClosure } = await import('./lib/d1-projection-closure.mjs');
    const closure = await projectionClosure({ root, ref });
    if (closure.uncertain) {
      console.error(`Code-Abschluss der Projektion unsicher (${closure.reasons.join('; ')}); D1-Relevanz über die konservative Obermenge.`);
      return null;
    }
    return new Set(closure.files);
  } catch (error) {
    console.error(`Code-Abschluss der Projektion nicht bestimmbar (${error instanceof Error ? error.message : String(error)}); D1-Relevanz über die konservative Obermenge.`);
    return null;
  }
}

export function classifyManualDeploy(target = 'both') {
  const runtimeTargets = target === 'portal'
    ? ['portal']
    : target === 'law'
      ? ['law']
      : target === 'both'
        ? SITE_TARGETS
        : null;
  if (!runtimeTargets) {
    throw new Error('Manuelles Ziel muss portal, law oder both sein.');
  }
  return resultFor([impact('Manuelle Freigabe', { deploy: runtimeTargets, check: runtimeTargets,
    ui: runtimeTargets, content: true, full: runtimeTargets.includes('law') })], []);
}

function argumentValue(args, name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

async function readInput(args) {
  if (args.includes('--stdin')) {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    const input = Buffer.concat(chunks).toString('utf8');
    return input.includes('\0') ? input.split('\0') : input.split(/\r?\n/u);
  }
  const outputIndex = args.indexOf('--github-output');
  const manualTargetIndex = args.indexOf('--manual-target');
  const closureRefIndex = args.indexOf('--closure-ref');
  return args.filter((arg, index) => {
    if (arg.startsWith('--')) return false;
    return (outputIndex < 0 || index !== outputIndex + 1)
      && (manualTargetIndex < 0 || index !== manualTargetIndex + 1)
      && (closureRefIndex < 0 || index !== closureRefIndex + 1);
  });
}

async function main() {
  const args = process.argv.slice(2);
  const manualTarget = argumentValue(args, '--manual-target') ?? (args.includes('--manual') ? 'both' : undefined);
  // --no-closure: bewusst ohne Abschluss (konservativ); --closure-ref <Ref>: Abschluss eines Refs statt des Arbeitsbaums.
  const logicPaths = manualTarget || args.includes('--no-closure') ? null : await resolveLogicPaths({ ref: argumentValue(args, '--closure-ref') ?? null });
  const result = manualTarget
    ? classifyManualDeploy(manualTarget)
    : classifyChangeScope(await readInput(args), { logicPaths, base: process.env.SCOPE_BASE, head: process.env.SCOPE_HEAD });
  const outputPath = argumentValue(args, '--github-output') ?? process.env.GITHUB_OUTPUT;
  if (outputPath) {
    if (!result.closureKnown && result.runD1Check) {
      throw new Error('D1-Prüfung erforderlich, aber die Projektionsabhängigkeiten sind unbekannt. Keine Freigabe ohne sicheren Code-Abschluss.');
    }
    const base = process.env.SCOPE_BASE;
    const tree = base ? execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { encoding: 'utf8' }).trim() : '';
    const lines = [
      `source_check_key=${sourceCheckKey(base, tree, result)}`,
      `scope=${result.scope}`,
      `deploy_portal=${result.deployPortal}`,
      `deploy_law=${result.deployLaw}`,
      `deploy_targets=${result.deployTargets.join(',')}`,
      `check_portal=${result.checkPortal}`,
      `check_law=${result.checkLaw}`,
      `build_targets=${result.buildTargets.join(',')}`,
      `ui_targets=${result.uiTargets.join(',')}`,
      `run_content_check=${result.runContentCheck}`,
      `run_knowledge_check=${result.runKnowledgeCheck}`,
      `run_unit_tests=${result.runUnitTests}`,
      `run_corpus_tests=${result.runCorpusTests}`,
      `run_d1_check=${result.runD1Check}`,
      `run_d1_sync=${result.runD1Sync}`,
      `run_ui_smoke=${result.runUiSmoke}`,
      `release_targets=${result.releaseTargets.join(',')}`,
      `a11y_targets=${result.a11yTargets.join(',')}`,
      `compat_targets=${result.compatTargets.join(',')}`,
      `detail_groups=${result.detailGroups.join(',')}`,
      // Beispielsweise kann nur das Portal Kompatibilität brauchen, aber nur OstRecht Fachfälle.
      `compat_groups=${result.detailGroups.filter(name => result.compatTargets.includes(browserGroups[name].site)).join(',') || 'core-only'}`,
      `editorial_only=${result.editorialOnly}`,
      `changed_law=${result.changedLaw ? JSON.stringify(result.changedLaw) : ''}`,
      `run_full_corpus_smoke=${result.runFullCorpusSmoke}`,
    ];
    await appendFile(outputPath, `${lines.join('\n')}\n`, 'utf8');
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    const sites = (selected) => selected.map((site) => site === 'portal' ? 'Staatsportal' : 'OstRecht').join(', ') || '–';
    const enabled = (value) => value ? 'ja' : 'nein';
    const lines = [
      '## Änderungswirkung', '', '| Prüfung | Umfang |', '| --- | --- |',
      `| Geänderte Pfade | ${result.paths.length} |`, `| Deployment | ${sites(result.deployTargets)} |`,
      `| Build | ${sites(result.buildTargets)} |`, `| UI-Smokes | ${sites(result.uiTargets)} |`,
      `| Content / Wissenshub | ${enabled(result.runContentCheck)} / ${enabled(result.runKnowledgeCheck)} |`,
      `| Unit- / Korpustests | ${enabled(result.runUnitTests)} / ${enabled(result.runCorpusTests)} |`,
      `| D1-Fernprüfung | ${result.runD1Check && !result.runD1Sync ? 'Nur abgeschlossene Zielprojektion' : enabled(result.runD1Check)} |`,
      `| D1-Sync / Vollbestand-Smoke | ${enabled(result.runD1Sync)} / ${enabled(result.runFullCorpusSmoke)} |`,
      `| Barrierefreiheit | ${sites(result.a11yTargets)} |`,
      `| Firefox und WebKit | ${sites(result.compatTargets)} |`,
      `| Fachgruppen | ${result.detailGroups.join(', ') || '–'} |`,
      `| Gezielte Rechtsprojektion | ${enabled(result.changedLaw)} |`,
      '', result.reasons.join(' · '),
    ];
    await appendFile(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n', 'utf8');
  }
  console.log(JSON.stringify(result));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
