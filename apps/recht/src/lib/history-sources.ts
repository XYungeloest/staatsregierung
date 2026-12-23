import type { NormPublicationReference } from '@ostrecht/shared/lib/norms/publications.ts';
import type { NormHistoryEntry, NormRecord } from '@ostrecht/shared/lib/norms/schema.ts';
import { toDisplayText } from '@ostrecht/shared/lib/norms/presentation.ts';
import { historyCitationLabel } from './history-labels.ts';
import type { VersionSources } from './runtime/store.ts';

function issueKey(citation: string) {
  return toDisplayText(citation).replace(/\s+S\.\s*\d.*$/u, '').replace(/[.\s]/gu, '').toLowerCase();
}

/** Der Eintrag kann eine einzelne Stelle mitten im Akt zitieren. Die Ausgabe identifiziert
 * den Beleg, die Seite stammt deshalb vorrangig aus der Historie. */
function matchesIssue(citation: string, ref: NormPublicationReference): boolean {
  const key = issueKey(citation);
  return [ref.publicationTitle, historyCitationLabel({ type: 'initial', citation: ref.citation }),
    `${ref.publication} ${ref.publicationDate.slice(0, 4)} Nr. ${ref.issue}`]
    .some((value) => value && issueKey(value) === key);
}

export function historySource(norm: NormRecord, entry: NormHistoryEntry, sources: VersionSources) {
  const original = entry.type === 'initial' || entry.type === 'commencement';
  const slug = original ? norm.meta.slug : entry.relatedNorm ?? norm.meta.slug;
  const candidates = sources.get(slug) ?? [];
  const citation = historyCitationLabel(entry);
  const correction = entry.type === 'notice' && Boolean(entry.relatedNorm) && candidates.some((candidate) => candidate.type === 'berichtigung');
  const issues = new Map<string, NormPublicationReference>();
  for (const { versionId, reference } of candidates) {
    if (!reference) continue;
    if (original) {
      if (versionId !== (norm.history.initialVersionId ?? entry.affectingVersionId)) continue;
    } else {
      // Ohne eigenen verknüpften Akt zählt nur ein gleichlautender Beleg der Folgefassung.
      if (!entry.relatedNorm && (!citation || versionId !== entry.affectingVersionId || versionId === norm.history.initialVersionId)) continue;
      if (citation && !matchesIssue(citation, reference)) continue;
    }
    issues.set(reference.publicationSlug, reference);
  }
  const reference = issues.size === 1 ? issues.values().next().value : undefined;
  const label = citation || (reference
    ? historyCitationLabel({ type: 'initial', citation: reference.citation }) || reference.publicationTitle
    : toDisplayText(entry.citation ?? ''));
  return { reference, label, correction };
}
