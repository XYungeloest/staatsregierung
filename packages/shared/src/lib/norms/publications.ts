import type { Dirent } from 'node:fs';

import { ContentValidationError, type NormRecord, type NormType } from '@ostrecht/shared/lib/norms/schema.ts';

export const PUBLICATION_ENTRY_TYPES = [
  'gesetz',
  'verordnung',
  'verwaltungsvorschrift',
  'foerderrichtlinie',
  'allgemeinverfuegung',
  'bekanntmachung',
  'berichtigung',
  'staatsvertrag',
  'verwaltungsabkommen',
  'sonstiges',
] as const;

/**
 * Dateizugriff nur bei Bedarf laden: Dieses Modul wird auch im Cloudflare-Worker
 * von OstRecht gebündelt (Verkündungsmodell, Fundstellen-Lookup), wo es weder
 * `node:fs` noch ein Repository gibt. Die Loader unten sind Node-Werkzeugen und
 * der Dateivariante der Website vorbehalten.
 */
async function fileSystem() {
  const [{ readdir, readFile }, { join }, { resolveRepositoryRoot }] = await Promise.all([
    import('node:fs/promises'),
    import('node:path'),
    import('@ostrecht/shared/lib/repository-root.ts'),
  ]);
  return { readdir, readFile, join, contentRoot: join(resolveRepositoryRoot(), 'content', 'verkuendungen') };
}
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

export type PublicationEntryType = (typeof PUBLICATION_ENTRY_TYPES)[number];

/**
 * Verkündungseintrag und Norm nennen dieselbe Rechtsvorschrift: Der Eintragstyp folgt
 * deshalb dem Normtyp. Änderungsvorschriften tragen den Typ des ändernden Rechtsakts –
 * im Staatsanzeiger eine Verwaltungsvorschrift, sonst Gesetz oder Verordnung, je nachdem,
 * womit die Vorschrift verkündet wurde. Zustimmungsgesetze erscheinen als Gesetz.
 */
export function publicationEntryTypeForNormType(
  normType: NormType,
  publication?: { publication?: string; initialCitation?: string },
): PublicationEntryType {
  if (normType === 'zustimmungsgesetz') return 'gesetz';
  if (normType === 'aenderungsvorschrift') {
    if (publication?.publication === 'StAnzO.') {
      return /^Bekanntmachung\b/u.test(publication.initialCitation ?? '') ? 'bekanntmachung' : 'verwaltungsvorschrift';
    }
    if (/^Staatsvertrag\b/u.test(publication?.initialCitation ?? '')) return 'staatsvertrag';
    return /^Verordnung\b/u.test(publication?.initialCitation ?? '') ? 'verordnung' : 'gesetz';
  }
  return normType;
}

const COMPATIBLE_NORM_TYPES: Partial<Record<PublicationEntryType, readonly NormType[]>> = {
  gesetz: ['gesetz', 'zustimmungsgesetz', 'aenderungsvorschrift'],
  verordnung: ['verordnung', 'aenderungsvorschrift'],
  verwaltungsvorschrift: ['verwaltungsvorschrift', 'aenderungsvorschrift'],
  bekanntmachung: ['bekanntmachung', 'aenderungsvorschrift'],
  // Ein Änderungsstaatsvertrag wird als Staatsvertrag verkündet und trägt nach der
  // Konsolidierung den Normtyp der Änderungsvorschrift.
  staatsvertrag: ['staatsvertrag', 'aenderungsvorschrift'],
};

/** Passt der Typ eines Verkündungseintrags zum Typ der verkündeten Norm? */
export function isCompatiblePublicationEntryType(
  entryType: PublicationEntryType,
  normType: NormType,
): boolean {
  const compatible = COMPATIBLE_NORM_TYPES[entryType];
  return compatible ? compatible.includes(normType) : entryType === normType;
}

export type PublicationSourceAvailability = 'versioned' | 'external' | 'not-versioned';

