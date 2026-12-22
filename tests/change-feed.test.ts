import assert from 'node:assert/strict';
import test from 'node:test';

import { getNormHistoryUrl } from '@ostrecht/shared/lib/norms/routes.ts';

import { buildChangeFeed, loadChangeService, CHANGE_FEED_PATH, eventLabel, futureEventLabel, type ChangeServiceColumn } from '../apps/recht/src/lib/change-service.ts';
import type { NormChange, NormStore } from '../apps/recht/src/lib/runtime/store.ts';

/** Verlaufslinks folgen den Routen des Rechtsportals (relativ im Rechtsportal, sonst absolut) und werden gegen die Feed-Adresse aufgelöst. */
const BASE = new URL('https://recht.example.test/');
const historyLink = (slug: string): string => new URL(getNormHistoryUrl(slug), BASE).toString().replace(/[.*+?^${}()|[\]\\/]/gu, '\\$&');

/**
 * RSS des Änderungsdiensts (E38): wohlgeformt, fünf Einträge je Spalte samt letztem Tag,
 * Datum der Rechtswirkung nach RFC 822, stabile Kennung, Titel wie auf der Startseite.
 */
function change(overrides: Partial<NormChange> & Pick<NormChange, 'slug' | 'date' | 'changeType'>): NormChange {
  return {
    normTitle: `Gesetz über ${overrides.slug}`,
    normShortTitle: `Kurz ${overrides.slug}`,
    type: 'gesetz',
    title: 'Änderung durch das Testgesetz',
    citation: 'Gesetz vom 3. September 2026 (OGVBl. 2026 Nr. 970 S. 2)',
    ...overrides,
  };
}

function columns(count: number): ChangeServiceColumn[] {
  const many = (prefix: string, changeType: NormChange['changeType']) => Array.from({ length: count }, (_, index) => change({ slug: `${prefix}-${index}`, date: `2026-0${(index % 8) + 1}-1${index % 9}`, changeType }));
  return [
    { key: 'current', heading: 'Neu in Kraft getreten', tone: 'in-force', entries: many('neu', 'amendment'), empty: '' },
    { key: 'future', heading: 'Verkündet, noch nicht in Kraft', tone: 'future', entries: many('bald', 'initial'), empty: '' },
    { key: 'repealed', heading: 'Außer Kraft getreten', tone: 'repealed', entries: many('weg', 'repeal'), empty: '' },
  ];
}

