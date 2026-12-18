import { getNormUrl } from '@ostrecht/shared/lib/norms/routes.ts';
import { NORM_TYPES, type NormRecord } from '@ostrecht/shared/lib/norms/schema.ts';
import { formatNormType, toDisplayText, type TextLinkReference } from '@ostrecht/shared/lib/norms/presentation.ts';
import { EDITORIAL_REFERENCE_DATE, getApplicableVersion } from '@ostrecht/shared/lib/norms/versions.ts';
import { getNormVersionIdentity } from '@ostrecht/shared/lib/norms/identity.ts';

// Eine Gattungsbezeichnung allein identifiziert keine Vorschrift. Gilt für
// Verlinkung und Empfehlungsindex, auch bei abweichenden Fassungstiteln.
const genericTitles = new Set([...NORM_TYPES.map(formatNormType), 'Erlass', 'Richtlinie', 'Anordnung', 'Satzung', 'Abkommen', 'Vertrag']
  .map(normalizeAlias));

function usableLabel(label: string): boolean {
  const key = normalizeAlias(label).replace(/[.]+$/u, '');
  return key.length >= 3 && !genericTitles.has(key);
}

const FEDERAL_REFERENCES: TextLinkReference[] = [
  {
    label: 'Grundgesetz',
    url: 'https://www.gesetze-im-internet.de/gg/',
    external: true,
  },
  {
    label: 'Bürgerliches Gesetzbuch',
    url: 'https://www.gesetze-im-internet.de/bgb/',
    external: true,
  },
  {
    label: 'BGB',
    url: 'https://www.gesetze-im-internet.de/bgb/',
    external: true,
  },
  {
    label: 'Handwerksordnung',
    url: 'https://www.gesetze-im-internet.de/hwo/',
    external: true,
  },
  {
    label: 'Bundesausbildungsförderungsgesetz',
    url: 'https://www.gesetze-im-internet.de/baf_g/',
    external: true,
  },
  {
    label: 'Wohnraumförderungsgesetz',
    url: 'https://www.gesetze-im-internet.de/wofg/',
    external: true,
  },
  {
    label: 'Baugesetzbuch',
    url: 'https://www.gesetze-im-internet.de/bbaug/',
    external: true,
  },
  {
    label: 'Waffengesetz',
    url: 'https://www.gesetze-im-internet.de/waffg_2002/',
    external: true,
  },
  {
    label: 'Bundespolizeigesetz',
    url: 'https://www.gesetze-im-internet.de/bgsg_1994/',
    external: true,
  },
  {
    label: 'Strafgesetzbuch',
    url: 'https://www.gesetze-im-internet.de/stgb/',
    external: true,
  },
  {
    label: 'Verwaltungsgerichtsordnung',
    url: 'https://www.gesetze-im-internet.de/vwgo/',
    external: true,
  },
];

/** Ein Korpusindex für alle Normtexte eines Projektionslaufs. Beim Auflösen entfällt
 * die jeweilige Norm vor der Prüfung auf eindeutige Kurzbezeichnungen. */
export function buildNormTextReferenceIndex(norms: NormRecord[], asOf = EDITORIAL_REFERENCE_DATE) {
  type Source = { slug?: string; reference: TextLinkReference; order: number };
  const sources = new Map<string, Source[]>();
  let order = 0;
  function add(reference: TextLinkReference, slug?: string) {
    if (!usableLabel(reference.label)) return;
    const list = sources.get(reference.label) ?? [];
    list.push({ reference, slug, order: order++ });
    sources.set(reference.label, list);
  }
  for (const norm of norms) {
    const identity = getNormVersionIdentity(norm, getApplicableVersion(norm, asOf));
    const url = getNormUrl(norm.meta.slug);
    const labels = new Set([identity.abbr, identity.shortTitle, identity.title, ...norm.versions.map((v) => v.abbr)]
      .map((label) => toDisplayText(label).trim()));
    for (const label of labels) add({ label, url }, norm.meta.slug);
  }
  for (const federal of FEDERAL_REFERENCES) add(federal);

  const matcher = buildReferenceMatcher(Array.from(sources.keys(), (label) => ({ label })));
  function resolve(labels: Iterable<string>, currentSlug: string): TextLinkReference[] {
    const found: Source[] = [];
    for (const label of labels) {
      const entries = sources.get(label)!;
      const local = entries.filter((entry) => entry.slug !== undefined && entry.slug !== currentSlug);
      if (local.length === 1) found.push(local[0]);
      for (const entry of entries) if (entry.slug === undefined) found.push(entry);
    }
    return found.sort((left, right) => right.reference.label.length - left.reference.label.length
      || left.reference.label.localeCompare(right.reference.label, 'de') || left.order - right.order)
      .map((entry) => entry.reference);
  }
  return {
    allFor: (slug: string) => resolve(sources.keys(), slug),
    matching: (slug: string, texts: Iterable<string>) => resolve(matchingLabels(matcher, texts, true), slug),
  };
}

