import type { NormMeta } from '@ostrecht/shared/lib/norms/schema.ts';
import { comparePublicationsNewestFirst, getPublicationLabel, type Verkuendung } from '@ostrecht/shared/lib/norms/publications.ts';
import { getNormUrl, getPublicationUrl } from '@ostrecht/shared/lib/norms/routes.ts';
import type { ActionPlanItem } from '@ostrecht/shared/lib/portal/dashboard-content.ts';
import type { LegislativeProcedure } from '@ostrecht/shared/lib/portal/legislation.ts';
import { getTopicUrl } from '@ostrecht/shared/lib/portal/routes.ts';
import type { ThemenRechtsgrundlage, Themenseite } from '@ostrecht/shared/lib/portal/schema.ts';

export function publicLegalSources(norms: NormMeta[], publications: Verkuendung[]) {
  const normBySlug = new Map(norms.map((norm) => [norm.slug, norm]));
  const publicationBySlug = new Map(publications.map((issue) => [issue.slug, issue]));
  const publicationByNorm = new Map<string, Verkuendung>();
  for (const issue of [...publications].sort(comparePublicationsNewestFirst)) {
    for (const { normSlug } of issue.entries) {
      if (normSlug && !publicationByNorm.has(normSlug)) publicationByNorm.set(normSlug, issue);
    }
  }
  return (reference: ThemenRechtsgrundlage) => ({
    ...reference,
    norm: reference.normSlug ? normBySlug.get(reference.normSlug) : undefined,
    publication: reference.publicationSlug ? publicationBySlug.get(reference.publicationSlug)
      : reference.normSlug ? publicationByNorm.get(reference.normSlug) : undefined,
  });
}

export type PublicLegalSource = ReturnType<ReturnType<typeof publicLegalSources>>;

// Ein Ausgabetag bleibt zusammen. Ältere Quellen bleiben über die vollständige Liste erreichbar.
export function topicPublications(references: Pick<PublicLegalSource, 'publication' | 'label'>[], date: string) {
  const issues = new Map<string, { publication: Verkuendung; label: string }>();
  for (const { publication, label } of references) {
    if (publication && publication.date <= date && !issues.has(publication.slug)) {
      issues.set(publication.slug, { publication, label });
    }
  }
  const sorted = [...issues.values()].sort(({ publication: a }, { publication: b }) =>
    b.date.localeCompare(a.date) || a.publication.localeCompare(b.publication, 'de') || a.year - b.year
    || a.issue.localeCompare(b.issue, 'de', { numeric: true }));
  const current = sorted.filter(({ publication }) => publication.date === sorted[0].publication.date);
  return { current, older: sorted.slice(current.length) };
}

// Zeitgebundene Erläuterung und Status im Quellenverzeichnis verwenden dasselbe Intervall.
export function legalStatusOn(norm: Pick<NormMeta, 'effectiveDate' | 'expiryDate'>, date: string) {
  if (!norm.effectiveDate) return undefined;
  if (date < norm.effectiveDate) return 'future-effective';
  return norm.expiryDate && date > norm.expiryDate ? 'repealed' : 'in-force';
}

export function currentLawStatements(
  references: ReadonlyArray<{ whileInForce?: string; norm?: Pick<NormMeta, 'effectiveDate' | 'expiryDate'> }>,
  referenceDate: string,
  agreement?: { effective: string; until: string },
): string[] {
  const statements = references.flatMap(({ whileInForce, norm }) =>
    whileInForce && norm && legalStatusOn(norm, referenceDate) === 'in-force'
      ? [whileInForce] : []);
  if (agreement && agreement.effective <= referenceDate && referenceDate <= agreement.until) {
    statements.unshift('Die Verwaltungsvereinbarung verpflichtet beide Länder, ihre humanitäre Hilfe abzustimmen. Jedes Land entscheidet selbst über seine Mittel.');
  }
  return statements;
}

export function projectPublicStatus(items: ActionPlanItem[], topics: Themenseite[], procedures: LegislativeProcedure[],
  resolveSource: ReturnType<typeof publicLegalSources>) {
  // Redigierte hrefs sind kanonische Portalpfade, auch bei einem Build mit abweichender Basis.
  const topicByPath = new Map(topics.map((topic) => [`/themen/${topic.slug}/`, topic]));
  function publicReference(reference: ThemenRechtsgrundlage) {
    const { label, note, norm, publication } = resolveSource(reference);
    return {
      label, note,
      norm: norm && { slug: norm.slug, href: getNormUrl(norm.slug), status: norm.status,
        effectiveDate: norm.effectiveDate, expiryDate: norm.expiryDate },
      publication: publication && { slug: publication.slug, href: getPublicationUrl(publication.slug),
        label: getPublicationLabel(publication), date: publication.date },
    };
  }
  return items.map((item) => {
    const topic = topicByPath.get(item.href);
    return {
      ...item,
      legalReferences: (item.references ?? []).map(publicReference),
      topic: topic ? {
        slug: topic.slug, title: topic.title, href: getTopicUrl(topic.slug), status: topic.status,
        updatedAt: topic.updatedAt, beschlossen: topic.beschlossen, geltendesRecht: topic.geltendesRecht, umgesetzt: topic.umgesetzt,
        naechsteSchritte: topic.naechsteSchritte, legalReferences: topic.rechtsgrundlagen.map(publicReference),
        procedures: procedures.filter((procedure) => procedure.relatedTopics.includes(topic.slug)).map((procedure) => ({
          slug: procedure.slug, title: procedure.shortTitle, documentNumber: procedure.documentNumber,
          stage: procedure.stage, statusLabel: procedure.statusLabel, confirmedAsOf: procedure.confirmedAsOf,
          decidedOn: procedure.decidedOn, promulgatedOn: procedure.promulgatedOn, effectiveOn: procedure.effectiveOn,
          implementationOn: procedure.implementationOn,
        })),
      } : null,
    };
  });
}
