import {
  parseNormHistory,
  parseNormMeta,
  parseNormVersion,
  validateNormRecord,
  type HistoryEntryType,
  type NormRecord,
  type NormStatus,
  type NormType,
  type NormVersion,
} from '@ostrecht/shared/lib/norms/schema.ts';
import { classifyNormVersion, getApplicableVersion, getCurrentVersion, getNormLastActivityDate, getNormLastChangeDate, validateVersionIntervals, type VersionTemporalKind } from '@ostrecht/shared/lib/norms/versions.ts';
import {
  buildDerivedContext,
  deriveNorm,
  fullCitationFor,
  identityFor,
  type DerivedContext,
  type NormDerivedData,
} from '@ostrecht/shared/lib/norms/derived.ts';
import { getNormVersionIdentity, getPublicNormSummary } from '@ostrecht/shared/lib/norms/identity.ts';
import { INVENTORY_SQL, isInheritedAmendment, type InventoryStats } from '@ostrecht/shared/lib/norms/inventory.ts';
import { getNormOriginInfo, type NormOriginKind } from '@ostrecht/shared/lib/norms/origin.ts';
import { compareSubjects, getSubjectByTitle } from '@ostrecht/shared/config/law-subjects.ts';
import { getGermanIndexLetter, getNormUrl, getSubjectAreaGroups, getSubjectGroups, getSubjectSlug } from '@ostrecht/shared/lib/norms/routes.ts';
import { formatNormType, getNormSortKey, getNormSortWord, toDisplayText } from '@ostrecht/shared/lib/norms/presentation.ts';
import { registerKeywordsBySlug, type KeywordRegister } from '@ostrecht/shared/lib/norms/register.ts';
import { comparePublicationsNewestFirst, type NormPublicationReference, type Verkuendung } from '@ostrecht/shared/lib/norms/publications.ts';
import {
  buildFilterOptions,
  buildSearchPublications,
  getNormAliases,
  suggestionCompounds,
  isAmendmentRecord,
  type SearchFilterOptions,
  type SearchIndexDocument,
  type SearchPublication,
  type SearchSuggestion,
} from '@ostrecht/recht-search/search.ts';
import {
  SEARCH_FACETS,
  containsPublicationPage,
  matchesPublicationReference,
  publicationPageKey,
  groupNormSearchResults,
  planCitationMatch,
  planExcludeMatch,
  buildFtsMatch,
  planGroupMatch,
  planPhraseMatch,
  planTitleMatch,
  planUnitMatch,
  runNormSearch,
  type NormSearchState,
  type SearchFacet,
  type SearchFacetCounts,
  type SearchQueryPlan,
  type SortKey,
} from '@ostrecht/recht-search/search-query.ts';
import { inventoryPredicateSql } from '@ostrecht/shared/lib/norms/inventory.ts';

import type { D1Database } from './d1-types.ts';

/**
 * Datenzugriff von OstRecht zur Laufzeit.
 *
 * Die produktive Implementierung liest ausschließlich aus Cloudflare D1, der aus
 * `content/normen` abgeleiteten Runtime-Projektion (Schema data/recht/d1/*.sql,
 * Sync scripts/sync-recht-d1.mjs). Für lokale Entwicklung, Prerendering und Tests
 * ohne Binding steht eine Dateivariante bereit, die denselben Ableitungscode nutzt.
 * Git bleibt fachlicher Source of Truth; D1 ist die Projektion.
 *
 * Kostenregel: keine Route lädt den vollständigen Korpus. Übersichten arbeiten mit
 * NormSummary-Zeilen (schmale Spalten von law_norms, SQL-Filter über Indizes),
 * korpusweite Zähler und Gruppierungen liest der Store als einzelne Metadatenzeilen,
 * die der Sync vorberechnet; Normkörper werden nur für die angefragte Norm und
 * Fassung gelesen. D1 zählt gelesene Zeilen – jede Methode dokumentiert deshalb,
 * welche Zeilen sie liest.
 */

export type BodySelection = 'none' | 'current' | 'all' | string[];

/** Schmale Übersichtsdaten einer Norm (Bezeichnungen der geltenden Fassung). */
export interface NormSummary {
  id: string;
  slug: string;
  title: string;
  shortTitle: string;
  abbr?: string;
  summary: string;
  type: NormType;
  status: NormStatus;
  subjects: string[];
  primarySubject?: string;
  /** Amtlicher Förderbereich einer Förderrichtlinie (Nummer der Systematik). */
  fundingArea?: string;
  /** Fundstelle der Stammfassung (Verzeichnisse, Verkündungsseiten). */
  initialCitation?: string;
  keywords: string[];
  /** Bezeichnungen anderer Fassungen (Autovervollständigung, Stichwortindex). */
  aliases: string[];
  /** Ordnungswort: erstes inhaltstragendes Wort der Bezeichnung (Buchstabengruppe, Anzeige). */
  sortWord: string;
  /** Vergleichsschlüssel des Ordnungsworts (law_norms.sort_word); bestimmt die Reihenfolge. */
  sortKey: string;
  responsibleMinistry?: string;
  currentVersionId: string;
  currentValidFrom: string;
  documentDate?: string;
  originKind?: NormOriginKind;
  originBaselineVersionId?: string;
  originLastOwnChangeDate?: string;
  versionCount: number;
  /** Jüngste Rechtsänderung bis zum Stichtag (ohne bloße Hinweise); Sortierung `activity`. */
  lastChangeDate?: string;
  /** Jüngstes dokumentiertes Ereignis einschließlich Hinweisen; Sitemap-`lastmod`. */
  lastActivityDate?: string;
}

export interface NormSummaryQuery {
  types?: string[];
  statuses?: string[];
  subjectSlug?: string;
  /**
   * Übernommene Änderungsvorschriften einbeziehen (Standard: nein). Ohne dieses Kennzeichen
   * beschreiben Verzeichnisse, A–Z, Sachgebiete und Bestandszahlen die Grundmenge
   * (packages/shared/src/lib/norms/inventory.ts). Der Normtypfilter `aenderungsvorschrift`
   * bezieht sie ebenfalls wieder ein, sonst bliebe er ohne Treffer.
   */
  includeInheritedAmendments?: boolean;
}

/**
 * Sortierung von Übersichten: `activity` = jüngste Rechtsänderung zuerst
 * (law_norms.last_change_date, dann Titel), `title` = alphabetisch (A–Z-Index).
 */
export type NormSummarySort = 'activity' | 'title';

/** Seitenweise Übersichtsabfrage (A–Z, Rechtsentwicklung): alle Filter laufen serverseitig. */
export interface NormPageQuery extends NormSummaryQuery {
  /** Buchstabengruppe des Titels (A–Z oder '#', siehe getGermanIndexLetter). */
  letter?: string;
  /** Freitext über Titel, Kurzbezeichnung, Abkürzung und Stichwörter (Teilstring, groß/klein egal). */
  q?: string;
  originKind?: NormOriginKind;
  /** Sachgebiet (Anzeigename). */
  subject?: string;
  /** 1-basierte Seite. */
  page?: number;
  pageSize?: number;
  /** Standard `title` (A–Z); Übersichten ohne Buchstabenbezug sortieren nach `activity`. */
  sort?: NormSummarySort;
}