export function buildNormTextLinkReferences(norms: NormRecord[], currentSlug: string, asOf = EDITORIAL_REFERENCE_DATE): TextLinkReference[] {
  return buildNormTextReferenceIndex(norms, asOf).allFor(currentSlug);
}

export function getRelatedNormsBySubjects(norm: NormRecord, norms: NormRecord[]): NormRecord[] {
  return norms
    .filter((entry) => entry.meta.slug !== norm.meta.slug)
    .map((entry) => ({
      entry,
      sharedSubjects: entry.meta.subjects.filter((subject) => norm.meta.subjects.includes(subject)).length,
    }))
    .filter(({ sharedSubjects }) => sharedSubjects > 0)
    .sort(
      (left, right) =>
        right.sharedSubjects - left.sharedSubjects ||
        getNormVersionIdentity(left.entry, getApplicableVersion(left.entry)).title.localeCompare(
          getNormVersionIdentity(right.entry, getApplicableVersion(right.entry)).title,
          'de',
        ),
    )
    .slice(0, 5)
    .map(({ entry }) => entry);
}

export type NormRelationKind =
  | 'ändert'
  | 'führt aus'
  | 'verweist auf'
  | 'gemeinsame Rechtsgrundlage'
  | 'gleiches Sachgebiet'
  | 'Vorgängerregelung'
  | 'Nachfolgeregelung';

export interface RelatedNormRecommendation {
  norm: NormRecord;
  relation: NormRelationKind;
  score: number;
}

function collectBodyText(norm: NormRecord, asOf = EDITORIAL_REFERENCE_DATE): string {
  const currentVersion = getApplicableVersion(norm, asOf);
  const parts: string[] = [];

  const visit = (blocks: typeof currentVersion.body): void => {
    for (const block of blocks) {
      if (block.type === 'signature') continue;
      if (block.label) parts.push(block.label);
      if (block.title) parts.push(block.title);
      if (block.text) parts.push(block.text);
      if (block.children) visit(block.children);
    }
  };

  if (currentVersion) visit(currentVersion.body);
  return parts.join(' ').normalize('NFKC').toLocaleLowerCase('de');
}

interface NormAlias {
  label: string;
  /** Kürzel gelten nur als ganzes Wort: „OFFG“ steckt sonst etwa in „Stoffgruppe“. */
  delimited: boolean;
}

function normalizeAlias(value: string): string {
  return value.trim().normalize('NFKC').toLocaleLowerCase('de');
}

/**
 * Bezeichnungen, unter denen ein Normtext eine andere Vorschrift erwähnt: Abkürzung, Kurz- und
 * Langtitel der maßgeblichen Fassung sowie die Abkürzungen früherer Fassungen, unter denen ältere
 * Texte die Vorschrift weiter zitieren. Abkürzungen zählen nur als ganzes Wort.
 */
function aliases(norm: NormRecord, asOf = EDITORIAL_REFERENCE_DATE): NormAlias[] {
  const identity = getNormVersionIdentity(norm, getApplicableVersion(norm, asOf));
  const abbreviations = [identity.abbr, ...norm.versions.map((version) => version.abbr)]
    .filter((value): value is string => Boolean(value))
    .map(normalizeAlias);
  const result: NormAlias[] = [];
  for (const value of [identity.abbr, identity.shortTitle, identity.title, ...abbreviations]) {
    if (!value) continue;
    const label = normalizeAlias(value);
    if (!usableLabel(label) || (!abbreviations.includes(label) && label.length < 4) || result.some((entry) => entry.label === label)) continue;
    result.push({ label, delimited: abbreviations.includes(label) });
  }
  return result;
}

function mentionsAliasAt(text: string, index: number, alias: NormAlias): boolean {
  return text.startsWith(alias.label, index)
    && (!alias.delimited || isWordDelimited(text, index, alias.label.length));
}

