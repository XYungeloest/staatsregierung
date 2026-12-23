import type { NormRecord } from '@ostrecht/shared/lib/norms/schema.ts';

export const NORM_RELATION_KINDS = [
  'amends',
  'amended-by',
  'corrects',
  'corrected-by',
  'enacts',
  'enacted-by',
  'repeals',
  'repealed-by',
  'predecessor',
  'successor',
  'part-of',
  'contains',
] as const;

export type NormRelationKind = (typeof NORM_RELATION_KINDS)[number];

export interface NormRelation {
  kind: NormRelationKind;
  norm: NormRecord;
  date?: string;
  citation?: string;
  resultingNorm?: NormRecord;
  resultingVersionId?: string;
}

export type NormRelationLookup = Map<string, NormRelation[]>;

function relationKey(relation: NormRelation): string {
  return [
    relation.kind,
    relation.norm.meta.slug,
    relation.date,
    relation.resultingNorm?.meta.slug,
    relation.resultingVersionId,
  ].join(':');
}

export function buildNormRelations(records: NormRecord[]): NormRelationLookup {
  const recordsBySlug = new Map(records.map((record) => [record.meta.slug, record]));
  const relations: NormRelationLookup = new Map(records.map((record) => [record.meta.slug, []]));
  const knownRelations = new Map(records.map((record) => [record.meta.slug, new Set<string>()]));

  const add = (owner: NormRecord, relation: NormRelation): void => {
    if (owner.meta.slug === relation.norm.meta.slug) return;
    const key = relationKey(relation);
    const known = knownRelations.get(owner.meta.slug)!;
    if (known.has(key)) return;
    known.add(key);
    relations.get(owner.meta.slug)!.push(relation);
  };

  const addPair = (
    left: NormRecord,
    leftKind: NormRelationKind,
    right: NormRecord,
    rightKind: NormRelationKind,
    details: Omit<NormRelation, 'kind' | 'norm'> = {},
  ): void => {
    add(left, { kind: leftKind, norm: right, ...details });
    add(right, { kind: rightKind, norm: left, ...details });
  };

  for (const record of records) {
    if (record.meta.enactingNorm) {
      const parent = recordsBySlug.get(record.meta.enactingNorm);
      if (parent) addPair(record, 'enacted-by', parent, 'enacts', { resultingNorm: record });
    }

    for (const targetSlug of [record.meta.enactedNorm, ...(record.meta.enactedNorms ?? [])].filter(Boolean) as string[]) {
      const target = recordsBySlug.get(targetSlug);
      if (target) addPair(record, 'enacts', target, 'enacted-by', { resultingNorm: target });
    }

    if (record.meta.containedIn) {
      // Artikel einer Mantelvorschrift, den REVOSax als eigene Vorschrift führt.
      const envelope = recordsBySlug.get(record.meta.containedIn);
      if (envelope) addPair(record, 'part-of', envelope, 'contains');
    }

    if (record.meta.predecessorSlug) {
      const predecessor = recordsBySlug.get(record.meta.predecessorSlug);
      if (predecessor) addPair(record, 'predecessor', predecessor, 'successor');
    }
    if (record.meta.successorSlug) {
      const successor = recordsBySlug.get(record.meta.successorSlug);
      if (successor) addPair(record, 'successor', successor, 'predecessor');
    }
  }

  for (const target of records) {
    for (const entry of target.history.entries) {
      if (!entry.relatedNorm) continue;
      const act = recordsBySlug.get(entry.relatedNorm);
      if (!act) continue;
      const correction = entry.type === 'notice' && act.meta.type === 'berichtigung';
      if (!correction && entry.type !== 'amendment' && entry.type !== 'repeal') continue;
      const details = {
        date: entry.date,
        citation: entry.citation,
        resultingNorm: target,
        resultingVersionId: entry.affectingVersionId ?? undefined,
      };
      addPair(
        target,
        correction ? 'corrected-by' : entry.type === 'repeal' ? 'repealed-by' : 'amended-by',
        act,
        correction ? 'corrects' : entry.type === 'repeal' ? 'repeals' : 'amends',
        details,
      );
    }
  }

  // Unpräzise Metadaten ergänzen nur fehlende Beziehungen. Ein Hinweis allein
  // belegt keine Rechtsänderung, auch wenn der Akt das Ziel als betroffen nennt.
  const addAffected = (act: NormRecord, target: NormRecord) => {
    if (target.history.entries.some((entry) => entry.relatedNorm === act.meta.slug
      && ['amendment', 'repeal', 'notice'].includes(entry.type))) return;
    if (act.meta.type === 'berichtigung') {
      addPair(act, 'corrects', target, 'corrected-by', { resultingNorm: target });
    } else {
      addPair(act, 'amends', target, 'amended-by', { resultingNorm: target });
    }
  };
  for (const record of records) {
    for (const slug of record.meta.affectedNorms ?? []) {
      const target = recordsBySlug.get(slug);
      if (target) addAffected(record, target);
    }
    for (const slug of record.meta.affectedByNorms ?? []) {
      const act = recordsBySlug.get(slug);
      if (act) addAffected(act, record);
    }
  }

  for (const entries of relations.values()) {
    entries.sort((left, right) =>
      (left.date ?? '').localeCompare(right.date ?? '')
      || left.norm.meta.title.localeCompare(right.norm.meta.title, 'de'),
    );
  }

  return relations;
}

/** Serialisierbare Sicht einer Normbeziehung für die Runtime-Projektion. */
export interface NormRelationView {
  kind: NormRelationKind;
  slug: string;
  title: string;
  shortTitle: string;
  type: string;
  date?: string;
  citation?: string;
  resultingSlug?: string;
  resultingVersionId?: string;
  resultingVersionValidFrom?: string;
  resultingVersionUrl?: string;
}

export function toNormRelationViews(
  relations: NormRelation[],
  {
    identityFor,
    versionUrlFor,
  }: {
    identityFor: (norm: NormRecord) => { title: string; shortTitle: string };
    versionUrlFor: (norm: NormRecord, versionId: string) => string | undefined;
  },
): NormRelationView[] {
  return relations.map((relation) => {
    const identity = identityFor(relation.norm);
    const resultingVersion = relation.resultingNorm && relation.resultingVersionId
      ? relation.resultingNorm.versions.find((entry) => entry.versionId === relation.resultingVersionId)
      : undefined;
    return {
      kind: relation.kind,
      slug: relation.norm.meta.slug,
      title: identity.title,
      shortTitle: identity.shortTitle,
      type: relation.norm.meta.type,
      ...(relation.date ? { date: relation.date } : {}),
      ...(relation.citation ? { citation: relation.citation } : {}),
      ...(relation.resultingNorm ? { resultingSlug: relation.resultingNorm.meta.slug } : {}),
      ...(relation.resultingVersionId ? { resultingVersionId: relation.resultingVersionId } : {}),
      ...(resultingVersion ? { resultingVersionValidFrom: resultingVersion.validFrom } : {}),
      ...(relation.resultingNorm && resultingVersion
        ? { resultingVersionUrl: versionUrlFor(relation.resultingNorm, resultingVersion.versionId) }
        : {}),
    };
  });
}