export interface NormPage {
  items: NormSummary[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

export interface IndexLetterCount {
  letter: string;
  count: number;
}

/** Eingrenzung der Buchstabenzähler auf ein Verzeichnis (Normtyp, Sachgebiet, Herkunft). */
export type IndexLetterQuery = Pick<NormPageQuery, 'types' | 'subjectSlug' | 'originKind' | 'includeInheritedAmendments'>;

/** Herkunft eines Stichworteintrags (law_norm_keywords.kind). */
export type KeywordKind = 'register' | 'abbr' | 'short-title' | 'derived';

export interface KeywordIndexEntry {
  keyword: string;
  norms: Array<{ slug: string; shortTitle: string }>;
}

/** Seitenweise Abfrage des Stichwortindex einer Buchstabengruppe (Filter als Teilstring, Seiten über Stichwörter). */
export interface KeywordIndexQuery {
  q?: string;
  page?: number;
  pageSize?: number;
  /** Nur Einträge dieser Herkunft; ohne Angabe alle. */
  kinds?: KeywordKind[];
}

export interface KeywordIndexPage {
  entries: KeywordIndexEntry[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

export const DEFAULT_PAGE_SIZE = 50;
/** Stichwortseiten des A–Z: dieselbe Seitengröße wie die Vorschriften, damit ein Aufruf nie mehr als
 *  50 Einträge je Liste rendert (Befund P4); beide Paginierungen bleiben unabhängig. */
export const KEYWORD_PAGE_SIZE = DEFAULT_PAGE_SIZE;
export const MAX_PAGE_SIZE = 100;

/** Seitenparameter absichern: ganze Zahlen, Seite ≥ 1, Größe 1–MAX_PAGE_SIZE. */
export function normalizePage(page: unknown, pageSize: unknown = DEFAULT_PAGE_SIZE): { page: number; pageSize: number } {
  const parsedPage = Number.parseInt(String(page ?? '1'), 10);
  const parsedSize = Number.parseInt(String(pageSize ?? DEFAULT_PAGE_SIZE), 10);
  return {
    page: Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1,
    pageSize: Number.isFinite(parsedSize) && parsedSize >= 1 ? Math.min(parsedSize, MAX_PAGE_SIZE) : DEFAULT_PAGE_SIZE,
  };
}

/** Nummer und Kurzform eines Sachgebiets aus der amtlichen Systematik. */
function subjectFacts(subject: string): { number?: string; shortTitle?: string } {
  const definition = getSubjectByTitle(subject);
  if (!definition) return {};
  return { number: definition.number, ...(definition.shortTitle ? { shortTitle: definition.shortTitle } : {}) };
}

/** Freitext für den Vergleich: getrimmt, deutsch kleingeschrieben, Mehrfachleerraum reduziert. */
export function normalizeQueryText(value: unknown): string {
  return String(value ?? '').trim().toLocaleLowerCase('de-DE').replace(/\s+/gu, ' ');
}

export interface SubjectSummary {
  name: string;
  slug: string;
  /** Amtliche Untergruppennummer; fehlt bei nicht konfigurierten Bezeichnungen. */
  number?: string;
  /** Kurzform der Systematik für Filter und Kennzeichnungen. */
  shortTitle?: string;
  normCount: number;
}

export interface SubjectAreaSummary {
  name: string;
  /** Amtliche Hauptgruppennummer; fehlt bei der Auffanggruppe. */
  number?: string;
  description: string;
  normCount: number;
  subjects: SubjectSummary[];
}

/** Bestandszahlen der Grundmenge (law_runtime_meta `corpus_stats_json`). */
export type CorpusStats = InventoryStats;

export interface NormVersionSummary {
  slug: string;
  versionId: string;
  validFrom: string;
  temporalKind: ReturnType<typeof classifyNormVersion>;
}

/** Historieneintrag samt Bezeichnung der Norm (Startseite, Rechtsentwicklung). */
export interface NormChange {
  slug: string;
  normTitle: string;
  normShortTitle: string;
  type: NormType;
  /** Rechtsherkunft der geänderten Norm (law_norms.origin_kind). */
  originKind?: NormOriginKind;
  date: string;
  changeType: HistoryEntryType;
  title: string;
  citation: string;
  note?: string;
  affectingVersionId?: string | null;
  relatedNorm?: string | null;
}

export interface ChangeQuery {
  changeTypes: HistoryEntryType[];
  /** Nur Einträge bis einschließlich dieses Datums. */
  until?: string;
  /** Nur Einträge nach diesem Datum. */
  after?: string;
  order: 'asc' | 'desc';
  limit: number;
  /** Je Norm nur das jeweils jüngste (desc) bzw. nächste (asc) Ereignis der gewählten Typen. */
  distinctNorms?: boolean;
}

export interface SearchUnitRow {
  normId: string;
  versionId: string;
  unitIndex: number;
  anchor: string;
  blockType: string;
  label: string;
  heading: string;
  body: string;
  references?: { paragraph?: string; article?: string; subsections?: string[] };
}

export interface SearchCandidate {
  document: SearchIndexDocument;
  units: SearchUnitRow[];
}

export interface VersionSource {
  versionId: string;
  type: NormType;
  fullCitation?: string;
  reference?: NormPublicationReference;
}

export type VersionSources = Map<string, VersionSource[]>;

export interface NormStore {
  readonly kind: 'd1' | 'files';
  /** Übersichtszeilen; Filter laufen als SQL (Typ, Status, Sachgebiet). Liest nur law_norms(+aktuelle Fassungszeile). */
  listNormSummaries(query?: NormSummaryQuery): Promise<NormSummary[]>;
  listNormSummariesByType(type: NormType): Promise<NormSummary[]>;
  /** Eine Seite Übersichtszeilen mit Gesamtzahl; Filter (Buchstabe, Freitext, Herkunft, Typ, Status, Sachgebiet) laufen als SQL mit LIMIT/OFFSET. */
  queryNormSummaries(query: NormPageQuery): Promise<NormPage>;
  /**
   * Buchstabengruppen mit Zählern (GROUP BY index_letter; höchstens 27 Zeilen). Ohne Filter aus
   * der Metadatenzeile; mit Filter (Normtyp, Sachgebiet, Herkunft) die Zähler des jeweiligen
   * Verzeichnisses, damit die Buchstabenleiste nur belegte Gruppen als Sprungziel anbietet.
   */
  listIndexLetters(query?: IndexLetterQuery): Promise<IndexLetterCount[]>;
  /** Stichwortindex einer Buchstabengruppe (Abkürzungen, Kurzbezeichnungen, Schlagwörter), seitenweise über Stichwörter. */
  listKeywordIndex(letter: string, query?: KeywordIndexQuery): Promise<KeywordIndexPage>;
  /** Normen je Herkunftsart (GROUP BY origin_kind; vier Zeilen). */
  countByOriginKind(): Promise<Partial<Record<NormOriginKind, number>>>;
  /** Übersichtszeilen einer Slug-Liste (Verkündungs- und Fundstellenseiten). */
  getNormSummaries(slugs: string[]): Promise<Map<string, NormSummary>>;
  /** Fassungsübersicht (Slug, Fassung, Beginn, zeitliche Einordnung); optional auf Slugs eingeschränkt. */
  listVersionSummaries(options?: { slugs?: string[] }): Promise<NormVersionSummary[]>;
  /** Historieneinträge korpusweit, nach Datum über Index; nur die angeforderte Anzahl. */
  listChanges(query: ChangeQuery): Promise<NormChange[]>;
  /** Sachgebiete mit Zählern (eine Metadatenzeile). */
  listSubjectSummaries(): Promise<SubjectSummary[]>;
  /** Hauptbereiche mit Sachgebieten und Zählern (eine Metadatenzeile). */
  listSubjectAreas(): Promise<SubjectAreaSummary[]>;
  /** Bestandszahlen (eine Metadatenzeile). */
  getCorpusStats(): Promise<CorpusStats>;
  /** Autovervollständigung: Bezeichnungen und Aliasse der geltenden Fassungen aus law_norms. */
  listSearchSuggestions(): Promise<SearchSuggestion[]>;
  /** Filteroptionen und Dokumentzahl der Suche (Metadatenzeilen). */
  getSearchFilters(): Promise<{ filters: SearchFilterOptions; documentCount: number }>;
  /** Verkündungsdaten für die Suche (eine Metadatenzeile statt aller Verkündungs-JSONs). */
  listSearchPublications(): Promise<SearchPublication[]>;
  /** Eine Norm; Normkörper nur für die gewünschten Fassungen. */
  getNorm(slug: string, bodies?: BodySelection): Promise<NormRecord | null>;
  getDerived(slug: string): Promise<NormDerivedData | null>;
  getFullCitation(slug: string, versionId: string): Promise<string | undefined>;
  /** Vollzitate der Vorschrift und Belege der zugehörigen Rechtsakte, ohne Normkörper. */
  getVersionSources(slug: string, related: string[]): Promise<VersionSources>;
  getPublicationReference(slug: string, versionId: string): Promise<NormPublicationReference | undefined>;
  /** Verkündungen, neueste zuerst (nur law_publications; lädt keine Normen); optional begrenzt. */
  listPublications(options?: { limit?: number }): Promise<Verkuendung[]>;
  getPublication(slug: string): Promise<Verkuendung | null>;
  /** Suchdokumente der gewünschten Normen (alle Fassungen) samt Provisionen der geltenden Fassung. */
  /** `unitsMatch`: FTS-Ausdruck, auf den die gelieferten Provisionen eingeschränkt werden; null = alle Provisionen; undefined = keine. */
  getSearchDocuments(slugs: string[], unitsMatch: string | null | undefined, options?: { unitsPerNorm?: number }): Promise<SearchCandidate[]>;
  /**
   * Eine Seite der Trefferliste samt genauer Gesamtzahl. Alle Bedingungen der Anfrage – Filter,
   * Volltext, Ausschluss, Strukturadressen und die Regel für Änderungsvorschriften – wirken
   * serverseitig, damit `total` dieselbe Menge zählt, die die Trefferliste anzeigt.
   */
  searchCandidates(query: SearchCandidateQuery): Promise<{ slugs: string[]; total: number }>;
  /**
   * Facettenzähler derselben Anfrage: je Facettenwert die Zahl passender Vorschriften. Die
   * eigene Bedingung einer Facette entfällt, damit Geschwisterwerte wählbar bleiben.
   */
  countSearchFacets(query: SearchCandidateQuery): Promise<SearchFacetCounts>;
  getRuntimeMeta(key: string): Promise<string | null>;
  /**
   * Kennung des Datenstandes, aus dem die Laufzeit liest. Sie ändert sich bei jedem Abgleich und
   * wird in den Schlüssel abgeleiteter, zwischengespeicherter Antworten (Fassungs-PDF)
   * aufgenommen, damit geänderte Bezeichnungen oder Vollzitate nie veraltet ausgeliefert werden.
   */
  getProjectionFingerprint(): Promise<string>;
  /** Anzeigebezeichnungen (geltende Fassung) für eine Slug-Liste, z. B. Bezüge in Historieneinträgen. */
  getNormLabels(slugs: string[]): Promise<Map<string, { title: string; shortTitle: string }>>;
}

/**
 * Serverseitig ausgedrückte Kandidatenfilter der Rechtssuche. Normebene: Typ, Herkunft, Ressort,
 * Status, Sachgebiet, Änderungsvorschriften. Fassungsebene: Fassungsart, Verkündungsblatt, Jahr
 * und Gültigkeit müssen von derselben Fassung erfüllt sein – genau wie in der clientseitigen
 * Bewertung, die je Fassungsdokument filtert.
 */
export interface SearchCandidateQuery {
  match: string | null;
  limit: number;
  offset: number;
  types?: string[];
  origins?: NormOriginKind[];
  ministries?: string[];
  /** Sachgebiete als Slug (getSubjectSlug), damit Schreibweisen nicht auseinanderlaufen. */
  subjectSlugs?: string[];
  statuses?: string[];
  publicationSources?: string[];
  publicationYears?: string[];
  /** Tag, an dem die Fassung gelten muss (Geltungstag). */
  validOn?: string;
  /** Gültigkeitszeitraum: die Fassung muss ihn schneiden. */
  validFrom?: string;
  validTo?: string;
  /** Fassungsart; `all` oder nicht gesetzt schränkt nicht ein. */
  versionScope?: VersionTemporalKind | 'all';
  /**
   * `true` bezieht die übernommenen Änderungsvorschriften ein. Ohne diese Angabe bleibt die
   * Grundmenge maßgeblich (packages/shared/src/lib/norms/inventory.ts): übernommene
   * Änderungsvorschriften erscheinen nur bei Normtypfilter oder unmittelbarem Treffer.
   */
  includeAmendments?: boolean;
  /** Suchplan der Anfrage; er trägt Volltext, Wortfolgen, Ausschluss und Strukturadressen. */
  plan?: SearchQueryPlan;
  /** Reihenfolge der Kandidaten; ohne Angabe Relevanz (mit Suchausdruck) bzw. Rechtsänderung. */
  sort?: SortKey;
  /** Ausgabennummer der Fundstelle. */
  publicationIssue?: string;
  /** Einzelne Seite innerhalb der Fundstelle. */
  publicationPage?: string;
  /** Vorschriften einer in der Anfrage zitierten Ausgabe; sie stehen als Direkttreffer vorn. */
  citedSlugs?: string[];
  /** Nur diese Vorschriften (Ähnlichkeitsstufe). */
  restrictSlugs?: string[];
  /** Diese Vorschriften nicht erneut zählen (sie stehen bereits als Direkttreffer vorn). */
  excludeSlugs?: string[];
  /** Vollständiger Suchzustand; nur die Dateivariante wertet ihn mit runNormSearch aus. */
  state?: NormSearchState;
}

// ---------------------------------------------------------------------------
// Gemeinsame Hilfen
// ---------------------------------------------------------------------------

export function selectedVersionIds(record: NormRecord, bodies: BodySelection): Set<string> {
  if (bodies === 'none') return new Set();
  if (bodies === 'all') return new Set(record.versions.map((version) => version.versionId));
  if (bodies === 'current') {
    const current = getCurrentVersionId(record);
    return new Set(current ? [current] : []);
  }
  return new Set(bodies);
}

function getCurrentVersionId(record: NormRecord): string | undefined {
  // Die geltende Fassung bestimmt zentral versions.ts (Gültigkeitsintervall und Stichtag);
  // `isCurrent` ist nur ein kompatibles Bestandsfeld und kann auf eine verkündete künftige
  // Fassung zeigen – dann lud der Normkörper eine andere Fassung als der Kopf zeigte.
  return record.versions.length > 0 ? getCurrentVersion(record).versionId : undefined;
}

/**
 * ORDER BY einer Übersicht: jüngste Rechtsänderung zuerst (fehlende Werte zuletzt) oder
 * alphabetisch nach Ordnungswort. `COALESCE` hält die Reihenfolge während des Expand-Fensters
 * stabil, solange Migration 0008 gelaufen, die Projektion aber noch nicht neu geschrieben ist.
 */
export const SORT_WORD_SQL = 'COALESCE(n.sort_word, n.sort_title)';

export function summaryOrderBy(sort: NormSummarySort = 'title'): string {
  return sort === 'activity'
    ? `(n.last_change_date IS NULL), n.last_change_date DESC, ${SORT_WORD_SQL}, n.slug`
    : `${SORT_WORD_SQL}, n.slug`;
}

/**
 * Gehört die Auswahl zur Grundmenge? Der Normtypfilter `aenderungsvorschrift` und das Häkchen
 * „Übernommene Änderungsvorschriften einbeziehen“ heben die Einschränkung auf – sonst bliebe der
 * Filter ohne Treffer. Eine Definition, zwei Fassungen (SQL und Datei).
 */
function limitsToInventory(query: Pick<NormSummaryQuery, 'types' | 'includeInheritedAmendments'>): boolean {
  return !query.includeInheritedAmendments && !query.types?.includes('aenderungsvorschrift');
}

/**
 * Dieselben Intervalle wie in containsPublicationPage. json_quote schützt den Text, json_each
 * zerlegt nur die kommaseparierten Abschnitte des aktuellen Fassungsbelegs.
 * Erst nach der Ziffernprüfung in Zahlen umwandeln (SQLite liest sonst „12a“ als 12).
 */
function publicationPageSql(page: string, params: Array<string | number>): string {
  const key = publicationPageKey(page);
  if (!key) return '0';
  params.push(key);
  const numeric = /^\d+$/u.test(key);
  if (numeric) params.push(Number(key));
  return `EXISTS (
    WITH parts(raw) AS (
      SELECT lower(trim(replace(replace(replace(value, char(160), ' '), char(9), ' '), char(8239), ' ')))
      FROM json_each('[' || replace(json_quote(CAST(coalesce(
        json_extract(v.publication_ref_json, '$.pages'),
        json_extract(v.publication_ref_json, '$.startPage'), ''
      ) AS TEXT)), ',', '","') || ']')
    ), pages(label) AS (
      SELECT replace(replace(replace(
        CASE WHEN raw LIKE 's.%' THEN trim(substr(raw, 3)) ELSE raw END,
        '–', '-'), '—', '-'), ' bis ', '-') FROM parts
    ), bounds(label, first, last) AS (
      SELECT label, trim(substr(label, 1, instr(label, '-') - 1)), trim(substr(label, instr(label, '-') + 1))
      FROM pages
    )
    SELECT 1 FROM bounds WHERE label = ?${numeric ? ` OR (
      first GLOB '[1-9]*' AND first NOT GLOB '*[^0-9]*'
      AND last GLOB '[1-9]*' AND last NOT GLOB '*[^0-9]*'
      AND ? BETWEEN CAST(first AS INTEGER) AND CAST(last AS INTEGER)
    )` : ''}
  )`;
}

function requiredMatches(plan: SearchQueryPlan): string[] {
  return [
    ...plan.tokenGroups.map((group) => planGroupMatch(plan, group)),
    ...plan.phrases.map((phrase) => planPhraseMatch(plan, phrase)),
  ];
}

/**
 * Die UND-Verknüpfung gilt für die ganze Norm, nicht für einen einzelnen Absatz.
 * Die Schnittmenge enthält nur IDs und hängt noch von keinem Facettenfilter ab.
 * Bei breiter Auswahl bleibt die vollständige Abfrage in D1 (kein Trefferlimit).
 */
async function intersectNormIds(db: D1Database, plan: SearchQueryPlan): Promise<string[] | undefined> {
  const maxIds = 256;
  const matches = requiredMatches(plan);
  const metadata = plan.scope === 'metadata' ? " AND u.block_type = 'metadata'" : '';
  const source = `SELECT u.norm_id FROM law_search s JOIN law_search_units u ON u.id = s.rowid WHERE law_search MATCH ?${metadata}`;
  // D1 erlaubt pro zusammengesetztem SELECT nur fünf Teile. Die geschachtelten
  // Schnittmengen behalten auch bei langen Eingaben alle Bedingungen und Bindungen.
  const maxTerms = 5;
  let parts = matches.map(() => source);
  while (parts.length > maxTerms) {
    parts = chunked(parts, maxTerms).map((group) => `SELECT norm_id FROM (${group.join(' INTERSECT ')})`);
  }
  const sql = parts.join(' INTERSECT ');
  const result = await db.prepare(`${sql} LIMIT ${maxIds + 1}`).bind(...matches).all<{ norm_id: string }>();
  if (!result.success) throw new Error('Volltextauswahl fehlgeschlagen');
  return result.results.length <= maxIds ? result.results.map((row) => row.norm_id) : undefined;
}

/**
 * WHERE-Zusatz der Kandidatenabfrage aus SearchCandidateQuery. Normebene filtert direkt auf
 * law_norms; die Fassungsbedingungen stehen zusammen in einem EXISTS, weil die clientseitige
 * Bewertung je Fassungsdokument prüft: eine Fassung muss Fassungsart, Verkündungsblatt und Jahr
 * zugleich erfüllen. Die Norm heißt in beiden Abfragen `n`.
 */
export function candidateFilterSql(query: SearchCandidateQuery, textIds?: readonly string[]): { sql: string; params: Array<string | number> } {
  const clauses: string[] = [];
  const params: Array<string | number> = [];
  const inList = (column: string, values: readonly string[] = []): void => {
    if (values.length === 0) return;
    clauses.push(` AND ${column} IN (${values.map(() => '?').join(', ')})`);
    params.push(...values);
  };
  inList('n.type', query.types);
  inList('n.origin_kind', query.origins);
  inList('n.responsible_ministry', query.ministries);
  inList('n.status', query.statuses);
  inList('n.slug', query.restrictSlugs);
  if ((query.excludeSlugs ?? []).length > 0) {
    const slugs = query.excludeSlugs as string[];
    clauses.push(` AND n.slug NOT IN (${slugs.map(() => '?').join(', ')})`);
    params.push(...slugs);
  }
  if ((query.subjectSlugs ?? []).length > 0) {
    const slugs = query.subjectSlugs as string[];
    clauses.push(` AND EXISTS (SELECT 1 FROM law_norm_subjects sub WHERE sub.norm_id = n.id AND sub.subject_slug IN (${slugs.map(() => '?').join(', ')}))`);
    params.push(...slugs);
  }
  // Grundmenge: übernommene Änderungsvorschriften bleiben außen vor, solange sie nicht
  // ausdrücklich verlangt (Häkchen, Normtypfilter) oder unmittelbar getroffen werden – durch
  // Gleichheit mit einer Bezeichnung, eine mehrwortige Titelwortfolge oder eine zitierte Ausgabe.
  if (query.includeAmendments !== true && !(query.types ?? []).includes('aenderungsvorschrift')) {
    const direct: string[] = [];
    for (const value of query.plan?.identityValues ?? []) {
      direct.push('(n.abbr = ? COLLATE NOCASE OR n.short_title = ? COLLATE NOCASE OR n.title = ? COLLATE NOCASE)');
      params.push(value, value, value);
    }
    const titleMatch = query.plan?.titlePhrase ? planTitleMatch(query.plan) : null;
    if (titleMatch) {
      direct.push('n.id IN (SELECT norm_id FROM law_search WHERE law_search MATCH ?)');
      params.push(titleMatch);
    }
    if ((query.citedSlugs ?? []).length > 0) {
      const slugs = query.citedSlugs as string[];
      direct.push(`n.slug IN (${slugs.map(() => '?').join(', ')})`);
      params.push(...slugs);
    }
    clauses.push(` AND (${[inventoryPredicateSql('n'), ...direct].join(' OR ')})`);
  }
  const plan = query.plan;
  if (plan?.datedAbbreviation) {
    clauses.push(' AND (n.abbr = ? COLLATE NOCASE OR n.short_title = ? COLLATE NOCASE OR n.title = ? COLLATE NOCASE)');
    params.push(plan.datedAbbreviation, plan.datedAbbreviation, plan.datedAbbreviation);
  }
  if (plan) {
    // Dokumentweite UND-Verknüpfung: jede Begriffsgruppe und jede Wortfolge muss in derselben
    // Vorschrift vorkommen; „Nur Metadaten“ liest ausschließlich die Metadateneinheit.
    if (textIds) {
      clauses.push(' AND n.id IN (SELECT value FROM json_each(?))');
      params.push(JSON.stringify(textIds));
    } else {
      const unitSource = plan.scope === 'metadata'
        ? "SELECT s.norm_id FROM law_search s JOIN law_search_units mu ON mu.id = s.rowid WHERE law_search MATCH ? AND mu.block_type = 'metadata'"
        : 'SELECT norm_id FROM law_search WHERE law_search MATCH ?';
      for (const match of requiredMatches(plan)) {
        clauses.push(` AND n.id IN (${unitSource})`);
        params.push(match);
      }
    }
    // Die Eingabe „Fundstelle“ sucht über alle Felder, auch außerhalb des gewählten Suchbereichs.
    const citationMatch = planCitationMatch(plan);
    if (citationMatch) {
      clauses.push(' AND n.id IN (SELECT norm_id FROM law_search WHERE law_search MATCH ?)');
      params.push(citationMatch);
    }
    const excludeMatch = planExcludeMatch(plan);
    if (excludeMatch) {
      clauses.push(' AND n.id NOT IN (SELECT norm_id FROM law_search WHERE law_search MATCH ?)');
      params.push(excludeMatch);
    }
    for (const reference of plan.references) {
      const subsectionExists = " AND EXISTS (SELECT 1 FROM json_each(json_extract(u.references_json, '$.subsections')) je WHERE je.value = ?)";
      if (reference.kind === 'subsection') {
        clauses.push(` AND n.id IN (SELECT u.norm_id FROM law_search_units u WHERE 1 = 1${subsectionExists})`);
        params.push(reference.number);
        continue;
      }
      const field = reference.kind === 'article' ? '$.article' : '$.paragraph';
      clauses.push(` AND n.id IN (SELECT u.norm_id FROM law_search_units u WHERE json_extract(u.references_json, '${field}') = ?${reference.subsection ? subsectionExists : ''})`);
      params.push(reference.number);
      if (reference.subsection) params.push(reference.subsection);
    }
    // Nennt die Anfrage nur einen Normtyp („Verordnungen“), wirkt sie wie ein Typfilter.
    if (plan.typeOnly && (query.types ?? []).length === 0) {
      clauses.push(' AND n.type = ?');
      params.push(plan.typeOnly);
    }
  }
  const versionClauses: string[] = [];
  const versionParams: Array<string | number> = [];
  if (query.versionScope && query.versionScope !== 'all') {
    versionClauses.push('v.temporal_kind = ?');
    versionParams.push(query.versionScope);
  }
  for (const [column, values] of [['v.publication_source', query.publicationSources], ['v.publication_year', query.publicationYears]] as const) {
    if (!values || values.length === 0) continue;
    versionClauses.push(`${column} IN (${values.map(() => '?').join(', ')})`);
    versionParams.push(...values);
  }
  // Datumsbedingungen wie isDateInRange in der clientseitigen Bewertung: der Geltungstag liegt im
  // Gültigkeitsintervall, ein Zeitraum muss es schneiden (offenes Ende zählt als laufend).
  if (query.validOn) {
    versionClauses.push('v.valid_from <= ? AND (v.valid_to IS NULL OR v.valid_to >= ?)');
    versionParams.push(query.validOn, query.validOn);
  }
  if (query.validFrom) {
    versionClauses.push('(v.valid_to IS NULL OR v.valid_to >= ?)');
    versionParams.push(query.validFrom);
  }
  if (query.validTo) {
    versionClauses.push('v.valid_from <= ?');
    versionParams.push(query.validTo);
  }
  // Blatt, Jahr, Ausgabe und Seite müssen zu derselben Fassung gehören.
  if (query.publicationIssue) {
    versionClauses.push("lower(json_extract(v.publication_ref_json, '$.issue')) = ?");
    versionParams.push(query.publicationIssue.trim().toLocaleLowerCase('de-DE'));
  }
  if (query.publicationPage) versionClauses.push(publicationPageSql(query.publicationPage, versionParams));
  // Freie Fundstelle zusätzlich zu den ausdrücklich gesetzten Filtern anwenden.
  // Auch Zählung und Facetten verwenden genau diese Fassungsauswahl.
  if (plan?.hasPublicationReference) {
    const alternatives = (plan.publicationReferences ?? []).map(({ source, year, issue, page }) => {
      versionParams.push(source, year, issue);
      return "(v.publication_source = ? COLLATE NOCASE AND v.publication_year = ? AND json_extract(v.publication_ref_json, '$.issue') = ? COLLATE NOCASE"
        + (page !== undefined ? ' AND ' + publicationPageSql(page, versionParams) : '') + ')';
    });
    versionClauses.push(alternatives.length ? '(' + alternatives.join(' OR ') + ')' : '0');
  }
  if (versionClauses.length > 0) {
    clauses.push(` AND EXISTS (SELECT 1 FROM law_versions v WHERE v.norm_id = n.id AND ${versionClauses.join(' AND ')})`);
    params.push(...versionParams);
  }
  return { sql: clauses.join(''), params };
}

/** Gewichtung des Volltextindex: Bezeichnungen zählen zehnfach, Überschriften doppelt, Text einfach. */
export const SEARCH_RANK_WEIGHTS = 'bm25(0,0,0,0,0,0,0,10,10,10,2,2,1)';

/**
 * ORDER BY der Kandidatenabfrage ohne Suchausdruck (Stöbern). Die Reihenfolge folgt derselben
 * Semantik wie die Sortierung der Trefferliste.
 */
export function browseOrderBy(sort: SortKey = 'activity'): string {
  if (sort === 'title') return 'n.sort_title, n.slug';
  if (sort === 'rechtsstand') return '(n.current_valid_from IS NULL), n.current_valid_from DESC, n.sort_title, n.slug';
  if (sort === 'publication') return '(n.publication_date IS NULL), n.publication_date DESC, n.sort_title, n.slug';
  return summaryOrderBy('activity');
}

/**
 * ORDER BY der Volltextabfrage. Bei Relevanz zuerst die Bezeichnungsgleichheit, dann der
 * Titeltreffer, dann eigene vor übernommenen Änderungsträgern, dann alle Begriffe in derselben
 * Vorschrift, dann das gewichtete bm25 und zuletzt der Titel.
 */
export function rankedOrderBy(sort: SortKey = 'relevance'): string {
  if (sort === 'title') return 'sort_title, s.slug';
  if (sort === 'rechtsstand') return '(valid_from IS NULL), valid_from DESC, sort_title, s.slug';
  if (sort === 'publication') return '(publication_date IS NULL), publication_date DESC, sort_title, s.slug';
  if (sort === 'activity') return '(last_change_date IS NULL), last_change_date DESC, sort_title, s.slug';
  return 'identity DESC, title_hit DESC, is_amendment, unit_hit DESC, best, sort_title, s.slug';
}

/** Facettenquellen der Suche: Spalte, benötigter Verbund und die eigene, beim Zählen entfallende Bedingung. */
export const SEARCH_FACET_SOURCES: Record<SearchFacet, { column: string; join: string; clear: Partial<SearchCandidateQuery> }> = {
  type: { column: 'n.type', join: '', clear: { types: [] } },
  origin: { column: 'n.origin_kind', join: '', clear: { origins: [] } },
  ministry: { column: 'n.responsible_ministry', join: '', clear: { ministries: [] } },
  subject: { column: 'fs.subject', join: ' JOIN law_norm_subjects fs ON fs.norm_id = n.id', clear: { subjectSlugs: [] } },
  status: { column: 'n.status', join: '', clear: { statuses: [] } },
  publicationSource: { column: 'fv.publication_source', join: ' JOIN law_versions fv ON fv.norm_id = n.id', clear: { publicationSources: [] } },
  publicationYear: { column: 'fv.publication_year', join: ' JOIN law_versions fv ON fv.norm_id = n.id', clear: { publicationYears: [] } },
};

/** Vergleich für `activity`-Sortierung in der Dateivariante (identische Reihenfolge wie summaryOrderBy). */
export function compareByActivity(left: NormSummary, right: NormSummary): number {
  const leftDate = left.lastChangeDate ?? '';
  const rightDate = right.lastChangeDate ?? '';
  return (leftDate === '' ? 1 : 0) - (rightDate === '' ? 1 : 0)
    || rightDate.localeCompare(leftDate)
    || left.title.toLocaleLowerCase('de').localeCompare(right.title.toLocaleLowerCase('de'), 'de')
    || left.slug.localeCompare(right.slug);
}

/** Übersichtszeile aus einem vollständigen Datensatz (Dateivariante, Tests, Sync-Vergleich). */
export function summarizeNormRecord(record: NormRecord, records: NormRecord[] = [record]): NormSummary {
  const current = getApplicableVersion(record);
  const identity = getNormVersionIdentity(record, current);
  const origin = getNormOriginInfo(record, records);
  // Rechtsänderung und Aktivität getrennt (dieselben Definitionen wie law_norms.last_change_date
  // bzw. law_norms.last_activity_date): die Sortierung folgt der Rechtsänderung, die Sitemap der Aktivität.
  const lastChangeDate = getNormLastChangeDate(record);
  const lastActivityDate = getNormLastActivityDate(record);
  return {
    id: record.meta.id,
    slug: record.meta.slug,
    title: identity.title,
    shortTitle: identity.shortTitle,
    ...(identity.abbr ? { abbr: identity.abbr } : {}),
    summary: getPublicNormSummary(identity) ?? '',
    type: record.meta.type,
    status: record.meta.status,
    subjects: [...record.meta.subjects],
    ...(record.meta.primarySubject ? { primarySubject: record.meta.primarySubject } : {}),
    ...(record.meta.fundingArea ? { fundingArea: record.meta.fundingArea } : {}),
    ...(record.meta.initialCitation ? { initialCitation: record.meta.initialCitation } : {}),
    keywords: [...record.meta.keywords],
    aliases: getNormAliases(record, identity),
    sortWord: getNormSortWord(identity),
    sortKey: getNormSortKey(identity),
    ...(record.meta.responsibleMinistry ?? record.meta.ministry ? { responsibleMinistry: record.meta.responsibleMinistry ?? record.meta.ministry } : {}),
    currentVersionId: current.versionId,
    currentValidFrom: current.validFrom,
    ...(record.meta.documentDate ? { documentDate: record.meta.documentDate } : {}),
    originKind: origin.kind,
    ...(origin.baselineVersionId ? { originBaselineVersionId: origin.baselineVersionId } : {}),
    ...(origin.lastOwnChangeDate ? { originLastOwnChangeDate: origin.lastOwnChangeDate } : {}),
    versionCount: record.versions.length,
    ...(lastChangeDate ? { lastChangeDate } : {}),
    ...(lastActivityDate ? { lastActivityDate } : {}),
  };
}

export function suggestionFromSummary(summary: NormSummary): SearchSuggestion {
  return {
    slug: summary.slug,
    url: getNormUrl(summary.slug),
    title: toDisplayText(summary.title),
    shortTitle: toDisplayText(summary.shortTitle),
    abbr: toDisplayText(summary.abbr ?? ''),
    aliases: summary.aliases,
    ...suggestionCompounds(summary.keywords),
    typeLabel: formatNormType(summary.type),
  };
}

/**
 * Alphabetische Reihenfolge der Übersichten: nach dem Vergleichsschlüssel des Ordnungsworts,
 * genau wie `ORDER BY COALESCE(n.sort_word, n.sort_title), n.slug` in der D1-Variante.
 */
export function compareSummaryTitles(left: NormSummary, right: NormSummary): number {
  return (left.sortKey < right.sortKey ? -1 : left.sortKey > right.sortKey ? 1 : 0) || left.slug.localeCompare(right.slug);
}

function chunked<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) chunks.push(items.slice(index, index + size));
  return chunks;
}

function parseJsonArray(value: string | null | undefined): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// D1-Implementierung
// ---------------------------------------------------------------------------

interface NormRow {
  id: string;
  slug: string;
  meta_json: string;
  history_json: string;
}

interface VersionRow {
  norm_id: string;
  version_id: string;
  version_json: string;
  full_citation: string | null;
  publication_ref_json: string | null;
}

interface SummaryRow {
  id: string;
  slug: string;
  title: string;
  short_title: string;
  abbr: string | null;
  summary: string;
  current_summary: string | null;
  type: NormType;
  status: NormStatus;
  subjects_json: string;
  primary_subject: string | null;
  funding_area: string | null;
  initial_citation: string | null;
  sort_word: string | null;
  keywords_json: string;
  aliases_json: string;
  responsible_ministry: string | null;
  current_version_id: string;
  current_valid_from: string;
  document_date: string | null;
  origin_kind: NormOriginKind | null;
  origin_baseline_version_id: string | null;
  origin_last_own_change_date: string | null;
  version_count: number;
  last_change_date: string | null;
  last_activity_date: string | null;
}

export interface BlockRow {
  block_index: number;
  part_index: number;
  block_json: string;
}

const SUMMARY_SELECT = `SELECT n.id, n.slug, n.title, n.short_title, n.abbr, n.summary, v.summary AS current_summary, n.type, n.status,
  n.subjects_json, n.primary_subject, n.funding_area, n.initial_citation, n.sort_word, n.keywords_json, n.aliases_json, n.responsible_ministry, n.current_version_id, n.current_valid_from,
  n.document_date, n.origin_kind, n.origin_baseline_version_id, n.origin_last_own_change_date, n.version_count, n.last_change_date, n.last_activity_date
  FROM law_norms n LEFT JOIN law_versions v ON v.norm_id = n.id AND v.version_id = n.current_version_id`;

function summaryFromRow(row: SummaryRow): NormSummary {
  const identity = { title: row.title, shortTitle: row.short_title };
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    shortTitle: row.short_title,
    ...(row.abbr ? { abbr: row.abbr } : {}),
    summary: row.current_summary ?? row.summary,
    type: row.type,
    status: row.status,
    subjects: parseJsonArray(row.subjects_json),
    ...(row.primary_subject ? { primarySubject: row.primary_subject } : {}),
    ...(row.funding_area ? { fundingArea: row.funding_area } : {}),
    ...(row.initial_citation ? { initialCitation: row.initial_citation } : {}),
    keywords: parseJsonArray(row.keywords_json),
    aliases: parseJsonArray(row.aliases_json),
    sortWord: getNormSortWord(identity),
    // Vor der ersten Projektion nach Migration 0008 trägt sort_word den kleingeschriebenen Titel;
    // der berechnete Schlüssel bleibt dann die genauere Angabe.
    sortKey: row.sort_word ?? getNormSortKey(identity),
    ...(row.responsible_ministry ? { responsibleMinistry: row.responsible_ministry } : {}),
    currentVersionId: row.current_version_id,
    currentValidFrom: row.current_valid_from,
    ...(row.document_date ? { documentDate: row.document_date } : {}),
    ...(row.origin_kind ? { originKind: row.origin_kind } : {}),
    ...(row.origin_baseline_version_id ? { originBaselineVersionId: row.origin_baseline_version_id } : {}),
    ...(row.origin_last_own_change_date ? { originLastOwnChangeDate: row.origin_last_own_change_date } : {}),
    versionCount: Number(row.version_count ?? 0),
    ...(row.last_change_date ? { lastChangeDate: row.last_change_date } : {}),
    ...(row.last_activity_date ? { lastActivityDate: row.last_activity_date } : {}),
  };
}

/** Isolate-weiter Cache korpusweiter Metadaten, gültig für einen Sync-Stand (last_sync_at). */
const metaCache: { syncedAt: string | null; entries: Map<string, unknown> } = { syncedAt: null, entries: new Map() };

function assembleRecord(row: NormRow, versionRows: VersionRow[], bodies: Map<string, unknown[]>): NormRecord {
  const meta = parseNormMeta(JSON.parse(row.meta_json), `${row.slug}/meta.json`);
  const history = parseNormHistory(JSON.parse(row.history_json), `${row.slug}/history.json`);
  const versions = versionRows.map((versionRow) => {
    const version = JSON.parse(versionRow.version_json) as Omit<NormVersion, 'body'>;
    return parseNormVersion({ ...version, body: bodies.get(versionRow.version_id) ?? [] }, `${row.slug}/versions/${versionRow.version_id}.json`);
  });
  const record = validateNormRecord({ meta, history, versions }, row.slug);
  validateVersionIntervals(record);
  return record;
}

export function assembleBlocks(rows: BlockRow[]): unknown[] {
  const parts = new Map<number, string[]>();
  for (const row of rows) {
    const list = parts.get(row.block_index) ?? [];
    list[row.part_index] = row.block_json;
    parts.set(row.block_index, list);
  }
  return [...parts.entries()]
    .sort(([left], [right]) => left - right)
    .map(([, pieces]) => JSON.parse(pieces.join('')));
}

export function createD1NormStore(db: D1Database): NormStore {
  // Seite, Zählung und sieben Facetten nutzen denselben Plan dieser Anfrage.
  // Nur beim regulären ODER-Ausdruck impliziert die Schnittmenge bereits MATCH.
  const selections = new WeakMap<SearchQueryPlan, Promise<string[] | undefined>>();
  function textSelection({ plan, match }: SearchCandidateQuery) {
    if (!plan || !match || plan.tokenGroups.length + plan.phrases.length < 2 || match !== buildFtsMatch(plan)) return;
    if (!selections.has(plan)) selections.set(plan, intersectNormIds(db, plan));
    return selections.get(plan);
  }

  const readMeta = async (key: string): Promise<string | null> =>
    (await db.prepare('SELECT value FROM law_runtime_meta WHERE key = ?').bind(key).first<{ value: string }>())?.value ?? null;

  /** Kleine korpusweite Metadaten je Sync-Stand zwischenspeichern (eine Zeile Prüfaufwand je Zugriff). */
  const cachedMeta = async <T>(key: string, loader: () => Promise<T>): Promise<T> => {
    const syncedAt = await readMeta('last_sync_at');
    if (metaCache.syncedAt !== syncedAt) {
      metaCache.syncedAt = syncedAt;
      metaCache.entries.clear();
    }
    if (metaCache.entries.has(key)) return metaCache.entries.get(key) as T;
    const value = await loader();
    metaCache.entries.set(key, value);
    return value;
  };

  const metaJson = async <T>(key: string, fallback: () => Promise<T>): Promise<T> =>
    cachedMeta(key, async () => {
      const raw = await readMeta(key);
      return raw ? (JSON.parse(raw) as T) : fallback();
    });

  const loadVersionRows = async (normId: string): Promise<VersionRow[]> =>
    (await db.prepare('SELECT norm_id, version_id, version_json, full_citation, publication_ref_json FROM law_versions WHERE norm_id = ? ORDER BY valid_from').bind(normId).all<VersionRow>()).results;

  const listSummaries = async (query: NormSummaryQuery = {}): Promise<NormSummary[]> => {
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (limitsToInventory(query)) conditions.push(INVENTORY_SQL);
    if (query.types?.length) {
      conditions.push(`n.type IN (${query.types.map(() => '?').join(', ')})`);
      params.push(...query.types);
    }
    if (query.statuses?.length) {
      conditions.push(`n.status IN (${query.statuses.map(() => '?').join(', ')})`);
      params.push(...query.statuses);
    }
    if (query.subjectSlug) {
      conditions.push('n.id IN (SELECT s.norm_id FROM law_norm_subjects s WHERE s.subject_slug = ?)');
      params.push(query.subjectSlug);
    }
    const where = conditions.length ? ` WHERE ${conditions.join(' AND ')}` : '';
    const rows = await db.prepare(`${SUMMARY_SELECT}${where} ORDER BY ${summaryOrderBy('title')}`).bind(...params).all<SummaryRow>();
    return rows.results.map(summaryFromRow);
  };

  /** WHERE-Klausel einer Seitenabfrage; alle Bedingungen sind indexgestützt oder scannen nur law_norms (schmale Zeilen). */
  const pageConditions = (query: NormPageQuery): { where: string; params: unknown[] } => {
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (limitsToInventory(query)) conditions.push(INVENTORY_SQL);
    if (query.letter) {
      conditions.push('n.index_letter = ?');
      params.push(query.letter);
    }
    if (query.types?.length) {
      conditions.push(`n.type IN (${query.types.map(() => '?').join(', ')})`);
      params.push(...query.types);
    }
    if (query.statuses?.length) {
      conditions.push(`n.status IN (${query.statuses.map(() => '?').join(', ')})`);
      params.push(...query.statuses);
    }
    if (query.originKind) {
      conditions.push('n.origin_kind = ?');
      params.push(query.originKind);
    }
    if (query.subjectSlug) {
      conditions.push('n.id IN (SELECT s.norm_id FROM law_norm_subjects s WHERE s.subject_slug = ?)');
      params.push(query.subjectSlug);
    }
    if (query.subject) {
      conditions.push('n.id IN (SELECT s.norm_id FROM law_norm_subjects s WHERE s.subject = ?)');
      params.push(query.subject);
    }
    const text = normalizeQueryText(query.q);
    if (text) {
      const pattern = `%${text.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_')}%`;
      conditions.push("(n.sort_title LIKE ? ESCAPE '\\' OR lower(n.short_title) LIKE ? ESCAPE '\\' OR lower(n.abbr) LIKE ? ESCAPE '\\' OR n.id IN (SELECT k.norm_id FROM law_norm_keywords k WHERE lower(k.keyword) LIKE ? ESCAPE '\\'))");
      params.push(pattern, pattern, pattern, pattern);
    }
    return { where: conditions.length ? ` WHERE ${conditions.join(' AND ')}` : '', params };
  };

  const pageSummaries = async (query: NormPageQuery): Promise<NormPage> => {
    const { page, pageSize } = normalizePage(query.page, query.pageSize);
    const { where, params } = pageConditions(query);
    const total = Number((await db.prepare(`SELECT COUNT(*) AS total FROM law_norms n${where}`).bind(...params).first<{ total: number }>())?.total ?? 0);
    const pageCount = Math.max(1, Math.ceil(total / pageSize));
    const current = Math.min(page, pageCount);
    const rows = await db.prepare(`${SUMMARY_SELECT}${where} ORDER BY ${summaryOrderBy(query.sort)} LIMIT ? OFFSET ?`).bind(...params, pageSize, (current - 1) * pageSize).all<SummaryRow>();
    return { items: rows.results.map(summaryFromRow), total, page: current, pageSize, pageCount };
  };

  return {
    kind: 'd1',
    listNormSummaries: listSummaries,
    async listNormSummariesByType(type) {
      return listSummaries({ types: [type] });
    },
    queryNormSummaries: pageSummaries,
    async listIndexLetters(query = {}) {
      const mapRows = (rows: Array<{ letter: string; count: number }>): IndexLetterCount[] => rows.map((row) => ({ letter: row.letter, count: Number(row.count) }));
      if (!query.types?.length && !query.subjectSlug && !query.originKind && !query.includeInheritedAmendments) {
        // Buchstabengruppen der Grundmenge: eine Aggregatzeile je Buchstabe, je Sync-Stand gecacht.
        return cachedMeta('index_letters_inventory', async () =>
          mapRows((await db.prepare(`SELECT n.index_letter AS letter, COUNT(*) AS count FROM law_norms n WHERE ${INVENTORY_SQL} GROUP BY n.index_letter ORDER BY n.index_letter`).all<{ letter: string; count: number }>()).results));
      }
      // Zähler eines Verzeichnisses: dieselben indexgestützten Bedingungen wie die Seitenabfrage.
      const { where, params } = pageConditions({ types: query.types, subjectSlug: query.subjectSlug, originKind: query.originKind, includeInheritedAmendments: query.includeInheritedAmendments });
      return mapRows((await db.prepare(`SELECT n.index_letter AS letter, COUNT(*) AS count FROM law_norms n${where} GROUP BY n.index_letter ORDER BY n.index_letter`).bind(...params).all<{ letter: string; count: number }>()).results);
    },
    async listKeywordIndex(letter, query = {}) {
      const { page, pageSize } = normalizePage(query.page, query.pageSize ?? KEYWORD_PAGE_SIZE);
      const text = normalizeQueryText(query.q);
      const conditions = ['k.index_letter = ?'];
      const params: unknown[] = [letter];
      if (query.kinds?.length) {
        conditions.push(`k.kind IN (${query.kinds.map(() => '?').join(', ')})`);
        params.push(...query.kinds);
      }
      if (text) {
        conditions.push("lower(k.keyword) LIKE ? ESCAPE '\\'");
        params.push(`%${text.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_')}%`);
      }
      const where = conditions.join(' AND ');
      const total = Number((await db.prepare(`SELECT COUNT(DISTINCT k.keyword) AS total FROM law_norm_keywords k WHERE ${where}`).bind(...params).first<{ total: number }>())?.total ?? 0);
      const pageCount = Math.max(1, Math.ceil(total / pageSize));
      const current = Math.min(page, pageCount);
      const keywordRows = await db.prepare(`SELECT k.keyword FROM law_norm_keywords k WHERE ${where} GROUP BY k.keyword ORDER BY k.keyword LIMIT ? OFFSET ?`).bind(...params, pageSize, (current - 1) * pageSize).all<{ keyword: string }>();
      const keywords = keywordRows.results.map((row) => row.keyword);
      const entries = new Map<string, KeywordIndexEntry>(keywords.map((keyword) => [keyword, { keyword, norms: [] }]));
      if (keywords.length > 0) {
        // Die Seite ist in SQL-Sortierung ein zusammenhängender Bereich: BETWEEN statt einer
        // IN-Liste (D1 erlaubt höchstens 100 Parameter); der Filter gilt erneut, damit
        // zwischenliegende Stichwörter ohne Treffer nicht mitgelesen werden.
        const rows = await db.prepare(`SELECT k.keyword, n.slug, n.short_title FROM law_norm_keywords k JOIN law_norms n ON n.id = k.norm_id WHERE ${where} AND k.keyword BETWEEN ? AND ? ORDER BY k.keyword, ${SORT_WORD_SQL}, n.slug`).bind(...params, keywords[0], keywords[keywords.length - 1]).all<{ keyword: string; slug: string; short_title: string }>();
        for (const row of rows.results) {
          const entry = entries.get(row.keyword);
          if (entry && !entry.norms.some((norm) => norm.slug === row.slug)) entry.norms.push({ slug: row.slug, shortTitle: row.short_title });
        }
      }
      return { entries: [...entries.values()].sort((left, right) => left.keyword.localeCompare(right.keyword, 'de')), total, page: current, pageSize, pageCount };
    },
    async countByOriginKind() {
      // Herkunftszahlen beschreiben dieselbe Grundmenge wie die Verzeichnisse; sonst nennt die
      // Kachel „übernommen“ eine Zahl, die keine Liste der Website zeigt.
      return cachedMeta('origin_counts_inventory', async () =>
        Object.fromEntries((await db.prepare(`SELECT n.origin_kind, COUNT(*) AS count FROM law_norms n WHERE ${INVENTORY_SQL} GROUP BY n.origin_kind`).all<{ origin_kind: NormOriginKind | null; count: number }>()).results
          .filter((row) => row.origin_kind)
          .map((row) => [row.origin_kind as NormOriginKind, Number(row.count)])) as Partial<Record<NormOriginKind, number>>);
    },
    async getNormSummaries(slugs) {
      const summaries = new Map<string, NormSummary>();
      for (const chunk of chunked([...new Set(slugs)], 80)) {
        const rows = await db.prepare(`${SUMMARY_SELECT} WHERE n.slug IN (${chunk.map(() => '?').join(', ')})`).bind(...chunk).all<SummaryRow>();
        for (const row of rows.results) summaries.set(row.slug, summaryFromRow(row));
      }
      return summaries;
    },
    async listVersionSummaries({ slugs } = {}) {
      const select = 'SELECT n.slug, v.version_id, v.valid_from, v.temporal_kind FROM law_versions v JOIN law_norms n ON n.id = v.norm_id';
      const map = (rows: Array<{ slug: string; version_id: string; valid_from: string; temporal_kind: string }>): NormVersionSummary[] =>
        rows.map((row) => ({ slug: row.slug, versionId: row.version_id, validFrom: row.valid_from, temporalKind: row.temporal_kind as NormVersionSummary['temporalKind'] }));
      if (!slugs) return map((await db.prepare(`${select} ORDER BY n.slug, v.valid_from`).all<{ slug: string; version_id: string; valid_from: string; temporal_kind: string }>()).results);
      const summaries: NormVersionSummary[] = [];
      for (const chunk of chunked([...new Set(slugs)], 80)) {
        const rows = await db.prepare(`${select} WHERE n.slug IN (${chunk.map(() => '?').join(', ')}) ORDER BY n.slug, v.valid_from`).bind(...chunk).all<{ slug: string; version_id: string; valid_from: string; temporal_kind: string }>();
        summaries.push(...map(rows.results));
      }
      return summaries;
    },
    async listChanges({ changeTypes, until, after, order, limit, distinctNorms = false }) {
      if (changeTypes.length === 0 || limit <= 0) return [];
      // Bei einer Berichtigung zählt die Veröffentlichung, sonst bei der
      // Erstfassung der belegte Geltungsbeginn, auch bei einer Teilgeltung.
      const effectDate = changeTypes.includes('initial')
        ? "CASE WHEN h.change_type = 'initial' AND n.type = 'berichtigung' THEN n.publication_date WHEN h.change_type = 'initial' THEN n.effective_date ELSE h.change_date END" : 'h.change_date';
      const conditions = [`h.change_type IN (${changeTypes.map(() => '?').join(', ')})`, `${effectDate} IS NOT NULL`];
      const params: unknown[] = [...changeTypes];
      if (until) {
        conditions.push(`${effectDate} <= ?`);
        params.push(until);
      }
      if (after) {
        conditions.push(`${effectDate} > ?`);
        params.push(after);
      }
      const direction = order === 'asc' ? 'ASC' : 'DESC';
      // Bei Änderung schon zum ersten Geltungstag tritt die Norm erstmals in Kraft.
      // Die ungekürzte Historie enthält weiterhin beide Belege.
      const rank = distinctNorms
        ? `, row_number() OVER (PARTITION BY h.norm_id ORDER BY ${effectDate} ${direction},
            (h.change_type = 'initial') DESC, h.change_type, h.title, h.entry_index) AS rn`
        : '';
      const select = `SELECT n.slug, n.title, n.short_title, n.type, n.origin_kind, n.sort_title, ${effectDate} AS change_date,
        h.change_type, h.title AS entry_title, h.citation, h.note, h.affecting_version_id, h.related_norm${rank}
        FROM law_norm_history h JOIN law_norms n ON n.id = h.norm_id WHERE ${conditions.join(' AND ')}`;
      const sql = distinctNorms
        ? `SELECT * FROM (${select}) WHERE rn = 1 ORDER BY change_date ${direction}, sort_title, slug LIMIT ?`
        : `${select} ORDER BY ${effectDate} ${direction}, n.sort_title, n.slug LIMIT ?`;
      const rows = await db.prepare(sql).bind(...params, limit).all<Record<string, string | null>>();
      return rows.results.map((row) => ({
        slug: row.slug as string,
        normTitle: row.title as string,
        normShortTitle: row.short_title as string,
        type: row.type as NormType,
        ...(row.origin_kind ? { originKind: row.origin_kind as NormOriginKind } : {}),
        date: row.change_date as string,
        changeType: row.change_type as HistoryEntryType,
        title: row.entry_title as string,
        citation: row.citation as string,
        ...(row.note ? { note: row.note } : {}),
        affectingVersionId: row.affecting_version_id,
        relatedNorm: row.related_norm,
      }));
    },
    async listSubjectSummaries() {
      return metaJson<SubjectSummary[]>('subject_groups_json', async () => {
        const rows = await db.prepare(`SELECT s.subject, s.subject_slug, COUNT(*) AS norm_count FROM law_norm_subjects s JOIN law_norms n ON n.id = s.norm_id WHERE ${INVENTORY_SQL} GROUP BY s.subject_slug, s.subject`).all<{ subject: string; subject_slug: string; norm_count: number }>();
        // Ohne die vorberechnete Übersicht: Reihenfolge und Nummern aus der amtlichen Systematik.
        return rows.results
          .map((row) => ({ name: row.subject, slug: row.subject_slug, ...subjectFacts(row.subject), normCount: Number(row.norm_count) }))
          .sort((left, right) => compareSubjects(left.name, right.name));
      });
    },
    async listSubjectAreas() {
      return metaJson<SubjectAreaSummary[]>('subject_areas_json', async () => []);
    },
    async getCorpusStats() {
      return metaJson<CorpusStats>('corpus_stats_json', async () => {
        // Ersatzweg ohne vorberechnete Zeile: dieselbe Grundmenge wie die Verzeichnisse.
        const row = await db.prepare(`SELECT (SELECT COUNT(*) FROM law_norms n WHERE ${INVENTORY_SQL}) AS norm_count,
          (SELECT COUNT(*) FROM law_norms n WHERE ${INVENTORY_SQL} AND n.status = 'in-force') AS in_force,
          (SELECT COUNT(*) FROM law_norms n WHERE NOT (${INVENTORY_SQL})) AS inherited_amendments,
          (SELECT COUNT(*) FROM law_publications) AS publication_count`).first<{ norm_count: number; in_force: number; inherited_amendments: number; publication_count: number }>();
        const types = await db.prepare(`SELECT DISTINCT n.type FROM law_norms n WHERE ${INVENTORY_SQL} ORDER BY n.type`).all<{ type: NormType }>();
        const statuses = await db.prepare(`SELECT DISTINCT n.status FROM law_norms n WHERE ${INVENTORY_SQL} ORDER BY n.status`).all<{ status: NormStatus }>();
        return {
          normCount: Number(row?.norm_count ?? 0),
          inForceCount: Number(row?.in_force ?? 0),
          inheritedAmendmentCount: Number(row?.inherited_amendments ?? 0),
          publicationCount: Number(row?.publication_count ?? 0),
          types: types.results.map((entry) => entry.type),
          statuses: statuses.results.map((entry) => entry.status),
        };
      });
    },
    async listSearchSuggestions() {
      const rows = await db.prepare('SELECT slug, title, short_title, abbr, aliases_json, keywords_json, type FROM law_norms ORDER BY title, slug').all<{ slug: string; title: string; short_title: string; abbr: string | null; aliases_json: string; keywords_json: string; type: NormType }>();
      return rows.results.map((row) => ({
        slug: row.slug,
        url: getNormUrl(row.slug),
        title: toDisplayText(row.title),
        shortTitle: toDisplayText(row.short_title),
        abbr: toDisplayText(row.abbr ?? ''),
        aliases: parseJsonArray(row.aliases_json),
        ...suggestionCompounds(parseJsonArray(row.keywords_json)),
        typeLabel: formatNormType(row.type),
      })).sort((left, right) => left.title.localeCompare(right.title, 'de'));
    },
    async getSearchFilters() {
      const filters = await metaJson<SearchFilterOptions>('search_filters_json', async () =>
        buildFilterOptions((await listSummaries()).map((summary) => ({ meta: { type: summary.type, status: summary.status, subjects: summary.subjects, responsibleMinistry: summary.responsibleMinistry } })) as NormRecord[]));
      const documentCount = await cachedMeta('search_document_count', async () => {
        const raw = await readMeta('search_document_count');
        if (raw) return Number(raw);
        return Number((await db.prepare('SELECT COUNT(*) AS total FROM law_versions').first<{ total: number }>())?.total ?? 0);
      });
      return { filters, documentCount };
    },
    async listSearchPublications() {
      return metaJson<SearchPublication[]>('search_publications_json', async () => buildSearchPublications(await this.listPublications()));
    },
    async getNorm(slug, bodies = 'current') {
      const row = await db.prepare('SELECT id, slug, meta_json, history_json FROM law_norms WHERE slug = ?').bind(slug).first<NormRow>();
      if (!row) return null;
      const versionRows = await loadVersionRows(row.id);
      const skeleton = assembleRecord(row, versionRows, new Map());
      const wanted = selectedVersionIds(skeleton, bodies);
      const bodyMap = new Map<string, unknown[]>();
      for (const versionId of wanted) {
        const rows = await db.prepare('SELECT block_index, part_index, block_json FROM law_version_blocks WHERE norm_id = ? AND version_id = ? ORDER BY block_index, part_index').bind(row.id, versionId).all<BlockRow>();
        bodyMap.set(versionId, assembleBlocks(rows.results));
      }
      return assembleRecord(row, versionRows, bodyMap);
    },
    async getDerived(slug) {
      const row = await db.prepare(`SELECT d.relations_json, d.recommendations_json, d.origin_json, d.text_references_json, d.portal_links_json
        FROM law_norm_derived d JOIN law_norms n ON n.id = d.norm_id WHERE n.slug = ?`).bind(slug).first<Record<string, string>>();
      if (!row) return null;
      return {
        relations: JSON.parse(row.relations_json),
        recommendations: JSON.parse(row.recommendations_json),
        origin: JSON.parse(row.origin_json),
        textReferences: JSON.parse(row.text_references_json),
        portalLinks: JSON.parse(row.portal_links_json),
      };
    },
    async getFullCitation(slug, versionId) {
      const row = await db.prepare('SELECT v.full_citation FROM law_versions v JOIN law_norms n ON n.id = v.norm_id WHERE n.slug = ? AND v.version_id = ?').bind(slug, versionId).first<{ full_citation: string | null }>();
      return row?.full_citation ?? undefined;
    },
    async getVersionSources(slug, related) {
      const sources: VersionSources = new Map();
      for (const chunk of chunked([...new Set([slug, ...related])], 80)) {
        const rows = await db.prepare(`SELECT n.slug, n.type, v.version_id, v.publication_ref_json,
          CASE WHEN n.slug = ? THEN v.full_citation END AS full_citation
          FROM law_norms n JOIN law_versions v ON v.norm_id = n.id
          WHERE n.slug IN (${chunk.map(() => '?').join(', ')}) AND (n.slug = ? OR v.publication_ref_json IS NOT NULL)`)
          .bind(slug, ...chunk, slug).all<VersionRow & { slug: string; type: NormType }>();
        for (const row of rows.results) {
          const entries = sources.get(row.slug) ?? [];
          entries.push({
            versionId: row.version_id, type: row.type, fullCitation: row.full_citation ?? undefined,
            reference: row.publication_ref_json ? JSON.parse(row.publication_ref_json) : undefined,
          });
          sources.set(row.slug, entries);
        }
      }
      return sources;
    },
    async getPublicationReference(slug, versionId) {
      const row = await db.prepare('SELECT v.publication_ref_json FROM law_versions v JOIN law_norms n ON n.id = v.norm_id WHERE n.slug = ? AND v.version_id = ?').bind(slug, versionId).first<{ publication_ref_json: string | null }>();
      return row?.publication_ref_json ? JSON.parse(row.publication_ref_json) as NormPublicationReference : undefined;
    },
    async listPublications({ limit } = {}) {
      // Nur law_publications; der Normenbestand wird dafür nicht gelesen.
      // Reihenfolge wie comparePublicationsNewestFirst: Datum, Blatt, Ausgabennummer numerisch –
      // sonst stünde „9“ hinter „10“ und ein Datum als Ausgabenbezeichnung an falscher Stelle.
      const order = 'ORDER BY publication_date DESC, publication, CAST(issue AS INTEGER) DESC, issue DESC';
      const statement = limit
        ? db.prepare(`SELECT publication_json FROM law_publications ${order} LIMIT ?`).bind(limit)
        : db.prepare(`SELECT publication_json FROM law_publications ${order}`);
      const rows = await statement.all<{ publication_json: string }>();
      return rows.results.map((row) => JSON.parse(row.publication_json) as Verkuendung);
    },
    async getPublication(slug) {
      const row = await db.prepare('SELECT publication_json FROM law_publications WHERE slug = ?').bind(slug).first<{ publication_json: string }>();
      return row ? JSON.parse(row.publication_json) as Verkuendung : null;
    },
    async getSearchDocuments(slugs, unitsMatch, { unitsPerNorm = 8 } = {}) {
      if (slugs.length === 0) return [];
      // D1 erlaubt höchstens 100 gebundene Parameter je Anfrage (lokale SQLite-
      // Builds teils weniger); Kandidatenlisten werden deshalb in Blöcken abgefragt.
      const documents: Array<{ norm_id: string; version_id: string; document_json: string }> = [];
      const units: Array<Record<string, string>> = [];
      const unitColumns = 'norm_id, version_id, provision_path, anchor, block_type, references_json, label, heading, body';
      for (const chunk of chunked(slugs, 80)) {
        const placeholders = chunk.map(() => '?').join(', ');
        documents.push(...(await db.prepare(`SELECT d.norm_id, d.version_id, d.document_json FROM law_search_documents d JOIN law_norms n ON n.id = d.norm_id WHERE n.slug IN (${placeholders})`).bind(...chunk).all<{ norm_id: string; version_id: string; document_json: string }>()).results);
        if (unitsMatch === undefined) continue;
        // Je Vorschrift nur die bestbewerteten Einheiten: die Seite braucht Trefferstelle und
        // Ausschnitt, nicht den ganzen Normtext (Fensterfunktion statt aller passenden Zeilen).
        units.push(...(unitsMatch === null
          // Ohne Suchausdruck über die relationale Tabelle und ihren Slug-Index, nicht über den FTS-Index.
          ? (await db.prepare(`SELECT ${unitColumns} FROM (SELECT ${unitColumns}, slug, row_number() OVER (PARTITION BY slug ORDER BY CAST(provision_path AS INTEGER)) AS rn FROM law_search_units WHERE slug IN (${placeholders})) WHERE rn <= ?`).bind(...chunk, unitsPerNorm).all<Record<string, string>>()).results
          : (await db.prepare(`SELECT ${unitColumns} FROM (SELECT ${unitColumns}, slug, row_number() OVER (PARTITION BY slug ORDER BY rank) AS rn FROM law_search WHERE law_search MATCH ? AND slug IN (${placeholders})) WHERE rn <= ?`).bind(unitsMatch, ...chunk, unitsPerNorm).all<Record<string, string>>()).results));
      }
      const unitsByKey = new Map<string, SearchUnitRow[]>();
      for (const unit of units) {
        const key = `${unit.norm_id}:${unit.version_id}`;
        const list = unitsByKey.get(key) ?? [];
        list.push({
          normId: unit.norm_id,
          versionId: unit.version_id,
          unitIndex: Number(unit.provision_path),
          anchor: unit.anchor,
          blockType: unit.block_type,
          label: unit.label,
          heading: unit.heading,
          body: unit.body,
          ...(unit.references_json ? { references: JSON.parse(unit.references_json) } : {}),
        });
        unitsByKey.set(key, list);
      }
      return documents.map((row) => ({
        document: JSON.parse(row.document_json) as SearchIndexDocument,
        units: (unitsByKey.get(`${row.norm_id}:${row.version_id}`) ?? []).sort((left, right) => left.unitIndex - right.unitIndex),
      }));
    },
    async searchCandidates(query) {
      const { match, limit, offset } = query;
      // Zitierte Ausgaben stehen als unmittelbare Treffer vor der Volltextliste; sie werden
      // aus der übrigen Zählung ausgenommen, damit keine Vorschrift doppelt zählt.
      // D1 bindet höchstens 100 Werte je Abfrage; die Direkttreffer einer zitierten Ausgabe
      // stehen zweimal in den Bedingungen (Ausnahme und Ausschluss) und bleiben deshalb knapp.
      const cited = [...new Set(query.citedSlugs ?? [])].slice(0, 20);
      let direct: string[] = [];
      if (cited.length > 0) {
        const base = candidateFilterSql({ ...query, plan: undefined, citedSlugs: [], includeAmendments: true });
        const rows = await db.prepare(`SELECT n.slug FROM law_norms n WHERE n.slug IN (${cited.map(() => '?').join(', ')})${base.sql} ORDER BY n.sort_title, n.slug`).bind(...cited, ...base.params).all<{ slug: string }>();
        direct = rows.results.map((row) => row.slug);
      }
      const headSlugs = direct.slice(offset, offset + limit);
      const rest = limit - headSlugs.length;
      const restOffset = Math.max(0, offset - direct.length);
      // Alle Filter über die schmalen, indizierten Spalten der Projektion; nichts wird
      // nachträglich verworfen, damit total dieselbe Menge zählt wie die Trefferliste.
      const textIds = await textSelection(query);
      const { sql: filterSql, params: filterParams } = candidateFilterSql({ ...query, excludeSlugs: [...(query.excludeSlugs ?? []), ...direct] }, textIds);
      const plan = query.plan;
      // Für höchstens eine mögliche Norm ist keine Rangfolge zu berechnen.
      if (match && (!textIds || textIds.length > 1)) {
        const rankParams: Array<string | number> = [];
        const identity = (plan?.identityValues ?? []).map(() => '(n.abbr = ? COLLATE NOCASE OR n.short_title = ? COLLATE NOCASE OR n.title = ? COLLATE NOCASE)').join(' OR ');
        for (const value of plan?.identityValues ?? []) rankParams.push(value, value, value);
        const titleMatch = plan ? planTitleMatch(plan) : null;
        if (titleMatch) rankParams.push(titleMatch);
        const unitMatch = plan ? planUnitMatch(plan) : null;
        if (unitMatch) rankParams.push(unitMatch);
        const columns = [
          `${identity ? `max(CASE WHEN ${identity} THEN 1 ELSE 0 END)` : '0'} AS identity`,
          `${titleMatch ? 'max(CASE WHEN n.id IN (SELECT norm_id FROM law_search WHERE law_search MATCH ?) THEN 1 ELSE 0 END)' : '0'} AS title_hit`,
          `${unitMatch ? 'max(CASE WHEN s.rowid IN (SELECT rowid FROM law_search WHERE law_search MATCH ?) THEN 1 ELSE 0 END)' : '0'} AS unit_hit`,
          'min(s.rank) AS best',
          'max(n.is_amendment) AS is_amendment',
          'min(n.sort_title) AS sort_title',
          'max(n.last_change_date) AS last_change_date',
          'max(n.current_valid_from) AS valid_from',
          'max(n.publication_date) AS publication_date',
        ].join(', ');
        const source = `FROM law_search s JOIN law_norms n ON n.id = s.norm_id WHERE law_search MATCH ?${filterSql}`;
        const page = rest > 0
          ? await db.prepare(`SELECT s.slug, ${columns} ${source} AND rank MATCH '${SEARCH_RANK_WEIGHTS}' GROUP BY s.slug ORDER BY ${rankedOrderBy(query.sort)} LIMIT ? OFFSET ?`)
            .bind(...rankParams, match, ...filterParams, rest, restOffset).all<{ slug: string }>()
          : { results: [] as Array<{ slug: string }> };
        const total = await (textIds
          ? db.prepare(`SELECT count(*) AS total FROM law_norms n WHERE 1 = 1${filterSql}`).bind(...filterParams)
          : db.prepare(`SELECT count(DISTINCT s.slug) AS total ${source}`).bind(match, ...filterParams)
        ).first<{ total: number }>();
        return { slugs: [...headSlugs, ...page.results.map((row) => row.slug)], total: direct.length + Number(total?.total ?? 0) };
      }
      // Ohne Suchausdruck oder ohne Rangvergleich genügt die relationale Auswahl.
      const rows = rest > 0
        ? await db.prepare(`SELECT n.slug FROM law_norms n WHERE 1 = 1${filterSql} ORDER BY ${browseOrderBy(query.sort)} LIMIT ? OFFSET ?`).bind(...filterParams, rest, restOffset).all<{ slug: string }>()
        : { results: [] as Array<{ slug: string }> };
      const total = await db.prepare(`SELECT count(*) AS total FROM law_norms n WHERE 1 = 1${filterSql}`).bind(...filterParams).first<{ total: number }>();
      return { slugs: [...headSlugs, ...rows.results.map((row) => row.slug)], total: direct.length + Number(total?.total ?? 0) };
    },
    async countSearchFacets(query) {
      // Je Facette eine Gruppierung über dieselbe Auswahl, ohne die eigene Bedingung: so bleiben
      // Geschwisterwerte wählbar. Alle sieben Abfragen gehen als ein Stapel an die Datenbank.
      const textIds = await textSelection(query);
      const statements = SEARCH_FACETS.map((facet) => {
        const source = SEARCH_FACET_SOURCES[facet];
        const { sql, params } = candidateFilterSql({ ...query, ...source.clear, excludeSlugs: [] }, textIds);
        return query.match && !textIds
          ? db.prepare(`SELECT ${source.column} AS value, count(DISTINCT s.slug) AS count FROM law_search s JOIN law_norms n ON n.id = s.norm_id${source.join} WHERE law_search MATCH ?${sql} GROUP BY ${source.column}`).bind(query.match, ...params)
          : db.prepare(`SELECT ${source.column} AS value, count(DISTINCT n.slug) AS count FROM law_norms n${source.join} WHERE 1 = 1${sql} GROUP BY ${source.column}`).bind(...params);
      });
      const results = await db.batch<{ value: string | null; count: number }>(statements);
      return Object.fromEntries(SEARCH_FACETS.map((facet, index) => [
        facet,
        Object.fromEntries((results[index]?.results ?? []).filter((row) => row.value).map((row) => [String(row.value), Number(row.count)])),
      ])) as SearchFacetCounts;
    },
    async getRuntimeMeta(key) {
      return readMeta(key);
    },
    async getProjectionFingerprint() {
      return (await readMeta('projection_fingerprint')) ?? (await readMeta('last_sync_at')) ?? 'unbekannt';
    },
    async getNormLabels(slugs) {
      const labels = new Map<string, { title: string; shortTitle: string }>();
      const unique = [...new Set(slugs)];
      for (let index = 0; index < unique.length; index += 50) {
        const chunk = unique.slice(index, index + 50);
        const rows = await db.prepare(`SELECT slug, title, short_title FROM law_norms WHERE slug IN (${chunk.map(() => '?').join(', ')})`).bind(...chunk).all<{ slug: string; title: string; short_title: string }>();
        for (const row of rows.results) labels.set(row.slug, { title: row.title, shortTitle: row.short_title });
      }
      return labels;
    },
  };
}

// ---------------------------------------------------------------------------
// Dateivariante (Entwicklung, Prerendering, Tests)
// ---------------------------------------------------------------------------

export interface FileStoreSources {
  loadAllNorms(): Promise<NormRecord[]>;
  loadAllVerkuendungen(): Promise<Verkuendung[]>;
  /** Redaktionelles Stichwortregister; ohne Quelle bleibt der Registerteil des A–Z leer. */
  loadRegister?(): Promise<KeywordRegister>;
  loadTopics?(): Promise<Array<{ slug: string; title: string; rechtsgrundlagen?: Array<{ normSlug?: string }> }>>;
  loadPressReleases?(): Promise<Array<{ slug: string; title: string; date: string; relatedNormSlugs?: string[] }>>;
  topicUrl?(slug: string): string;
  pressReleaseUrl?(slug: string): string;
  buildSearchDocument?(record: NormRecord, version: NormVersion, lookup: DerivedContext['lookup'], reference?: NormPublicationReference): SearchIndexDocument;
}

export function createFileNormStore(sources: FileStoreSources): NormStore {
  let contextPromise: Promise<DerivedContext> | null = null;
  let summariesPromise: Promise<NormSummary[]> | null = null;
  const context = (): Promise<DerivedContext> => {
    contextPromise ??= (async () => {
      const [norms, publications, topics, pressReleases] = await Promise.all([
        sources.loadAllNorms(),
        sources.loadAllVerkuendungen(),
        sources.loadTopics?.() ?? Promise.resolve([]),
        sources.loadPressReleases?.() ?? Promise.resolve([]),
      ]);
      return buildDerivedContext({ norms, publications, topics, pressReleases, topicUrl: sources.topicUrl, pressReleaseUrl: sources.pressReleaseUrl });
    })();
    return contextPromise;
  };
  const summaries = (): Promise<NormSummary[]> => {
    summariesPromise ??= (async () => {
      const { norms } = await context();
      return norms.map((record) => summarizeNormRecord(record, norms)).sort(compareSummaryTitles);
    })();
    return summariesPromise;
  };
  const find = async (slug: string): Promise<NormRecord | null> => (await context()).lookup.get(slug) ?? null;

  /** Vollständige Datensätze der Grundmenge (Sachgebietszähler, Bestandszahlen). */
  const inventoryRecords = async (): Promise<NormRecord[]> => {
    const inventorySlugs = new Set((await summaries()).filter(inInventory).map((summary) => summary.slug));
    return (await context()).norms.filter((record) => inventorySlugs.has(record.meta.slug));
  };
  const registerPromise = sources.loadRegister?.() ?? Promise.resolve({ entries: [] } as KeywordRegister);
  const registerBySlug = (): Promise<Map<string, string[]>> => registerPromise.then(registerKeywordsBySlug);
  /** Grundmenge wie in SQL: übernommene Änderungsvorschriften nur auf ausdrückliche Auswahl. */
  const inInventory = (summary: NormSummary): boolean => !isInheritedAmendment({ type: summary.type, originKind: summary.originKind });
  /**
   * Alle Suchdokumente des Bestands (eine je Fassung). Nur die Dateivariante baut sie – sie liest
   * ohnehin unmittelbar aus content/; die D1-Variante lädt nie den vollständigen Korpus.
   */
  let searchDocumentsPromise: Promise<SearchIndexDocument[]> | null = null;
  const allSearchDocuments = (): Promise<SearchIndexDocument[]> => {
    searchDocumentsPromise ??= (async () => {
      const ctx = await context();
      const build = sources.buildSearchDocument;
      if (!build) return [];
      return ctx.norms.flatMap((record) => record.versions.map((version) =>
        build(record, version, ctx.lookup, ctx.publicationReferences.get(`${record.meta.slug}:${version.versionId}`))));
    })();
    return searchDocumentsPromise;
  };

  const filterSummaries = async (query: NormSummaryQuery = {}): Promise<NormSummary[]> =>
    (await summaries()).filter((summary) =>
      (!limitsToInventory(query) || inInventory(summary))
      && (!query.types?.length || query.types.includes(summary.type))
      && (!query.statuses?.length || query.statuses.includes(summary.status))
      && (!query.subjectSlug || summary.subjects.some((subject) => getSubjectSlug(subject) === query.subjectSlug)));

  /** Stichworteinträge einer Übersichtszeile mit Herkunft – dieselbe Rangfolge wie im Sync. */
  const keywordEntriesWithKind = (summary: NormSummary, register: Map<string, string[]>): Array<{ keyword: string; kind: KeywordKind }> => {
    const sources_: Array<[KeywordKind, Array<string | undefined>]> = [
      ['register', register.get(summary.slug) ?? []],
      ['abbr', [summary.abbr]],
      ['short-title', [summary.shortTitle]],
      ['derived', summary.keywords],
    ];
    const seen = new Set<string>();
    const entries: Array<{ keyword: string; kind: KeywordKind }> = [];
    for (const [kind, values] of sources_) {
      for (const value of values) {
        const keyword = typeof value === 'string' ? value.trim() : '';
        if (keyword.length < 2 || seen.has(keyword)) continue;
        seen.add(keyword);
        entries.push({ keyword, kind });
      }
    }
    return entries;
  };
  const keywordEntriesOf = (summary: NormSummary): string[] =>
    [...new Set([summary.abbr, summary.shortTitle, ...summary.keywords].map((value) => (typeof value === 'string' ? value.trim() : '')).filter((value) => value.length >= 2))];
  const matchesText = (summary: NormSummary, text: string): boolean =>
    [summary.title, summary.shortTitle, summary.abbr ?? '', ...keywordEntriesOf(summary)].some((value) => value.toLocaleLowerCase('de-DE').includes(text));

  return {
    kind: 'files',
    listNormSummaries: filterSummaries,
    async listNormSummariesByType(type) {
      return filterSummaries({ types: [type] });
    },
    async queryNormSummaries(query) {
      const { page, pageSize } = normalizePage(query.page, query.pageSize);
      const text = normalizeQueryText(query.q);
      const all = (await filterSummaries(query)).filter((summary) =>
        (!query.letter || getGermanIndexLetter(summary.sortWord) === query.letter)
        && (!query.originKind || summary.originKind === query.originKind)
        && (!query.subject || summary.subjects.includes(query.subject))
        && (!text || matchesText(summary, text)));
      if (query.sort === 'activity') all.sort(compareByActivity);
      const pageCount = Math.max(1, Math.ceil(all.length / pageSize));
      const current = Math.min(page, pageCount);
      return { items: all.slice((current - 1) * pageSize, current * pageSize), total: all.length, page: current, pageSize, pageCount };
    },
    async listIndexLetters(query = {}) {
      const counts = new Map<string, number>();
      const scoped = (await filterSummaries({ types: query.types, subjectSlug: query.subjectSlug, includeInheritedAmendments: query.includeInheritedAmendments }))
        .filter((summary) => !query.originKind || summary.originKind === query.originKind);
      for (const summary of scoped) {
        const letter = getGermanIndexLetter(summary.sortWord);
        counts.set(letter, (counts.get(letter) ?? 0) + 1);
      }
      return [...counts.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([letter, count]) => ({ letter, count }));
    },
    async listKeywordIndex(letter, query = {}) {
      const { page, pageSize } = normalizePage(query.page, query.pageSize ?? KEYWORD_PAGE_SIZE);
      const text = normalizeQueryText(query.q);
      const kinds = query.kinds?.length ? new Set<KeywordKind>(query.kinds) : null;
      const register = await registerBySlug();
      const entries = new Map<string, KeywordIndexEntry>();
      for (const summary of await summaries()) {
        for (const { keyword, kind } of keywordEntriesWithKind(summary, register)) {
          if (kinds && !kinds.has(kind)) continue;
          if (getGermanIndexLetter(keyword) !== letter || (text && !keyword.toLocaleLowerCase('de-DE').includes(text))) continue;
          const entry = entries.get(keyword) ?? { keyword, norms: [] };
          if (!entry.norms.some((norm) => norm.slug === summary.slug)) entry.norms.push({ slug: summary.slug, shortTitle: summary.shortTitle });
          entries.set(keyword, entry);
        }
      }
      const all = [...entries.values()].sort((left, right) => left.keyword.localeCompare(right.keyword, 'de'));
      const pageCount = Math.max(1, Math.ceil(all.length / pageSize));
      const current = Math.min(page, pageCount);
      return { entries: all.slice((current - 1) * pageSize, current * pageSize), total: all.length, page: current, pageSize, pageCount };
    },
    async countByOriginKind() {
      const counts: Partial<Record<NormOriginKind, number>> = {};
      for (const summary of await summaries()) {
        if (summary.originKind && inInventory(summary)) counts[summary.originKind] = (counts[summary.originKind] ?? 0) + 1;
      }
      return counts;
    },
    async getNormSummaries(slugs) {
      const wanted = new Set(slugs);
      return new Map((await summaries()).filter((summary) => wanted.has(summary.slug)).map((summary) => [summary.slug, summary]));
    },
    async listVersionSummaries({ slugs } = {}) {
      const wanted = slugs ? new Set(slugs) : null;
      return (await context()).norms
        .filter((record) => !wanted || wanted.has(record.meta.slug))
        .flatMap((record) => record.versions.map((version) => ({ slug: record.meta.slug, versionId: version.versionId, validFrom: version.validFrom, temporalKind: classifyNormVersion(record, version) })));
    },
    async listChanges({ changeTypes, until, after, order, limit, distinctNorms = false }) {
      if (changeTypes.length === 0 || limit <= 0) return [];
      const wanted = new Set(changeTypes);
      const originBySlug = new Map((await summaries()).map((summary) => [summary.slug, summary.originKind]));
      const entries = (await context()).norms.flatMap((record) => {
        const identity = identityFor(record);
        const originKind = originBySlug.get(record.meta.slug);
        return record.history.entries
          .flatMap((entry) => {
            const date = entry.type !== 'initial' ? entry.date
              : record.meta.type === 'berichtigung' ? record.meta.publicationDate : record.meta.effectiveDate;
            return date && wanted.has(entry.type) && (!until || date <= until) && (!after || date > after)
              ? [{ ...entry, date }] : [];
          })
          .map((entry): NormChange => ({
            slug: record.meta.slug,
            normTitle: identity.title,
            normShortTitle: identity.shortTitle,
            type: record.meta.type,
            ...(originKind ? { originKind } : {}),
            date: entry.date,
            changeType: entry.type,
            title: entry.title,
            citation: entry.citation,
            ...(entry.note ? { note: entry.note } : {}),
            affectingVersionId: entry.affectingVersionId ?? null,
            relatedNorm: entry.relatedNorm ?? null,
          }));
      });
      // Wie in D1: sort_title ist kleingeschrieben. Die Auswahl des Belegs
      // innerhalb einer Norm folgt der binären Ordnung von change_type und title.
      const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
      entries.sort((left, right) => (order === 'asc' ? compare(left.date, right.date) : compare(right.date, left.date))
        || compare(left.normTitle.toLocaleLowerCase('de'), right.normTitle.toLocaleLowerCase('de'))
        || compare(left.slug, right.slug)
        || (distinctNorms ? Number(right.changeType === 'initial') - Number(left.changeType === 'initial')
          || compare(left.changeType, right.changeType) || compare(left.title, right.title) : 0));
      if (!distinctNorms) return entries.slice(0, limit);
      const seen = new Set<string>();
      const selected: NormChange[] = [];
      for (const entry of entries) {
        if (seen.has(entry.slug)) continue;
        seen.add(entry.slug);
        selected.push(entry);
        if (selected.length >= limit) break;
      }
      return selected;
    },
    async listSubjectSummaries() {
      return getSubjectGroups(await inventoryRecords()).map((group) => ({ name: group.name, slug: group.slug, ...subjectFacts(group.name), normCount: group.norms.length }));
    },
    async listSubjectAreas() {
      return getSubjectAreaGroups(await inventoryRecords()).map((area) => ({
        name: area.name,
        ...(area.number ? { number: area.number } : {}),
        description: area.description,
        normCount: area.normCount,
        subjects: area.subjects.map((group) => ({ name: group.name, slug: group.slug, ...subjectFacts(group.name), normCount: group.norms.length })),
      }));
    },
    async getCorpusStats() {
      const { norms, publications } = await context();
      const inventory = await inventoryRecords();
      return {
        normCount: inventory.length,
        inForceCount: inventory.filter((record) => record.meta.status === 'in-force').length,
        inheritedAmendmentCount: norms.length - inventory.length,
        publicationCount: publications.length,
        types: [...new Set(inventory.map((record) => record.meta.type))].sort(),
        statuses: [...new Set(inventory.map((record) => record.meta.status))].sort(),
      };
    },
    async listSearchSuggestions() {
      return (await summaries()).map(suggestionFromSummary).sort((left, right) => left.title.localeCompare(right.title, 'de'));
    },
    async getSearchFilters() {
      const { norms } = await context();
      return { filters: buildFilterOptions(norms), documentCount: norms.reduce((sum, record) => sum + record.versions.length, 0) };
    },
    async listSearchPublications() {
      const { publications, topics } = await context();
      return buildSearchPublications(publications, topics);
    },
    async getNorm(slug, bodies = 'current') {
      const record = await find(slug);
      if (!record) return null;
      const wanted = selectedVersionIds(record, bodies);
      return { ...record, versions: record.versions.map((version) => (wanted.has(version.versionId) ? version : { ...version, body: [] })) };
    },
    async getDerived(slug) {
      const record = await find(slug);
      return record ? deriveNorm(record, await context()) : null;
    },
    async getFullCitation(slug, versionId) {
      const record = await find(slug);
      const version = record?.versions.find((entry) => entry.versionId === versionId);
      return record && version ? fullCitationFor(record, version, await context()) : undefined;
    },
    async getVersionSources(slug, related) {
      const sources: VersionSources = new Map();
      const ctx = await context();
      for (const key of new Set([slug, ...related])) {
        const record = await find(key);
        if (!record) continue;
        const entries = record.versions.flatMap((version) => {
          const reference = ctx.publicationReferences.get(`${key}:${version.versionId}`);
          if (key !== slug && !reference) return [];
          return [{ versionId: version.versionId, type: record.meta.type, reference,
            fullCitation: key === slug ? fullCitationFor(record, version, ctx) : undefined }];
        });
        if (entries.length) sources.set(key, entries);
      }
      return sources;
    },
    async getPublicationReference(slug, versionId) {
      return (await context()).publicationReferences.get(`${slug}:${versionId}`);
    },
    async listPublications({ limit } = {}) {
      // Dieselbe Reihenfolge wie die D1-Variante und loadAllVerkuendungen.
      const publications = [...(await context()).publications].sort(comparePublicationsNewestFirst);
      return limit ? publications.slice(0, limit) : publications;
    },
    async getPublication(slug) {
      return (await context()).publications.find((publication) => publication.slug === slug) ?? null;
    },
    async getSearchDocuments(slugs, unitsMatch, { unitsPerNorm = 8 } = {}) {
      const ctx = await context();
      if (!sources.buildSearchDocument) return [];
      const build = sources.buildSearchDocument;
      const includeUnits = unitsMatch !== undefined;
      return slugs.flatMap((slug) => {
        const record = ctx.lookup.get(slug);
        if (!record) return [];
        return record.versions.map((version) => {
          const document = build(record, version, ctx.lookup, ctx.publicationReferences.get(`${slug}:${version.versionId}`));
          const { hitUnits, bodySupplement, ...metadata } = document;
          const isCurrent = version.versionId === getCurrentVersionId(record);
          const units: SearchUnitRow[] = includeUnits && isCurrent
            ? [
                ...hitUnits.slice(0, unitsPerNorm).map((unit, index) => ({ normId: record.meta.id, versionId: version.versionId, unitIndex: index, anchor: unit.anchor, blockType: unit.type, label: unit.label, heading: unit.title, body: unit.text, ...(unit.references ? { references: unit.references } : {}) })),
                ...(bodySupplement ? [{ normId: record.meta.id, versionId: version.versionId, unitIndex: hitUnits.length, anchor: '', blockType: 'supplement', label: '', heading: '', body: bodySupplement }] : []),
              ]
            : [];
          return { document: metadata as SearchIndexDocument, units };
        });
      });
    },
    async countSearchFacets(query) {
      // Dieselbe Bewertung wie die Trefferliste, je Facette einmal ohne die eigene Bedingung.
      const counts = Object.fromEntries(SEARCH_FACETS.map((facet) => [facet, {} as Record<string, number>])) as SearchFacetCounts;
      if (!query.state) return counts;
      const facetState: Record<SearchFacet, Partial<NormSearchState>> = {
        type: { types: [] },
        origin: { origins: [] },
        ministry: { ministries: [] },
        subject: { subjects: [] },
        status: { statuses: [] },
        publicationSource: { publicationSources: [] },
        publicationYear: { publicationYears: [] },
      };
      const values: Record<SearchFacet, (entry: SearchIndexDocument) => readonly string[]> = {
        type: (entry) => [entry.type],
        origin: (entry) => [entry.origin],
        ministry: (entry) => [entry.ministry],
        subject: (entry) => entry.subjects,
        status: (entry) => [entry.status],
        publicationSource: (entry) => (entry.publicationSource ? [entry.publicationSource] : []),
        publicationYear: (entry) => (entry.publicationYear ? [entry.publicationYear] : []),
      };
      const documents = await allSearchDocuments();
      for (const facet of SEARCH_FACETS) {
        const state = { ...query.state, ...facetState[facet] } as NormSearchState;
        for (const group of groupNormSearchResults(runNormSearch(documents, state), state)) {
          for (const value of values[facet](group.entries[0].documentEntry)) {
            if (value) counts[facet][value] = (counts[facet][value] ?? 0) + 1;
          }
        }
      }
      return counts;
    },
    async searchCandidates(query) {
      const { match, limit, offset, types = [], origins = [], ministries = [], subjectSlugs = [], statuses = [], publicationSources = [], publicationYears = [], validOn, validFrom, validTo, versionScope, includeAmendments } = query;
      const ctx = await context();
      if (query.state) {
        // Dateivariante: dieselbe feldbewusste Bewertung wie die Anzeige, über den ganzen Bestand.
        const state = query.state;
        const restrict = query.restrictSlugs ? new Set(query.restrictSlugs) : null;
        const groups = groupNormSearchResults(runNormSearch(await allSearchDocuments(), state), state)
          .filter((group) => !restrict || restrict.has(group.slug));
        return { slugs: groups.slice(offset, offset + limit).map((group) => group.slug), total: groups.length };
      }
      const originBySlug = origins.length > 0 ? new Map((await summaries()).map((summary) => [summary.slug, summary.originKind])) : null;
      const terms = (match ?? '').toLocaleLowerCase('de').replace(/[()"*]/gu, '').split(/\s+(?:OR|AND)\s+|\s+/u).filter(Boolean);
      // Dieselben Bedingungen wie candidateFilterSql; die Fassungsbedingungen muss eine Fassung
      // gemeinsam erfüllen.
      const versionMatches = (record: NormRecord): boolean => {
        if (!versionScope && !validOn && !validFrom && !validTo && !query.publicationIssue && !query.publicationPage
            && !query.plan?.hasPublicationReference && publicationSources.length === 0 && publicationYears.length === 0) return true;
        return record.versions.some((version) => {
          if (versionScope && versionScope !== 'all' && classifyNormVersion(record, version, ctx.asOf) !== versionScope) return false;
          const reference = ctx.publicationReferences.get(`${record.meta.slug}:${version.versionId}`);
          if (publicationSources.length > 0 && !publicationSources.includes(reference?.publication ?? '')) return false;
          if (publicationYears.length > 0 && !publicationYears.includes(reference?.publicationDate?.slice(0, 4) ?? '')) return false;
          if (query.publicationIssue && reference?.issue.toLowerCase() !== query.publicationIssue.trim().toLowerCase()) return false;
          const publicationPage = reference?.pages ?? reference?.startPage;
          if (query.publicationPage && !containsPublicationPage(publicationPage, query.publicationPage)) return false;
          if (query.plan?.hasPublicationReference && !query.plan.publicationReferences?.some((ref) =>
            matchesPublicationReference({
              publicationSource: reference?.publication, publicationYear: reference?.publicationDate.slice(0, 4),
              publicationIssue: reference?.issue, publicationAliases: reference?.publicationAliases, publicationPage,
            }, ref))) return false;
          if (validOn && !(version.validFrom <= validOn && (!version.validTo || version.validTo >= validOn))) return false;
          if (validFrom && version.validTo && version.validTo < validFrom) return false;
          if (validTo && version.validFrom > validTo) return false;
          return true;
        });
      };
      const matching = ctx.norms.filter((record) => {
        if (types.length > 0 && !types.includes(record.meta.type)) return false;
        if (originBySlug && !origins.includes(originBySlug.get(record.meta.slug) as NormOriginKind)) return false;
        if (ministries.length > 0 && !ministries.includes(record.meta.responsibleMinistry ?? record.meta.ministry ?? '')) return false;
        if (statuses.length > 0 && !statuses.includes(record.meta.status)) return false;
        if (includeAmendments === false && isAmendmentRecord(record)) return false;
        if (subjectSlugs.length > 0 && !record.meta.subjects.some((subject) => subjectSlugs.includes(getSubjectSlug(subject)))) return false;
        if (!versionMatches(record)) return false;
        if (terms.length === 0) return true;
        const haystack = [record.meta.title, record.meta.shortTitle ?? '', record.meta.abbr ?? '', ...record.versions.flatMap((version) => [version.title ?? '', version.shortTitle ?? ''])].join(' ').toLocaleLowerCase('de');
        return terms.some((term) => haystack.includes(term));
      });
      if (terms.length === 0) {
        // Ohne Suchausdruck wie die D1-Variante: jüngste Rechtsänderung zuerst, dann Titel.
        const summaryBySlug = new Map((await summaries()).map((summary) => [summary.slug, summary]));
        matching.sort((left, right) => compareByActivity(summaryBySlug.get(left.meta.slug) as NormSummary, summaryBySlug.get(right.meta.slug) as NormSummary));
      }
      return { slugs: matching.slice(offset, offset + limit).map((record) => record.meta.slug), total: matching.length };
    },
    async getRuntimeMeta() {
      return null;
    },
    async getProjectionFingerprint() {
      // Die Dateivariante liest unmittelbar aus content/; einen Abgleichstand gibt es dort nicht.
      return 'files';
    },
    async getNormLabels(slugs) {
      const ctx = await context();
      const labels = new Map<string, { title: string; shortTitle: string }>();
      for (const slug of new Set(slugs)) {
        const record = ctx.lookup.get(slug);
        if (record) labels.set(slug, identityFor(record));
      }
      return labels;
    },
  };
}
