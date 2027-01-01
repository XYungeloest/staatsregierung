import { readFileSync } from 'node:fs';

import { expect, type APIRequestContext } from '@playwright/test';
import { getCurrentVersion, loadNorm } from '../../packages/shared/src/lib/norms/loader.ts';
import type { NormRecord, NormVersion } from '../../packages/shared/src/lib/norms/schema.ts';
import { buildFixtureNorms } from './fixture-corpus.ts';

/**
 * Laufzeitdaten des gebauten OstRecht-Workers für Browser- und Barrierefreiheitstests: die Tests
 * leiten Slugs, Titel und Filterwerte aus der Kandidaten-API, den Vorschlägen und dem
 * Verkündungsindex ab, statt konkrete Normen fest zu verdrahten. Sie laufen damit unverändert
 * gegen das Testfixture und den Vollbestand; eine redaktionelle Umbenennung bricht keinen Test.
 * Strukturelle Rollen, die keine API liefert (Tabelle im Normtext, Portalbezüge, Verfassung,
 * reiner Hinweis), Fassungskennungen für feste Vergleichsadressen, Verkündungsrollen und Suchwörter
 * stehen im Manifest des synthetischen Fixtures (data/recht/runtime-fixture.json, erzeugt aus
 * tests/helpers/fixture-corpus.ts): `roles`, `versions`, `publications`, `search`.
 */
/** Herkunft des lokalen OstRecht-Workers; OSTRECHT_LAW_PORT hält parallele Arbeitsbäume auseinander. */
export const LAW_ORIGIN = `http://127.0.0.1:${process.env.OSTRECHT_LAW_PORT ?? '4322'}`;
export const lawUrl = (path: string): string => new URL(path, LAW_ORIGIN).toString();

/** Ein Treffer der Such-API: eine Vorschrift mit ihrer bestbewerteten Fassung. */
export interface ApiDocument {
  slug: string;
  versionId: string;
  url: string;
  currentUrl: string;
  isCurrent: boolean;
  versionKind: 'current' | 'historical' | 'future' | 'unknown-effective' | string;
  isAmendment: boolean;
  origin: 'ostdeutsch-original' | 'inherited-unchanged' | 'inherited-amended' | 'origin-unresolved' | string;
  title: string;
  shortTitle: string;
  abbr: string;
  type: string;
  typeLabel: string;
  status: string;
  citation: string;
  publication: string;
  publicationSlug?: string;
  publicationTitle?: string;
  publicationIssue?: string;
  publicationSource?: string;
  ministry: string;
  validFrom: string;
  validTo: string | null;
  lastChangeDate?: string;
  matchKind: string;
  matchLabel: string;
  snippet: string;
  unitLabel?: string;
  unitAnchor?: string;
  otherVersions: Array<{ versionId: string; versionKind: string; validFrom: string; validTo: string | null; url: string; matchLabel: string }>;
}

export interface ApiPayload {
  total: number;
  offset: number;
  limit: number;
  hits: ApiDocument[];
  facets?: Record<string, Record<string, number>>;
  publicationDirectHit?: { slug: string; url: string; designation: string; title: string };
  query: { origins: string[]; [key: string]: unknown };
}

export interface Suggestion {
  slug: string;
  url: string;
  title: string;
  shortTitle: string;
  abbr: string;
  aliases: string[];
  typeLabel: string;
}

/** Redaktioneller Stichtag aus packages/shared/src/config/editorial.json (derselbe wie im Build). */
export function editorialReferenceDate(): string {
  const editorial = JSON.parse(readFileSync(new URL('../../packages/shared/src/config/editorial.json', import.meta.url), 'utf8')) as { referenceDate: string };
  return editorial.referenceDate;
}

const CONNECTION_LOST = /ECONNREFUSED|ECONNRESET|ERR_CONNECTION_REFUSED|ERR_EMPTY_RESPONSE|ERR_CONNECTION_RESET|socket hang up/u;

/**
 * Der lokale OstRecht-Worker (wrangler dev) startet sich nach einer vom Browser abgebrochenen
 * Antwort neu (scripts/serve-law-worker.mjs); ein Aufruf, der genau in dieses Fenster fällt, wartet
 * auf die Rückkehr des Workers und wird einmal wiederholt. Fachliche Fehler werden nicht wiederholt.
 */
export async function withWorkerRecovery<T>(request: APIRequestContext, action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if (!CONNECTION_LOST.test(error instanceof Error ? error.message : String(error))) throw error;
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      const probe = await request.get(lawUrl('/hilfe/'), { timeout: 5000 }).catch(() => null);
      if (probe?.ok()) return await action();
    }
    throw error;
  }
}