function uniqueAliases(norms: NormRecord[], asOf = EDITORIAL_REFERENCE_DATE) {
  const candidates = norms.flatMap((norm) => aliases(norm, asOf).map((alias) => ({ ...alias, slug: norm.meta.slug })));
  const seen = new Set<string>();
  const ambiguous = new Set<string>();
  for (const { label } of candidates) {
    if (seen.has(label)) ambiguous.add(label);
    seen.add(label);
  }
  return candidates.filter(({ label }) => !ambiguous.has(label));
}

function textMentionsNorm(text: string, names: NormAlias[]): boolean {
  return names.some((alias) => {
    for (let index = text.indexOf(alias.label); index !== -1; index = text.indexOf(alias.label, index + 1)) {
      if (mentionsAliasAt(text, index, alias)) return true;
    }
    return false;
  });
}

function explicitRelatedSlugs(norm: NormRecord): Set<string> {
  return new Set(
    [
      norm.meta.predecessor,
      norm.meta.successor,
      ...(norm.meta.relatedNorms ?? []),
      ...norm.history.entries.map((entry) => entry.relatedNorm),
    ]
      .filter((slug): slug is string => Boolean(slug)),
  );
}

/**
 * Liefert nur redaktionell oder in den Normtexten nachvollziehbare Beziehungen.
 * Eine bloße Ressortübereinstimmung ist ausdrücklich kein Empfehlungssignal.
 */
export function getRelatedNormRecommendations(
  norm: NormRecord,
  norms: NormRecord[],
  limit = 5,
): RelatedNormRecommendation[] {
  const names = new Map<string, NormAlias[]>();
  for (const entry of uniqueAliases(norms)) {
    const list = names.get(entry.slug) ?? [];
    list.push(entry);
    names.set(entry.slug, list);
  }
  const sourceText = collectBodyText(norm);
  const sourceExplicit = explicitRelatedSlugs(norm);
  const subjectFrequency = new Map<string, number>();

  for (const entry of norms) {
    for (const subject of entry.meta.subjects) {
      subjectFrequency.set(subject, (subjectFrequency.get(subject) ?? 0) + 1);
    }
  }

  return norms
    .filter((candidate) => candidate.meta.slug !== norm.meta.slug)
    .map((candidate): RelatedNormRecommendation | null => {
      const candidateText = collectBodyText(candidate);
      const candidateExplicit = explicitRelatedSlugs(candidate);

      if (norm.meta.predecessor === candidate.meta.slug) {
        return { norm: candidate, relation: 'Vorgängerregelung', score: 100 };
      }
      if (norm.meta.successor === candidate.meta.slug) {
        return { norm: candidate, relation: 'Nachfolgeregelung', score: 100 };
      }
      if (candidate.meta.predecessor === norm.meta.slug) {
        return { norm: candidate, relation: 'Nachfolgeregelung', score: 100 };
      }
      if (candidate.meta.successor === norm.meta.slug) {
        return { norm: candidate, relation: 'Vorgängerregelung', score: 100 };
      }

      if (candidateExplicit.has(norm.meta.slug)) {
        return {
          norm: candidate,
          relation: candidate.meta.type === 'aenderungsvorschrift' ? 'ändert' : 'verweist auf',
          score: 95,
        };
      }
      if (sourceExplicit.has(candidate.meta.slug)) {
        return { norm: candidate, relation: 'verweist auf', score: 92 };
      }

      const sharedBases = [...candidateExplicit].filter((slug) => sourceExplicit.has(slug));
      if (sharedBases.length > 0) {
        return { norm: candidate, relation: 'gemeinsame Rechtsgrundlage', score: 85 };
      }

      if (textMentionsNorm(sourceText, names.get(candidate.meta.slug) ?? [])) {
        return { norm: candidate, relation: 'verweist auf', score: 80 };
      }
      if (textMentionsNorm(candidateText, names.get(norm.meta.slug) ?? [])) {
        const relation =
          candidate.meta.type === 'aenderungsvorschrift'
            ? 'ändert'
            : candidate.meta.type === 'verordnung' || candidate.meta.type === 'verwaltungsvorschrift'
              ? 'führt aus'
              : 'verweist auf';
        return { norm: candidate, relation, score: 75 };
      }

      const sharedSpecificSubjects = candidate.meta.subjects.filter(
        (subject) => norm.meta.subjects.includes(subject) && (subjectFrequency.get(subject) ?? Infinity) <= 4,
      );
      if (sharedSpecificSubjects.length > 0) {
        return {
          norm: candidate,
          relation: 'gleiches Sachgebiet',
          score: 50 + sharedSpecificSubjects.length,
        };
      }

      return null;
    })
    .filter((entry): entry is RelatedNormRecommendation => Boolean(entry))
    .sort(
      (left, right) =>
        right.score - left.score ||
        getNormVersionIdentity(left.norm, getApplicableVersion(left.norm)).title.localeCompare(
          getNormVersionIdentity(right.norm, getApplicableVersion(right.norm)).title,
          'de',
        ),
    )
    .slice(0, limit);
}