export interface PublicationSourceReference {
  label: string;
  kind: 'original' | 'index' | 'transcription' | 'structured-html-transcription' | 'legacy-markdown-transcription' | 'supplementary-markdown-transcription' | 'primary-pdf' | 'structured-docx-source';
  availability: PublicationSourceAvailability;
  localSource?: string;
  url?: string;
  note?: string;
  sha256?: string;
  mediaType?: string;
  pageCount?: number;
  pageRange?: string;
  verifiedAt?: string;
  sourceRole?: 'structure-bearing' | 'visual-control' | 'supplementary-transcription' | 'official-snapshot';
  derivedSource?: string;
}

export interface PublicationTextSection {
  id: string;
  heading: string;
  page?: number;
  paragraphs: string[];
}

/** Nur die Bezeichnungen der tatsächlich verknüpften Ausgabe, bei einem
 * bestimmten Dokument nur aus dessen Themendossier. Kein amtlicher Titel. */
export interface PublicationTopic {
  slug: string;
  rechtsgrundlagen?: Array<{ publicationSlug?: string; label?: string }>;
}

export function publicationSearchNames(topics: PublicationTopic[], slug: string, topicSlug?: string): string[] {
  return [...new Set(topics.flatMap((topic) => topicSlug && topicSlug !== topic.slug ? []
    : (topic.rechtsgrundlagen ?? []).flatMap((ref) => ref.publicationSlug === slug && ref.label ? [ref.label] : [])))];
}

export function publicationEntryText(entry: VerkuendungEntry): string {
  return entry.textSections?.flatMap(({ heading, paragraphs }) => [heading, ...paragraphs]).join(' ') ?? '';
}

const REASON_ROLES = ['h', 'd', 'a', 'b', 'p', 'f', 'g', 'c', 'm', 'x', 'z', 'e'] as const;

export interface PublicationReason {
  role: typeof REASON_ROLES[number];
  id?: string;
  page: number;
  text: string;
}

export interface VerkuendungEntry {
  /** Begründung nach der Zeichnung. Kein Bestandteil des Normkörpers. */
  reasons?: PublicationReason[];
  /** Dokumentarischer Wortlaut ohne eigene Normfassung. */
  textSections?: PublicationTextSection[];
  topicSlug?: string;
  id: string;
  title: string;
  type: PublicationEntryType;
  citation: string;
  startPage?: string;
  pages?: string;
  documentDate?: string;
  normSlug?: string;
  versionId?: string;
}

export interface Verkuendung {
  slug: string;
  title: string;
  year: number;
  issue: string;
  date: string;
  publication: string;
  place?: string;
  publisher?: string;
  originalIssueDesignation?: string;
  alternativeIssueDesignation?: string;
  pdf?: string;
  sourceFiles?: string[];
  sourceReferences?: PublicationSourceReference[];
  entries: VerkuendungEntry[];
}

export interface NormPublicationReference {
  publicationSlug: string;
  publicationTitle: string;
  publicationDate: string;
  publication: string;
  publicationAliases?: string[];
  issue: string;
  entryId: string;
  entryTitle: string;
  citation: string;
  startPage?: string;
  pages?: string;
}

export interface PublicationEntryRecord {
  publication: Verkuendung;
  entry: VerkuendungEntry;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(path: string, message: string): never {
  throw new ContentValidationError(`${path}: ${message}`);
}

function expectObject(value: unknown, path: string): Record<string, unknown> {
  if (!isPlainObject(value)) {
    fail(path, 'muss ein Objekt sein');
  }

  return value;
}

function expectString(value: unknown, path: string): string {
  if (typeof value !== 'string') {
    fail(path, 'muss ein String sein');
  }

  const trimmed = value.trim();
  if (!trimmed) {
    fail(path, 'darf nicht leer sein');
  }

  return trimmed;
}

function expectOptionalString(value: unknown, path: string): string | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }

  return expectString(value, path);
}

function expectSlug(value: unknown, path: string): string {
  const slug = expectString(value, path);

  if (!SLUG_PATTERN.test(slug)) {
    fail(path, 'muss ein technischer Slug sein');
  }

  return slug;
}

