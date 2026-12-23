import redaktion from '../../../../content/portal/rechtshinweise.json' with { type: 'json' };
import { formatDate } from '@ostrecht/shared/lib/norms/display.ts';
import type { NormRecord, NormVersion } from '@ostrecht/shared/lib/norms/schema.ts';
import { getNormAnchorUrl, getNormUrl } from '@ostrecht/shared/lib/norms/routes.ts';
import { EDITORIAL_REFERENCE_DATE } from '@ostrecht/shared/lib/norms/versions.ts';
import { formatShortDate } from './dates.ts';
import { citationReference } from './history-labels.ts';
import type { NormStore, VersionSources } from './runtime/store.ts';

export function imZeitraum(hinweis: { von: string; bis: string }, datum: string) {
  return hinweis.von <= datum && datum <= hinweis.bis;
}

/** Redaktionelle Einordnung, getrennt von der gespeicherten Fassung und vom Trefferzähler. */
export async function rechtshinweis(store: NormStore, ziel: { slug?: string; q?: string }, datum = EDITORIAL_REFERENCE_DATE) {
  const suchwort = ziel.q?.trim().toLowerCase();
  const eintrag = redaktion.hinweise.find((h) => imZeitraum(h, datum) && (
    ziel.slug ? h.normen.includes(ziel.slug) : h.suchbegriffe.some((wort) => wort.toLowerCase() === suchwort)
  ));
  if (!eintrag || !await store.getNorm(eintrag.quelle, 'none')) return undefined;
  return {
    titel: 'Redaktioneller Hinweis für den Zeitraum vom ' + formatShortDate(eintrag.von) + ' bis einschließlich ' + formatShortDate(eintrag.bis),
    text: eintrag.text, url: getNormAnchorUrl(eintrag.quelle, eintrag.anker), beleg: eintrag.beleg,
  };
}

/** Nur die Anmerkungen dieser Fassung. Datum und Fundstelle müssen genau einen der
 * redaktionell verknüpften Rechtsakte belegen. Die Anwendung kann später beginnen. */
export function klarstellungen(norm: NormRecord, version: NormVersion, sources: VersionSources, datum = EDITORIAL_REFERENCE_DATE) {
  return (version.sourceNotes ?? []).flatMap(({ label, text }) => {
    if (!label.startsWith('Klarstellung ')) return [];
    const slugs = (norm.meta.relatedNorms ?? []).filter((slug) => sources.get(slug)?.some(({ reference }) => {
      if (!reference || reference.publicationDate > datum) return false;
      const { publicationDate, publication, issue, startPage, pages } = reference;
      const page = startPage ?? pages?.match(/^\d+/u)?.[0];
      if (!page || !label.includes(formatDate(publicationDate))) return false;
      const citation = citationReference(label);
      return [publication, `${publication} ${publicationDate.slice(0, 4)}`]
        .some((journal) => citation === `${journal} Nr. ${issue} S. ${page}`);
    }));
    return slugs.length === 1 ? [{ text, beleg: label, url: getNormUrl(slugs[0]) }] : [];
  });
}