interface ReferenceMatcher<T extends { label: string }> {
  byPrefix: Map<string, T[]>;
  minLength: number;
}

const PREFIX_LENGTH = 3;

function buildReferenceMatcher<T extends { label: string }>(references: T[]): ReferenceMatcher<T> {
  const byPrefix = new Map<string, T[]>();
  let minLength = Number.POSITIVE_INFINITY;
  for (const reference of references) {
    if (reference.label.length < PREFIX_LENGTH) continue;
    const key = reference.label.slice(0, PREFIX_LENGTH);
    const list = byPrefix.get(key) ?? [];
    list.push(reference);
    byPrefix.set(key, list);
    minLength = Math.min(minLength, reference.label.length);
  }
  for (const list of byPrefix.values()) list.sort((left, right) => right.label.length - left.label.length);
  return { byPrefix, minLength };
}

function isWordDelimited(text: string, start: number, length: number): boolean {
  const before = start > 0 ? text[start - 1] : '';
  const after = text[start + length] ?? '';
  const isWordChar = (value: string): boolean => /[\p{L}\p{N}]/u.test(value);
  return !(before && isWordChar(before)) && !(after && isWordChar(after));
}

/**
 * Ermittelt, welche Verweislabels in einem Text vorkommen. Die Prüfung entspricht
 * `renderLinkedDisplayText` (exakte Schreibweise, wortbegrenzt), skaliert aber über
 * einen Präfixindex auch für mehrere tausend Labels.
 */
export function selectMatchingTextLinkReferences(
  references: TextLinkReference[],
  texts: Iterable<string>,
  { delimited = true }: { delimited?: boolean } = {},
): TextLinkReference[] {
  const matched = matchingLabels(buildReferenceMatcher(references), texts, delimited);
  return references.filter((reference) => matched.has(reference.label));
}

function matchingLabels(matcher: ReferenceMatcher<{ label: string }>, texts: Iterable<string>, delimited: boolean): Set<string> {
  const matched = new Set<string>();
  for (const rawText of texts) {
    const text = toDisplayText(rawText);
    for (let index = 0; index + PREFIX_LENGTH <= text.length; index += 1) {
      const candidates = matcher.byPrefix.get(text.slice(index, index + PREFIX_LENGTH));
      if (!candidates) continue;
      for (const candidate of candidates) {
        if (matched.has(candidate.label)) continue;
        if (!text.startsWith(candidate.label, index)) continue;
        if (delimited && !isWordDelimited(text, index, candidate.label.length)) continue;
        matched.add(candidate.label);
      }
    }
  }
  return matched;
}

export function collectNormBodyText(norm: NormRecord): string {
  return collectBodyText(norm);
}

export interface RelatedNormRecommendationIndexEntry {
  slug: string;
  relation: NormRelationKind;
  score: number;
}

/**
 * Berechnet die Empfehlungen für alle Normen mit denselben Regeln wie
 * `getRelatedNormRecommendations`, aber in einem Durchlauf über den Bestand:
 * Texterwähnungen werden einmal je Norm über einen Präfixindex ermittelt statt
 * paarweise. Das Ergebnis ist je Norm eine sortierte Liste von Slugs.
 */