function expectIsoDate(value: unknown, path: string): string {
  const date = expectString(value, path);

  if (!/^\d{4}-\d{2}-\d{2}$/u.test(date)) {
    fail(path, 'muss ein Datum im Format YYYY-MM-DD sein');
  }

  return date;
}

function expectYear(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    fail(path, 'muss eine Jahreszahl sein');
  }

  if (value < 1900 || value > 2200) {
    fail(path, 'liegt außerhalb des erwarteten Jahresbereichs');
  }

  return value;
}

function expectEnumValue<T extends readonly string[]>(
  value: unknown,
  path: string,
  allowed: T,
): T[number] {
  const stringValue = expectString(value, path);

  if (!allowed.includes(stringValue)) {
    fail(path, `muss einer dieser Werte sein: ${allowed.join(', ')}`);
  }

  return stringValue as T[number];
}

function parseVerkuendungEntry(value: unknown, path: string): VerkuendungEntry {
  const object = expectObject(value, path);
  const normSlug = expectOptionalString(object.normSlug, `${path}.normSlug`);
  const versionId = expectOptionalString(object.versionId, `${path}.versionId`);

  if (versionId && !normSlug) {
    fail(`${path}.versionId`, 'setzt normSlug voraus');
  }

  let reasons: PublicationReason[] | undefined;
  if (object.reasons !== undefined) {
    if (!normSlug || !Array.isArray(object.reasons) || !object.reasons.length) {
      fail(path, 'Begründung ohne zugehörige Vorschrift oder Text');
    }
    const ids = new Set<string>();
    let lastPage = 1;
    reasons = object.reasons.map((value, i) => {
      const field = `${path}.reasons[${i}]`;
      const line = expectObject(value, field);
      const role = expectEnumValue(line.role, field, REASON_ROLES);
      const page = line.page;
      const id = line.id === undefined ? undefined : expectSlug(line.id, field);
      if (typeof page !== 'number' || !Number.isSafeInteger(page) || page < lastPage) fail(field, 'ungültige PDF-Seite');
      if ((!i && (id !== 'begruendung' || role !== 'h')) || (id && ids.has(id))) fail(field, 'ungültiges Abschnittsziel');
      if (id) ids.add(id);
      lastPage = page;
      return { role, page, ...(id && { id }), text: expectString(line.text, field) };
    });
  }

  let textSections: PublicationTextSection[] | undefined;
  if (object.textSections !== undefined) {
    if (normSlug || !Array.isArray(object.textSections) || !object.textSections.length) {
      fail(`${path}.textSections`, 'nur für dokumentarische Einträge mit Wortlaut');
    }
    const ids = new Set<string>();
    textSections = object.textSections.map((value, i) => {
      const field = `${path}.textSections[${i}]`;
      const section = expectObject(value, field);
      const id = expectSlug(section.id, `${field}.id`);
      if (ids.has(id)) fail(field, 'Abschnitt doppelt');
      ids.add(id);
      const page = section.page;
      if (page !== undefined && (typeof page !== 'number' || !Number.isSafeInteger(page) || page < 1)) fail(field, 'ungültige PDF-Seite');
      if (!Array.isArray(section.paragraphs) || !section.paragraphs.length) fail(field, 'Absätze fehlen');
      return {
        id, heading: expectString(section.heading, `${field}.heading`), page,
        paragraphs: section.paragraphs.map((text, j) => expectString(text, `${field}.paragraphs[${j}]`)),
      };
    });
  }

  return {
    ...(textSections && { textSections }),
    ...(reasons && { reasons }),
    ...(object.topicSlug !== undefined && { topicSlug: expectSlug(object.topicSlug, `${path}.topicSlug`) }),
    id: expectSlug(object.id, `${path}.id`),
    title: expectString(object.title, `${path}.title`),
    type: expectEnumValue(object.type, `${path}.type`, PUBLICATION_ENTRY_TYPES),
    citation: expectString(object.citation, `${path}.citation`),
    startPage: expectOptionalString(object.startPage, `${path}.startPage`),
    pages: expectOptionalString(object.pages, `${path}.pages`),
    documentDate: object.documentDate === undefined
      ? undefined
      : expectIsoDate(object.documentDate, `${path}.documentDate`),
    normSlug,
    versionId,
  };
}