/** Minimaler Wohlgeformtheitstest: Deklaration, ausgeglichene Elemente, keine nackten „&“ oder „<“. */
function assertWellFormed(xml: string): void {
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  const body = xml.slice(xml.indexOf('?>') + 2);
  assert.doesNotMatch(body, /&(?!amp;|lt;|gt;|quot;|apos;|#\d+;)/u, 'unmaskiertes &');
  const stack: string[] = [];
  for (const match of body.matchAll(/<(\/?)([\w:]+)[^<>]*?(\/?)>/gu)) {
    const [, closing, name, selfClosing] = match;
    if (selfClosing) continue;
    if (closing) assert.equal(stack.pop(), name, `schließendes </${name}>`);
    else stack.push(name);
  }
  assert.deepEqual(stack, [], 'alle Elemente geschlossen');
  const text = body.replace(/<[^<>]*>/gu, '');
  assert.doesNotMatch(text, /[<>]/u, 'nackte spitze Klammern im Text');
}

test('der Feed ist wohlgeformt, nennt bei verschiedenen Tagen 15 Einträge und datiert nach RFC 822', () => {
  const xml = buildChangeFeed(columns(9), { baseUrl: BASE, referenceDate: '2026-09-08' });
  assertWellFormed(xml);
  const items = xml.match(/<item>/gu) ?? [];
  assert.equal(items.length, 15);
  for (const [, date] of xml.matchAll(/<pubDate>([^<]+)<\/pubDate>/gu)) assert.match(date, /^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/u);
  assert.match(xml, /<lastBuildDate>Tue, 08 Sep 2026 12:00:00 GMT<\/lastBuildDate>/u);
  assert.match(xml, new RegExp(`<atom:link href="https://recht\\.example\\.test${CHANGE_FEED_PATH}" rel="self"`, 'u'));
  assert.match(xml, /<title>OstRecht – Änderungsdienst<\/title>/u);
});

test('Einträge tragen Titel wie die Startseite, Kategorie, Verlaufslink und stabile Kennung', () => {
  const xml = buildChangeFeed([
    { key: 'current', heading: 'Neu in Kraft getreten', tone: 'in-force', entries: [change({ slug: 'testgesetz', date: '2026-03-25', changeType: 'amendment', normShortTitle: 'Ostdeutsches Testgesetz' })], empty: '' },
    { key: 'future', heading: 'Verkündet, noch nicht in Kraft', tone: 'future', entries: [change({ slug: 'kuenftiges-gesetz', date: '2099-01-01', changeType: 'initial', normShortTitle: 'Zukunftsgesetz', title: 'Verkündung.' })], empty: '' },
    { key: 'repealed', heading: 'Außer Kraft getreten', tone: 'repealed', entries: [change({ slug: 'alt-vo', date: '2026-03-25', changeType: 'repeal', normShortTitle: 'Alt & Neu', title: 'Aufhebung durch Artikel 2' })], empty: '' },
  ], { baseUrl: BASE, referenceDate: '2026-09-08' });
  assertWellFormed(xml);
  assert.match(xml, new RegExp(`<title>Ostdeutsches Testgesetz geändert</title><link>${historyLink('testgesetz')}</link><guid isPermaLink="false">testgesetz:2026-03-25:amendment</guid><category>Neu in Kraft getreten</category>`, 'u'));
  assert.match(xml, /<description>durch das Testgesetz · OGVBl\. 2026 Nr\. 970 S\. 2<\/description>/u);
  assert.match(xml, /<title>Zukunftsgesetz tritt in Kraft<\/title>/u);
  // Platzhaltertitel liefern keine Ursache: die Fundstelle steht allein.
  assert.match(xml, /<guid isPermaLink="false">kuenftiges-gesetz:2099-01-01:initial<\/guid><category>Verkündet, noch nicht in Kraft<\/category><pubDate>[^<]+<\/pubDate><description>OGVBl\. 2026 Nr\. 970 S\. 2<\/description>/u);
  assert.match(xml, /<title>Alt &amp; Neu aufgehoben<\/title>/u);
});

test('eine Befristung heißt im Änderungsdienst nicht „aufgehoben“, eine Aufhebung durch eine andere Vorschrift schon', () => {
  const sunset = change({ slug: 'befristet', date: '2026-06-01', changeType: 'repeal', title: 'Tritt durch Befristung im Text außer Kraft.', relatedNorm: null });
  assert.equal(eventLabel(sunset), 'außer Kraft getreten (Befristung)');
  assert.equal(futureEventLabel(sunset), 'tritt außer Kraft (Befristung)');
  const noteOnly = change({ slug: 'befristet-hinweis', date: '2026-06-01', changeType: 'repeal', title: 'Mit Ablauf des 31. Mai 2026 außer Kraft getreten.', note: 'Befristung nach der Schlussbestimmung.' });
  assert.equal(eventLabel(noteOnly), 'außer Kraft getreten (Befristung)');
  const repealed = change({ slug: 'aufgehoben', date: '2026-06-01', changeType: 'repeal', title: 'Befristung aufgehoben.', relatedNorm: 'testaufhebungsgesetz' });
  assert.equal(eventLabel(repealed), 'aufgehoben');
  assert.equal(futureEventLabel(repealed), 'tritt außer Kraft');
});

test('Tagesgrenzen gelten getrennt pro Rubrik, auch jenseits der ersten Kandidatenseite', async () => {
  const testdaten = columns(18);
  for (const { key, entries } of testdaten) {
    entries.forEach((row, i) => {
      row.date = key === 'future' ? (i < 9 ? '2099-01-01' : '2099-01-02')
        : i < 2 ? '2026-04-04' : i < 15 ? '2026-04-03' : '2026-04-02';
    });
  }
  const store: Pick<NormStore, 'listChanges'> = {
    async listChanges({ after, changeTypes, limit }) {
      return testdaten[after ? 1 : changeTypes?.length === 1 ? 2 : 0].entries.slice(0, limit);
    },
  };
  const auswahl = await loadChangeService(store as NormStore, '2026-04-04');
  assert.deepEqual(auswahl.map(({ entries }) => entries.length), [15, 9, 15]);
  const feed = buildChangeFeed(testdaten, { baseUrl: BASE });
  assert.equal(feed, buildChangeFeed(auswahl, { baseUrl: BASE }));
  const ids = [...feed.matchAll(/<guid[^>]*>([^<]+)/gu)].map((match) => match[1]);
  assert.equal(ids.length, 39);
  assert.equal(new Set(ids).size, ids.length);
});