export function buildRelatedNormRecommendationIndex(
  norms: NormRecord[],
  { limit = 5, asOf = EDITORIAL_REFERENCE_DATE, bodyTextFor = (norm: NormRecord) => collectBodyText(norm, asOf) }: { limit?: number; asOf?: string; bodyTextFor?: (norm: NormRecord) => string } = {},
): Map<string, RelatedNormRecommendationIndexEntry[]> {
  const titleFor = new Map(norms.map((norm) => [
    norm.meta.slug,
    getNormVersionIdentity(norm, getApplicableVersion(norm, asOf)).title,
  ]));
  const explicit = new Map(norms.map((norm) => [norm.meta.slug, explicitRelatedSlugs(norm)]));
  const subjectFrequency = new Map<string, number>();
  for (const entry of norms) {
    for (const subject of entry.meta.subjects) {
      subjectFrequency.set(subject, (subjectFrequency.get(subject) ?? 0) + 1);
    }
  }

  // Erwähnungen: Text der Norm enthält einen Alias einer anderen Norm; Kürzel nur als ganzes Wort.
  const aliasReferences = uniqueAliases(norms, asOf);
  const matcher = buildReferenceMatcher(aliasReferences);
  const mentions = new Map<string, Set<string>>();
  const mentionedBy = new Map<string, Set<string>>();
  for (const norm of norms) {
    const text = bodyTextFor(norm);
    const found = new Set<string>();
    for (let index = 0; index + PREFIX_LENGTH <= text.length; index += 1) {
      const candidates = matcher.byPrefix.get(text.slice(index, index + PREFIX_LENGTH));
      if (!candidates) continue;
      for (const candidate of candidates) {
        if (candidate.slug === norm.meta.slug || found.has(candidate.slug)) continue;
        if (mentionsAliasAt(text, index, candidate)) found.add(candidate.slug);
      }
    }
    mentions.set(norm.meta.slug, found);
    for (const slug of found) {
      const reverse = mentionedBy.get(slug) ?? new Set<string>();
      reverse.add(norm.meta.slug);
      mentionedBy.set(slug, reverse);
    }
  }

  const index = new Map<string, RelatedNormRecommendationIndexEntry[]>();
  for (const norm of norms) {
    const sourceExplicit = explicit.get(norm.meta.slug)!;
    const sourceMentions = mentions.get(norm.meta.slug)!;
    const sourceMentionedBy = mentionedBy.get(norm.meta.slug) ?? new Set<string>();
    const entries: RelatedNormRecommendationIndexEntry[] = [];
    for (const candidate of norms) {
      if (candidate.meta.slug === norm.meta.slug) continue;
      const candidateExplicit = explicit.get(candidate.meta.slug)!;
      let entry: RelatedNormRecommendationIndexEntry | null = null;
      if (norm.meta.predecessor === candidate.meta.slug) entry = { slug: candidate.meta.slug, relation: 'Vorgängerregelung', score: 100 };
      else if (norm.meta.successor === candidate.meta.slug) entry = { slug: candidate.meta.slug, relation: 'Nachfolgeregelung', score: 100 };
      else if (candidate.meta.predecessor === norm.meta.slug) entry = { slug: candidate.meta.slug, relation: 'Nachfolgeregelung', score: 100 };
      else if (candidate.meta.successor === norm.meta.slug) entry = { slug: candidate.meta.slug, relation: 'Vorgängerregelung', score: 100 };
      else if (candidateExplicit.has(norm.meta.slug)) {
        entry = { slug: candidate.meta.slug, relation: candidate.meta.type === 'aenderungsvorschrift' ? 'ändert' : 'verweist auf', score: 95 };
      } else if (sourceExplicit.has(candidate.meta.slug)) entry = { slug: candidate.meta.slug, relation: 'verweist auf', score: 92 };
      else if ([...candidateExplicit].some((slug) => sourceExplicit.has(slug))) {
        entry = { slug: candidate.meta.slug, relation: 'gemeinsame Rechtsgrundlage', score: 85 };
      } else if (sourceMentions.has(candidate.meta.slug)) entry = { slug: candidate.meta.slug, relation: 'verweist auf', score: 80 };
      else if (sourceMentionedBy.has(candidate.meta.slug)) {
        entry = {
          slug: candidate.meta.slug,
          relation: candidate.meta.type === 'aenderungsvorschrift'
            ? 'ändert'
            : candidate.meta.type === 'verordnung' || candidate.meta.type === 'verwaltungsvorschrift'
              ? 'führt aus'
              : 'verweist auf',
          score: 75,
        };
      } else {
        const sharedSpecificSubjects = candidate.meta.subjects.filter(
          (subject) => norm.meta.subjects.includes(subject) && (subjectFrequency.get(subject) ?? Infinity) <= 4,
        );
        if (sharedSpecificSubjects.length > 0) {
          entry = { slug: candidate.meta.slug, relation: 'gleiches Sachgebiet', score: 50 + sharedSpecificSubjects.length };
        }
      }
      if (entry) entries.push(entry);
    }
    entries.sort((left, right) =>
      right.score - left.score
      || titleFor.get(left.slug)!.localeCompare(titleFor.get(right.slug)!, 'de'));
    index.set(norm.meta.slug, entries.slice(0, limit));
  }
  return index;
}