function parseSourceReference(value: unknown, path: string): PublicationSourceReference {
  const object = expectObject(value, path);
  const availability = expectEnumValue(
    object.availability,
    `${path}.availability`,
    ['versioned', 'external', 'not-versioned'] as const,
  );
  const localSource = expectOptionalString(object.localSource, `${path}.localSource`);
  const url = expectOptionalString(object.url, `${path}.url`);

  if (availability === 'versioned' && !localSource) {
    fail(`${path}.localSource`, 'ist für eine versionierte Quelle erforderlich');
  }
  if (availability === 'external' && !url) {
    fail(`${path}.url`, 'ist für eine externe Quelle erforderlich');
  }
  if (availability === 'not-versioned' && (localSource || url)) {
    fail(path, 'darf für eine nicht mitversionierte Quelle keinen lokalen Pfad oder URL behaupten');
  }

  return {
    label: expectString(object.label, `${path}.label`),
    kind: expectEnumValue(
      object.kind,
      `${path}.kind`,
      ['original', 'index', 'transcription', 'structured-html-transcription', 'legacy-markdown-transcription', 'supplementary-markdown-transcription', 'primary-pdf', 'structured-docx-source'] as const,
    ),
    availability,
    localSource,
    url,
    note: expectOptionalString(object.note, `${path}.note`),
    sha256: expectOptionalString(object.sha256, `${path}.sha256`),
    mediaType: expectOptionalString(object.mediaType, `${path}.mediaType`),
    pageCount: object.pageCount === undefined
      ? undefined
      : (() => {
          if (!Number.isInteger(object.pageCount) || Number(object.pageCount) < 1) {
            fail(`${path}.pageCount`, 'muss eine positive ganze Zahl sein');
          }
          return Number(object.pageCount);
        })(),
    pageRange: expectOptionalString(object.pageRange, `${path}.pageRange`),
    verifiedAt: object.verifiedAt === undefined
      ? undefined
      : expectIsoDate(object.verifiedAt, `${path}.verifiedAt`),
    sourceRole: expectOptionalString(object.sourceRole, `${path}.sourceRole`) as PublicationSourceReference['sourceRole'],
    derivedSource: expectOptionalString(object.derivedSource, `${path}.derivedSource`),
  };
}

export function parseVerkuendung(value: unknown, path = 'verkuendung.json'): Verkuendung {
  const object = expectObject(value, path);
  const entries = object.entries;

  if (!Array.isArray(entries)) {
    fail(`${path}.entries`, 'muss ein Array sein');
  }

  const parsedEntries = entries.map((entry, index) =>
    parseVerkuendungEntry(entry, `${path}.entries[${index}]`),
  );
  const knownEntryIds = new Set<string>();

  if (parsedEntries.filter((entry) => entry.reasons).length > 1) fail(path, 'mehrere Begründungen in einer Ausgabe');
  for (const [index, entry] of parsedEntries.entries()) {
    if (knownEntryIds.has(entry.id)) {
      fail(`${path}.entries[${index}].id`, 'ist innerhalb der Verkündung doppelt vergeben');
    }

    knownEntryIds.add(entry.id);
  }

  const date = expectIsoDate(object.date, `${path}.date`);
  const year = expectYear(object.year, `${path}.year`);

  if (!date.startsWith(`${year}-`)) {
    fail(`${path}.year`, 'muss zum Verkündungsdatum passen');
  }

  return {
    slug: expectSlug(object.slug, `${path}.slug`),
    title: expectString(object.title, `${path}.title`),
    year,
    issue: expectString(object.issue, `${path}.issue`),
    date,
    publication: expectString(object.publication, `${path}.publication`),
    place: expectOptionalString(object.place, `${path}.place`),
    publisher: expectOptionalString(object.publisher, `${path}.publisher`),
    originalIssueDesignation: expectOptionalString(object.originalIssueDesignation, `${path}.originalIssueDesignation`),
    alternativeIssueDesignation: expectOptionalString(object.alternativeIssueDesignation, `${path}.alternativeIssueDesignation`),
    pdf: expectOptionalString(object.pdf, `${path}.pdf`),
    sourceFiles: object.sourceFiles === undefined
      ? undefined
      : (() => {
          if (!Array.isArray(object.sourceFiles)) fail(`${path}.sourceFiles`, 'muss ein Array sein');
          return object.sourceFiles.map((entry, index) =>
            expectString(entry, `${path}.sourceFiles[${index}]`),
          );
        })(),
    sourceReferences: object.sourceReferences === undefined
      ? undefined
      : (() => {
          if (!Array.isArray(object.sourceReferences)) {
            fail(`${path}.sourceReferences`, 'muss ein Array sein');
          }
          return object.sourceReferences.map((entry, index) =>
            parseSourceReference(entry, `${path}.sourceReferences[${index}]`),
          );
        })(),
    entries: parsedEntries,
  };
}

