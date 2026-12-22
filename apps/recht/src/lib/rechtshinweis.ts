import redaktion from '../../../../content/portal/rechtshinweise.json' with { type: 'json' };
import { getNormAnchorUrl } from '@ostrecht/shared/lib/norms/routes.ts';
import { EDITORIAL_REFERENCE_DATE } from '@ostrecht/shared/lib/norms/versions.ts';
import { formatShortDate } from './dates.ts';
import type { NormStore } from './runtime/store.ts';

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