/** Eine Trefferseite der Such-API; die Testhelfer holen bis zu hundert Treffer auf einmal. */
export async function searchApi(request: APIRequestContext, query = '', limit = 100): Promise<ApiPayload> {
  const separator = query.startsWith('?') ? '&' : '?';
  return withWorkerRecovery(request, async () => {
    const response = await request.get(lawUrl(`/api/suche.json${query}${separator}limit=${limit}`));
    expect(response.ok(), `/api/suche.json${query}`).toBe(true);
    const payload = await response.json() as ApiPayload;
    expect(Array.isArray(payload.hits), `/api/suche.json${query}: hits`).toBe(true);
    return payload;
  });
}

export async function suggestions(request: APIRequestContext): Promise<Suggestion[]> {
  return withWorkerRecovery(request, async () => {
    const response = await request.get(lawUrl('/search-suggestions.json'));
    expect(response.ok()).toBe(true);
    return ((await response.json()) as { suggestions: Suggestion[] }).suggestions;
  });
}

export async function publicationIndex(request: APIRequestContext): Promise<{ latestPublication: { slug: string; date: string; publication: string; year: number; issue: string; label: string } | null; publications: Array<{ slug: string; date: string; label: string; aliases: string[]; issue: string; publication: string; entries: Array<{ normSlug?: string; textSections?: { id: string }[] }> }> }> {
  return withWorkerRecovery(request, async () => {
    const response = await request.get(lawUrl('/verkuendungen/index.json'));
    expect(response.ok()).toBe(true);
    return await response.json();
  });
}

/** Geltende Vorschriften (eine je Norm) in der Reihenfolge der Such-API (jüngstes Rechtsereignis zuerst). */
export async function currentDocuments(request: APIRequestContext, query = ''): Promise<ApiDocument[]> {
  const payload = await searchApi(request, `?versionScope=current${query}`);
  return payload.hits.filter((hit) => hit.isCurrent);
}

/** Erst die Fassung aus den Quelldaten auswählen. Die Leseseite ist das Prüfobjekt. */
export async function normSample<T>(request: APIRequestContext, role: string, query: string,
  select: (version: NormVersion, norm: NormRecord) => T | undefined): Promise<T> {
  const fixture = process.env.OSTRECHT_D1_FIXTURE ? buildFixtureNorms() : undefined;
  const slugs = fixture ? [fixtureRole(role)] : (await currentDocuments(request, query)).map(hit => hit.slug);
  for (const slug of slugs) {
    const norm = fixture ? fixture.find(entry => entry.meta.slug === slug) : await loadNorm(slug);
    if (!norm) throw new Error(`Norm der Fixture-Rolle „${role}“ fehlt: ${slug}`);
    const sample = select(getCurrentVersion(norm), norm);
    if (sample !== undefined) return sample;
  }
  throw new Error(`Keine geeignete Fassung für „${role}“ in den Quelldaten`);
}

/** Norm mit mindestens zwei gespeicherten Fassungen, darunter eine geltende und eine historische. */
export async function multiVersionNorm(request: APIRequestContext, {
  oldestHistorical = false, withUnits = false,
}: { oldestHistorical?: boolean; withUnits?: boolean } = {}): Promise<{ slug: string; current: ApiDocument; historical: ApiDocument }> {
  // Auch eine Richtlinie mit reiner Listengliederung kann die jüngste Folgefassung
  // sein. Für Werkzeuge an Paragraphen und Artikeln gezielt ein Gesetz auswählen.
  const payload = await searchApi(request, '?versionScope=all&includeAmendments=1' + (withUnits ? '&type=gesetz' : ''));
  for (const hit of payload.hits) {
    // Die weiteren passenden Fassungen einer Vorschrift stehen am Treffer selbst.
    const versions = [{ versionId: hit.versionId, versionKind: hit.versionKind, validFrom: hit.validFrom, validTo: hit.validTo, url: hit.url }, ...hit.otherVersions];
    const current = versions.find((version) => version.versionKind === 'current');
    const historicalVersions = versions.filter((version) => version.versionKind === 'historical');
    const historical = oldestHistorical
      ? historicalVersions.sort((a, b) => a.validFrom.localeCompare(b.validFrom))[0]
      : historicalVersions[0];
    if (!current || !historical) continue;
    return {
      slug: hit.slug,
      current: { ...hit, ...current },
      historical: { ...hit, ...historical, isCurrent: false },
    };
  }
  throw new Error('Kein Treffer mit geltender und historischer Fassung in der Such-API');
}