async function readJsonFile(filePath: string): Promise<unknown> {
  try {
    const { readFile } = await fileSystem();
    const raw = await readFile(filePath, 'utf8');
    return JSON.parse(raw) as unknown;
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new ContentValidationError(`${filePath}: enthält ungültiges JSON`);
    }

    throw error;
  }
}

async function listJsonFiles(directoryPath: string): Promise<string[]> {
  try {
    const { readdir } = await fileSystem();
    const entries = await readdir(directoryPath, { withFileTypes: true });

    return entries
      .filter((entry: Dirent) => entry.isFile() && entry.name.endsWith('.json'))
      .map((entry: Dirent) => entry.name)
      .sort((left: string, right: string) => left.localeCompare(right, 'de'));
  } catch (error) {
    const nodeError = error as NodeJS.ErrnoException;
    if (nodeError.code === 'ENOENT') {
      return [];
    }

    throw error;
  }
}

function compareIssues(left: string, right: string): number {
  const leftNumber = Number.parseInt(left, 10);
  const rightNumber = Number.parseInt(right, 10);

  if (Number.isFinite(leftNumber) && Number.isFinite(rightNumber) && leftNumber !== rightNumber) {
    return leftNumber - rightNumber;
  }

  return left.localeCompare(right, 'de', { numeric: true });
}

export function comparePublicationsNewestFirst(left: Verkuendung, right: Verkuendung): number {
  if (left.date !== right.date) {
    return right.date.localeCompare(left.date);
  }

  if (left.publication !== right.publication) {
    return left.publication.localeCompare(right.publication, 'de');
  }

  return compareIssues(right.issue, left.issue);
}

export function getLatestPublication(
  publications: Verkuendung[],
): Verkuendung | undefined {
  return [...publications].sort(comparePublicationsNewestFirst)[0];
}

/**
 * Trägt die Ausgabe eine Nummer (Ziffern, römische Zahlen, Spannen wie „1–7“)? Nur dann ist
 * das Kurzzitat „Blatt Jahr Nr. N“ richtig; sonst wird die Ausgabe über ihr Datum bezeichnet.
 */
export function hasNumberedIssue(publication: Pick<Verkuendung, 'issue'>): boolean {
  return /^[\dIVXLC]+(?:[\s./–-][\dIVXLC]+)*$/u.test(publication.issue.trim());
}

/**
 * Ausgabedatum im Kurzzitat („1. März 2024“). Eigene kleine Formatierung: dieses Modell-Modul
 * gehört zur D1-Projektion und darf die Darstellungsschicht (display.ts) nicht importieren –
 * sie importiert dieses Modul bereits.
 */
