import { access, readdir, readFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { parse } from 'parse5';
import { normalizeSiteTargets } from './lib/site-targets.mjs';
import { loadOnDemandRoutePatterns } from './lib/on-demand-routes.mjs';

const allSites = [
  {
    target: 'portal',
    name: 'Staatsportal',
    origin: new URL(process.env.PORTAL_SITE_URL ?? 'https://freistaat-ostdeutschland.de').origin,
    outputRoot: resolve(process.cwd(), 'apps/portal/dist/client'),
    // Zur Laufzeit vom Worker ausgelieferte Routen (prerender = false) liegen nicht im Build-Output.
    onDemandRoutes: await loadOnDemandRoutePatterns(resolve(process.cwd(), 'apps/portal/src/pages')),
  },
  {
    target: 'law',
    name: 'OstRecht',
    origin: new URL(process.env.LAW_SITE_URL ?? 'https://recht.freistaat-ostdeutschland.de').origin,
    outputRoot: resolve(process.cwd(), 'apps/recht/dist/client'),
    onDemandRoutes: await loadOnDemandRoutePatterns(resolve(process.cwd(), 'apps/recht/src/pages')),
  },
];

const selectedTargets = new Set(normalizeSiteTargets(process.env.SITE_TARGETS));
const sites = allSites.filter((site) => selectedTargets.has(site.target));

const sitesByOrigin = new Map(sites.map((site) => [site.origin, site]));
const problems = [];

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function collectHtmlFiles(directory, files = []) {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) await collectHtmlFiles(path, files);
    else if (entry.isFile() && entry.name.endsWith('.html')) files.push(path);
  }
  return files;
}

function resolveLink(href, sourceFile, sourceSite) {
  if (!href || /^(?:mailto:|tel:|data:|javascript:|#)/iu.test(href)) return undefined;

  if (/^(?:https?:)?\/\//iu.test(href)) {
    const url = new URL(href, sourceSite.origin);
    const targetSite = sitesByOrigin.get(url.origin);
    if (!targetSite) return undefined;
    if (targetSite.onDemandRoutes.some((pattern) => pattern.test(url.pathname))) return { onDemand: true };
    return { path: resolve(targetSite.outputRoot, `.${url.pathname}`) };
  }

  const pathname = href.replace(/[?#].*$/u, '');
  if (!pathname) return undefined;
  if (pathname.startsWith('/') && sourceSite.onDemandRoutes.some((pattern) => pattern.test(pathname))) {
    return { onDemand: true };
  }
  return {
    path: pathname.startsWith('/')
      ? resolve(sourceSite.outputRoot, `.${pathname}`)
      : resolve(dirname(sourceFile), pathname),
  };
}

function* references(html) {
  for (const match of html.matchAll(/(?:href|src)="([^"]+)"/giu)) yield match[1];
  // Auch die Varianten prüfen, die ein Browser erst bei hoher Pixeldichte lädt.
  for (const match of html.matchAll(/\bsrcset="([^"]+)"/giu)) {
    for (const candidate of match[1].split(',')) yield candidate.trim().split(/\s+/u)[0];
  }
}

function* sectionIds(node) {
  const id = node.attrs?.find(attr => attr.name === 'id');
  if (id) yield { id: id.value, focusable: node.attrs.some(attr => attr.name === 'tabindex' && attr.value === '-1') };
  for (const child of node.childNodes ?? []) yield* sectionIds(child);
}

// Die schnellen Rankingtests arbeiten mit Testdaten. Hier zählt, wohin der
// ausgelieferte Index führt und ob genau ein fokussierbares Sprungziel existiert.
async function checkPortalTargets(root) {
  const { rankEntries } = await import('../apps/portal/src/lib/search-ranking.ts');
  const { entries } = JSON.parse(await readFile(join(root, 'search-index.json'), 'utf8'));
  const questions = [
    ['Ich bin selbständig und werde krank', '/themen/gute-arbeit/#auswirkungen'],
    ['Wie komme ich von der POS zum Abitur?', '/themen/bildung-und-schule/schulsystem/#abschluesse-und-uebergaenge'],
    ['Ich habe den Bus verpasst', '/themen/oepnv-und-mobilitaet/#fahrgastrechte'],
    ['Zu welchem Bezirk gehöre ich?', '/kreisreform/#bezirk-suche'],
    ['Was ist der Unterschied zwischen Staatsrat und Staatssekretariat?', '/staatsregierung/#wer'],
    ['Bezirk', '/kreisreform/#bezirk-suche'],
    ['selbstständig krank', '/themen/gute-arbeit/#auswirkungen'],
    ['Abitur', '/themen/bildung-und-schule/schulsystem/#abschluesse-und-uebergaenge'],
    ['Was ändert sich an meiner Miete?', '/themen/wohnen-und-vergesellschaftung/#auswirkungen'],
    ['Staatssekretär', '/staatsregierung/mitglieder/#staatssekretaere'],
  ];
  for (const [question, href] of questions) {
    const actual = rankEntries(entries, [], question)[0]?.entry.url;
    if (actual !== href) problems.push(`Portalsuche „${question}“: ${actual} statt ${href}`);
  }
  const focusTargets = new Set(questions.map(([, href]) => href));
  for (const { url, targets } of entries) {
    if (!targets?.length) continue;
    const html = await readFile(join(root, url, 'index.html'), 'utf8');
    const ids = [...sectionIds(parse(html))];
    for (const { anchor } of targets) {
      const href = `${url}#${anchor}`;
      const matches = ids.filter(({ id }) => id === anchor);
      if (matches.length !== 1 || (focusTargets.has(href) && !matches[0].focusable)) {
        problems.push(`Portalsuche: Abschnitt fehlt, ist mehrdeutig oder nicht fokussierbar: ${href}`);
      }
    }
  }
}

let htmlCount = 0;
for (const site of sites) {
  if (site.target === 'portal') await checkPortalTargets(site.outputRoot);
  const htmlFiles = await collectHtmlFiles(site.outputRoot);
  htmlCount += htmlFiles.length;

  for (const file of htmlFiles) {
    const html = (await readFile(file, 'utf8')).replace(/<script\b[^>]*>[\s\S]*?<\/script>/giu, '');
    for (const href of references(html)) {
      const resolved = resolveLink(href, file, site);
      if (!resolved || resolved.onDemand) continue;

      const candidates = [resolved.path, `${resolved.path}.html`, join(resolved.path, 'index.html')];
      if (!(await Promise.all(candidates.map(exists))).some(Boolean)) {
        problems.push(`${site.name}/${relative(site.outputRoot, file)}: ${href}`);
      }
    }
  }
}

if (problems.length > 0) {
  console.error(`Defekte interne oder Cross-Site-Verweise (${problems.length}):\n${problems.join('\n')}`);
  process.exitCode = 1;
} else {
  console.log(`Linkprüfung für ${sites.map((site) => site.name).join(' und ')} erfolgreich (${htmlCount} HTML-Dateien einschließlich Cross-Site-Links).`);
}
