import { EDITORIAL_REFERENCE_DATE, LEGAL_CHANGE_ENTRY_TYPES } from '@ostrecht/shared/lib/norms/versions.ts';
import { getLawPortalUrl, getNormHistoryUrl, toDisplayText } from '@ostrecht/shared/lib/norms/index.ts';

import { describeChange, describeChangeCause, isSunsetEntry } from './history-labels.ts';
import { shortCitation } from './norm-head.ts';
import type { ChangeQuery, NormChange, NormStore } from './runtime/store.ts';
import { referenceDateLabel } from './vocabulary.ts';

/**
 * Änderungsdienst (P1): drei Spalten der Rechtswirkung – „Neu in Kraft getreten“, „Verkündet,
 * noch nicht in Kraft“, „Außer Kraft getreten“ – aus der D1-Projektion, ohne den Normenbestand zu
 * laden. Berichtigungen stehen gesondert. Startseite und RSS lesen dieselben Rubriken.
 */
export const CHANGE_SERVICE_LIMIT = 5;
// Die Eingabe ist nach Datum und innerhalb des Tages stabil sortiert.
export function ganzeTage(eintraege: NormChange[]): NormChange[] {
  const grenze = eintraege[CHANGE_SERVICE_LIMIT - 1]?.date;
  const ende = eintraege.findIndex((e, i) => i >= CHANGE_SERVICE_LIMIT && e.date !== grenze);
  return ende < 0 ? eintraege : eintraege.slice(0, ende);
}

async function spalte(store: NormStore, query: Omit<ChangeQuery, 'limit' | 'distinctNorms'>) {
  // Auch eine volle Kandidatenseite kann mitten im selben Tag enden.
  for (let limit = CHANGE_SERVICE_LIMIT + 1; ; limit *= 2) {
    const rows = await store.listChanges({ ...query, limit, distinctNorms: true });
    const sichtbar = ganzeTage(rows);
    if (sichtbar.length < limit) return sichtbar;
  }
}

export type ChangeServiceColumnKey = 'current' | 'future' | 'repealed' | 'corrections';

export interface ChangeServiceColumn {
  key: ChangeServiceColumnKey;
  heading: string;
  tone: 'in-force' | 'future' | 'repealed' | 'notice';
  entries: NormChange[];
  empty: string;
}

/**
 * Ereigniswort einer Zeile: die Rechtswirkung, nicht die Art der Vorschrift. Eingetretene und
 * künftige Wirkung bilden ein Wortpaar („erstmals in Kraft“ / „tritt in Kraft“), damit die
 * Spalten dieselbe Aussage in derselben Reihenfolge treffen. Eine Befristung ist keine Aufhebung
 * durch eine andere Vorschrift (Art „Befristung“ im Änderungsverlauf, `isSunsetEntry`).
 */
function isSunset(change: NormChange): boolean {
  return isSunsetEntry({ type: change.changeType, title: change.title, note: change.note, relatedNorm: change.relatedNorm });
}

export function eventLabel(change: NormChange): string {
  if (change.type === 'berichtigung' && change.changeType === 'initial') return 'Berichtigung veröffentlicht';
  if (isSunset(change)) return 'außer Kraft getreten (Befristung)';
  if (change.changeType === 'repeal') return 'aufgehoben';
  if (change.changeType === 'commencement') return 'weitere Vorschriften in Kraft';
  return change.changeType === 'initial' ? 'erstmals in Kraft' : 'geändert';
}

export function futureEventLabel(change: NormChange): string {
  if (change.type === 'berichtigung' && change.changeType === 'initial') return 'Berichtigung wird veröffentlicht';
  if (isSunset(change)) return 'tritt außer Kraft (Befristung)';
  if (change.changeType === 'repeal') return 'tritt außer Kraft';
  if (change.changeType === 'commencement') return 'weitere Vorschriften treten in Kraft';
  return change.changeType === 'initial' ? 'tritt in Kraft' : 'wird geändert';
}

/** Ereigniswort je Spalte: künftige Spalte in der Zukunftsform. */
export function columnEventLabel(column: ChangeServiceColumnKey, change: NormChange): string {
  return column === 'future' ? futureEventLabel(change) : eventLabel(change);
}

/**
 * Detailzeile: die Ursache ohne das Ereigniswort und die Fundstelle. Auf der Startseite steht
 * die Fundstelle allein, wo der Eintragstitel nur das Vollzitat wiederholt; der vollständige
 * Wortlaut steht im Änderungsverlauf der Vorschrift.
 */
export function changeDetail(change: NormChange): string[] {
  const cause = describeChangeCause(change);
  const reference = shortCitation(change.citation);
  if (cause && reference && !cause.includes(reference)) return [cause, reference];
  return [cause || reference || describeChange(change)];
}