function formatIssueDate(value: string): string {
  const [year, month, day] = value.split('-').map((part) => Number.parseInt(part, 10));
  return new Intl.DateTimeFormat('de-DE', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

/**
 * Kurzzitat einer Ausgabe: nummerierte Ausgaben nennen Blatt, Jahrgang und Nummer,
 * Einzelverkündungen ohne Nummer nennen Blatt und Ausgabedatum.
 */
export function getPublicationLabel(publication: Verkuendung): string {
  return hasNumberedIssue(publication)
    ? `${publication.publication} ${publication.year} Nr. ${publication.issue}`
    : `${publication.publication} vom ${formatIssueDate(publication.date)}`;
}

function normalizePublicationDesignation(value: string): string {
  return value
    .toLocaleLowerCase('de-DE')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/gu, ' ');
}

export function getPublicationDesignations(publication: Verkuendung): string[] {
  return [...new Set([
    getPublicationLabel(publication),
    publication.title,
    publication.originalIssueDesignation,
    publication.alternativeIssueDesignation,
  ].filter((value): value is string => Boolean(value?.trim())))];
}

export function getPublicationSearchAliases(publication: Verkuendung): string[] {
  return [...new Set([
    publication.originalIssueDesignation,
    publication.alternativeIssueDesignation,
  ].filter((value): value is string => Boolean(value?.trim())))];
}

export function findPublicationByDesignation(
  publications: Verkuendung[],
  designation: string,
): Verkuendung | undefined {
  const normalizedDesignation = normalizePublicationDesignation(designation);
  if (!normalizedDesignation) return undefined;

  return publications.find((publication) => getPublicationDesignations(publication)
    .some((value) => normalizePublicationDesignation(value) === normalizedDesignation));
}

export function listPublicationEntries(publications: Verkuendung[]): PublicationEntryRecord[] {
  return publications.flatMap((publication) =>
    publication.entries.map((entry) => ({
      publication,
      entry,
    })),
  );
}

export async function loadVerkuendung(slug: string): Promise<Verkuendung> {
  const { join, contentRoot } = await fileSystem();
  const filePath = join(contentRoot, `${slug}.json`);
  const json = await readJsonFile(filePath);
  const publication = parseVerkuendung(json, `content/verkuendungen/${slug}.json`);

  if (publication.slug !== slug) {
    throw new ContentValidationError(
      `content/verkuendungen/${slug}.json.slug: muss dem Dateinamen entsprechen`,
    );
  }

  return publication;
}

export async function loadAllVerkuendungen(): Promise<Verkuendung[]> {
  const { contentRoot } = await fileSystem();
  const fileNames = await listJsonFiles(contentRoot);
  const publications = await Promise.all(
    fileNames.map((fileName) => loadVerkuendung(fileName.replace(/\.json$/u, ''))),
  );

  return publications.sort(comparePublicationsNewestFirst);
}

export function buildNormPublicationReferenceLookup(
  publications: Verkuendung[],
  records: readonly NormRecord[] = [],
): Map<string, NormPublicationReference> {
  const references = new Map<string, NormPublicationReference>();

  for (const publication of publications) {
    for (const entry of publication.entries) {
      if (!entry.normSlug || !entry.versionId) {
        continue;
      }

      const key = `${entry.normSlug}:${entry.versionId}`;
      if (references.has(key)) {
        continue;
      }

      references.set(key, {
        publicationSlug: publication.slug,
        publicationTitle: publication.title,
        publicationDate: publication.date,
        publication: publication.publication,
        publicationAliases: getPublicationSearchAliases(publication),
        issue: publication.issue,
        entryId: entry.id,
        entryTitle: entry.title,
        citation: entry.citation,
        startPage: entry.startPage,
        pages: entry.pages,
      });
    }
  }

  // Später wirksame Teile stammen aus demselben Eintrag. Ein direkter
  // Fassungsbeleg (z. B. gleichzeitige Änderung) hat immer Vorrang.
  for (const { meta, history } of records) {
    const initial = references.get(`${meta.slug}:${history.initialVersionId}`);
    if (!initial) continue;
    for (const entry of history.entries) {
      if (entry.type !== 'commencement' || !entry.affectingVersionId) continue;
      const key = `${meta.slug}:${entry.affectingVersionId}`;
      if (!references.has(key)) references.set(key, initial);
    }
  }
  return references;
}

export function getNormPublicationReference(
  publications: Verkuendung[],
  normSlug: string,
  versionId: string,
): NormPublicationReference | undefined {
  return buildNormPublicationReferenceLookup(publications).get(`${normSlug}:${versionId}`);
}