/** Erste geltende Norm der gewünschten Rechtsherkunft. */
export async function currentNormOfOrigin(request: APIRequestContext, origin: string): Promise<ApiDocument> {
  const [document] = await currentDocuments(request, `&origin=${origin}`);
  expect(document, `geltende Norm mit Herkunft ${origin}`).toBeTruthy();
  return document;
}

/**
 * Geltende Norm mit gegliedertem Vorschriftentext: Bekanntmachungen und Erlasse tragen oft nur
 * Absätze und Listen und damit keine Normeinheiten. Wer Überschriftenfolgen im Normtext prüft,
 * braucht eine Vorschrift mit Paragrafen oder Artikeln; die Normart liefert sie zuverlässig.
 */
export async function currentStructuredNormOfOrigin(request: APIRequestContext, origin: string): Promise<ApiDocument> {
  for (const type of ['gesetz', 'verordnung', 'verwaltungsvorschrift']) {
    const [document] = await currentDocuments(request, `&origin=${origin}&type=${type}`);
    if (document) return document;
  }
  throw new Error(`Keine geltende gegliederte Norm mit Herkunft ${origin} in der Such-API`);
}

/** Ein Wort aus einem Titel, das als Suchbegriff taugt (mindestens fünf Buchstaben, kein Funktionswort). */
export function searchWordOf(title: string): string {
  const word = title.split(/[\s,;:()/–-]+/u).find((token) => /^\p{L}{5,}$/u.test(token) && !/^(?:Gesetz|Verordnung|Freistaat|Ostdeutschland|Ostdeutsche[nrs]?|Sächsische[nrs]?|Änderung|Freistaates|Staatsministeriums|Staatsregierung|Verwaltungsvorschrift|Bekanntmachung)$/u.test(token));
  if (!word) throw new Error(`Kein Suchwort im Titel „${title}“`);
  return word;
}

interface FixtureManifest {
  $schema?: string;
  source?: string;
  roles?: Record<string, string[]>;
  versions?: Record<string, Record<string, string>>;
  publications?: Record<string, string[]>;
  search?: Record<string, string>;
  /** Frühere Form (Slug-Liste realer Normen mit optionalen Rollen je Eintrag). */
  slugs?: Array<string | { slug: string; roles?: string[] }>;
}

let manifestCache: FixtureManifest | null = null;

function fixtureManifest(): FixtureManifest {
  manifestCache ??= JSON.parse(readFileSync(new URL('../../data/recht/runtime-fixture.json', import.meta.url), 'utf8')) as FixtureManifest;
  return manifestCache;
}

/** Slugs mit einer Rolle aus dem Testfixture (synthetisches Manifest: `roles`; Slug-Liste: Rollen je Eintrag). */
export function fixtureSlugsWithRole(role: string): string[] {
  const manifest = fixtureManifest();
  if (manifest.roles) return manifest.roles[role] ?? [];
  return (manifest.slugs ?? []).flatMap((entry) => (typeof entry === 'object' && entry.roles?.includes(role) ? [entry.slug] : []));
}

/** Genau ein Slug der Rolle; fehlt sie, ist das Fixture unvollständig (tests/runtime-fixture-manifest.test.ts), nicht der Test falsch. */
export function fixtureRole(role: string): string {
  const [slug] = fixtureSlugsWithRole(role);
  if (!slug) throw new Error(`Fixture-Rolle „${role}“ fehlt in data/recht/runtime-fixture.json`);
  return slug;
}

/** Fassungskennung einer Rolle (`historical`, `current`) für feste Fassungs- und Vergleichsadressen. */
export function fixtureVersion(role: string, kind: string): string {
  const versionId = fixtureManifest().versions?.[role]?.[kind];
  if (!versionId) throw new Error(`Fixture-Fassung „${role}.${kind}“ fehlt in data/recht/runtime-fixture.json`);
  return versionId;
}

/** Ausgabenslug einer Verkündungsrolle (z. B. `detail`). */
export function fixturePublication(role: string): string {
  const [slug] = fixtureManifest().publications?.[role] ?? [];
  if (!slug) throw new Error(`Fixture-Verkündungsrolle „${role}“ fehlt in data/recht/runtime-fixture.json`);
  return slug;
}

/** Suchwort einer Rolle (`multi-hit`, `ostdeutsch-original`, `inherited-unchanged`). */
export function fixtureSearchWord(key: string): string {
  const word = fixtureManifest().search?.[key];
  if (!word) throw new Error(`Fixture-Suchwort „${key}“ fehlt in data/recht/runtime-fixture.json`);
  return word;
}

/** Datum als deutsche Langform, wie sie die Oberfläche ausgibt („4. September 2026“). */
export function formatGermanDate(isoDate: string): string {
  return new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${isoDate}T00:00:00Z`));
}