export async function loadChangeService(store: NormStore, referenceDate: string = EDITORIAL_REFERENCE_DATE): Promise<ChangeServiceColumn[]> {
  const changeTypes = [...LEGAL_CHANGE_ENTRY_TYPES];
  const inForceTypes = changeTypes.filter((type) => type !== 'repeal');
  const [inForce, future, repealed] = await Promise.all([
    // Neu in Kraft getreten: Erlass und Änderung bis zum Stichtag, je Norm das jüngste Ereignis.
    spalte(store, { changeTypes: inForceTypes, until: referenceDate, order: 'desc' }),
    // Verkündet, noch nicht in Kraft: alle Rechtsereignisse nach dem Stichtag, nächstes zuerst.
    spalte(store, { changeTypes, after: referenceDate, order: 'asc' }),
    // Außer Kraft getreten: Aufhebungen bis zum Stichtag.
    spalte(store, { changeTypes: ['repeal'], until: referenceDate, order: 'desc' }),
  ]);
  // Die Tagesauswahl bleibt erhalten. Deklaratorische Veröffentlichungen stehen
  // separat und behalten im Feed die Kennung des ursprünglichen Eintrags.
  const corrections = inForce.filter((row) => row.type === 'berichtigung' && row.changeType === 'initial');
  const columns: ChangeServiceColumn[] = [
    { key: 'current', heading: 'Neu in Kraft getreten', tone: 'in-force', entries: inForce.filter((row) => !corrections.includes(row)), empty: 'Im Bestand ist keine neu in Kraft getretene Vorschrift verzeichnet.' },
    { key: 'future', heading: 'Verkündet, noch nicht in Kraft', tone: 'future', entries: future, empty: 'Derzeit ist keine künftige Änderung verkündet.' },
    { key: 'repealed', heading: 'Außer Kraft getreten', tone: 'repealed', entries: repealed, empty: 'Im Bestand ist keine Aufhebung verzeichnet.' },
  ];
  if (corrections.length) columns.push({
    key: 'corrections', heading: 'Berichtigungen', tone: 'notice', entries: corrections, empty: '',
  });
  return columns;
}

function escapeXml(value: string): string {
  return value.replace(/&/gu, '&amp;').replace(/"/gu, '&quot;').replace(/'/gu, '&apos;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;');
}

/** RFC-822-Datum der Rechtswirkung (Mittag UTC, wie der Pressefeed des Staatsportals). */
function rfc822(date: string): string {
  return new Date(`${date}T12:00:00Z`).toUTCString();
}

export const CHANGE_FEED_PATH = '/aenderungsdienst/rss.xml';
export const CHANGE_FEED_TITLE = 'OstRecht – Änderungsdienst';

/**
 * RSS 2.0 des gesamten Änderungsdiensts (E38): je Spalte fünf Einträge samt restlichem Tag, jeder mit
 * Titel „<Kurztitel> <Ereigniswort>“, Ursache und Fundstelle, Kategorie der Spalte, Link auf den
 * Änderungsverlauf der Vorschrift, Datum der Rechtswirkung und stabiler Kennung aus Slug, Datum
 * und Ereignisart. Keine Feeds je Vorschrift, keine E-Mail.
 */
export function buildChangeFeed(columns: ChangeServiceColumn[], options: { baseUrl: URL; referenceDate?: string }): string {
  const referenceDate = options.referenceDate ?? EDITORIAL_REFERENCE_DATE;
  const absolute = (path: string): string => new URL(path, options.baseUrl).toString();
  const items = columns.flatMap((column) => ganzeTage(column.entries).map((change) => {
    const link = absolute(getNormHistoryUrl(change.slug));
    const name = toDisplayText(change.normShortTitle || change.normTitle);
    const event = columnEventLabel(column.key, change);
    const title = column.key === 'corrections' ? `${name} – ${event}` : `${name} ${event}`;
    return [
      '<item>',
      `<title>${escapeXml(title)}</title>`,
      `<link>${escapeXml(link)}</link>`,
      `<guid isPermaLink="false">${escapeXml(`${change.slug}:${change.date}:${change.changeType}`)}</guid>`,
      `<category>${escapeXml(column.heading)}</category>`,
      `<pubDate>${rfc822(change.date)}</pubDate>`,
      `<description>${escapeXml(changeDetail(change).join(' · '))}</description>`,
      '</item>',
    ].join('');
  }));
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '<channel>',
    `<title>${escapeXml(CHANGE_FEED_TITLE)}</title>`,
    `<link>${escapeXml(absolute(`${getLawPortalUrl()}#aenderungsdienst`))}</link>`,
    `<atom:link href="${escapeXml(absolute(CHANGE_FEED_PATH))}" rel="self" type="application/rss+xml"/>`,
    `<description>${escapeXml(`Neu in Kraft getretene, verkündete und außer Kraft getretene Vorschriften des Ostdeutschen Freistaates, ${referenceDateLabel(referenceDate)}.`)}</description>`,
    '<language>de</language>',
    `<lastBuildDate>${rfc822(referenceDate)}</lastBuildDate>`,
    ...items,
    '</channel>',
    '</rss>',
  ].join('\n');
}
