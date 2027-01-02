import { pressIdentifiers } from '@ostrecht/shared/lib/portal/search-text.ts';
import assert from 'node:assert/strict';
import test from 'node:test';

import { buildSnippet, findTermRanges, rankEntries, scoreEntry, toSearchTerms, type RankableEntry } from '../apps/portal/src/lib/search-ranking.ts';

/**
 * Die dauerhaften Rangregeln der Portalsuche laufen gegen synthetische Datensätze: eine
 * Portalseite, eine konkurrierende Vorschrift, ein reiner Volltexttreffer und eine Vorschrift
 * mit Abkürzung. So verändert eine redaktionelle Änderung unter `content/` das Ergebnis nicht;
 * gegen den echten Bestand wird während der Entwicklung gemessen, nicht in der Prüfung.
 */
const portalLanding: RankableEntry = {
  id: '/musterbereich/',
  title: 'Musterplan 2030/2031',
  aliases: ['Musterbereich'],
  description: 'Einstieg in den Musterbereich mit Eckwerten und Teilplänen.',
  url: '/musterbereich/',
  text: 'Musterbereich Eckwerte Teilpläne Ausgaben Einnahmen',
  typeLabel: 'Musterbereich',
  landing: true,
};

const portalDetail: RankableEntry = {
  id: '/musterbereich/teilplan/',
  title: 'Teilplan 04',
  description: 'Ansätze des Teilplans 04.',
  url: '/musterbereich/teilplan/',
  text: 'Teilplan Musterbereich Ansatz Kapitel',
  typeLabel: 'Musterbereich',
};

const portalFullTextOnly: RankableEntry = {
  id: '/service/hinweise/',
  title: 'Hinweise zur Nutzung',
  description: 'Kurze Hinweise zur Bedienung des Portals.',
  url: '/service/hinweise/',
  text: 'Die Seite erläutert den Musterbereich und nennt die zuständige Stelle. Ein Prüfwort steht hier: Wegmarkenbegriff.',
  typeLabel: 'Service',
};

const lawGeneric: RankableEntry = {
  id: '/norm/musterordnung/',
  title: 'Musterbereichsordnung des Musterlandes',
  aliases: ['MustBO'],
  description: '',
  url: '/norm/musterordnung/',
  text: 'Musterrecht Verwaltung',
  typeLabel: 'Recht',
};

const lawAbbreviated: RankableEntry = {
  id: '/norm/mustergesetz/',
  title: 'Gesetz über die Musterordnung im Musterland',
  aliases: ['MustG', 'Mustergesetz'],
  description: '',
  url: '/norm/mustergesetz/',
  text: 'Musterrecht Verwaltung Zuständigkeit',
  typeLabel: 'Recht',
};

const PORTAL = [portalLanding, portalDetail, portalFullTextOnly];
const LAW = [lawGeneric, lawAbbreviated];

test('Portalsuche: ein Bereichseinstieg steht vor gleichnamigen Vorschriften', () => {
  const hits = rankEntries(PORTAL, LAW, 'Musterbereich');
  assert.equal(hits[0]?.entry.id, portalLanding.id, `Reihenfolge: ${hits.map((hit) => hit.entry.id).join(', ')}`);
  assert.equal(hits[0]?.area, 'portal');
  assert.ok(hits.some((hit) => hit.area === 'law'), 'Vorschriften erscheinen weiterhin, nur später');
});

test('Portalsuche: eine exakt eingegebene Abkürzung führt zu ihrer Vorschrift', () => {
  const hits = rankEntries(PORTAL, LAW, 'MustG');
  assert.equal(hits[0]?.entry.id, lawAbbreviated.id, `Reihenfolge: ${hits.map((hit) => hit.entry.id).join(', ')}`);
  assert.equal(hits[0]?.area, 'law');
});

test('Portalsuche: ohne Rechtsbestand bleiben nur Portaltreffer', () => {
  const hits = rankEntries(PORTAL, [], 'Musterbereich');
  assert.ok(hits.length > 0);
  assert.ok(hits.every((hit) => hit.area === 'portal'));
});

test('Portalsuche: ein Begriff, der nur im Fließtext steht, wird gefunden', () => {
  const hits = rankEntries(PORTAL, LAW, 'Wegmarkenbegriff');
  assert.equal(hits.length, 1);
  assert.equal(hits[0]?.entry.id, portalFullTextOnly.id);
  assert.equal(hits[0]?.matchedIn, 'text');
});

test('Portalsuche: der Ausschnitt eines Volltexttreffers enthält die Fundstelle', () => {
  const terms = toSearchTerms('Wegmarkenbegriff');
  const snippet = buildSnippet(portalFullTextOnly.text, terms);
  assert.ok(snippet, 'Ausschnitt vorhanden');
  assert.ok(snippet.text.includes('Wegmarkenbegriff'), snippet.text);
  assert.equal(snippet.marks.length, 1);
  assert.equal(snippet.text.slice(snippet.marks[0].start, snippet.marks[0].end), 'Wegmarkenbegriff');
  assert.ok(snippet.text.length <= 240, `Ausschnittlänge ${snippet.text.length}`);
});

test('Portalsuche: der Ausschnitt bleibt aus, wenn der Begriff nicht im Text steht', () => {
  assert.equal(buildSnippet(portalFullTextOnly.text, toSearchTerms('Fehlanzeige')), null);
});

test('Portalsuche: ohne Treffer wird nichts bewertet', () => {
  assert.equal(scoreEntry(portalDetail, 'portal', toSearchTerms('Unbekannt'), 'Unbekannt'), null);
  assert.equal(rankEntries(PORTAL, LAW, 'Unbekannt').length, 0);
});

test('Portalsuche: Sortierung nach Aktualität stellt das jüngste Datum voran', () => {
  const older: RankableEntry = { ...portalDetail, id: 'alt', date: '2024-01-01' };
  const newer: RankableEntry = { ...portalDetail, id: 'neu', date: '2026-01-01' };
  const hits = rankEntries([older, newer], [], 'Teilplan', { sort: 'latest' });
  assert.equal(hits[0]?.entry.id, 'neu');
});

test('Ein Anliegen führt einmal zur Antwort, allgemeine Begriffe zur Übersichtsseite', () => {
  const transit = { ...portalLanding, title: 'Mobilität', aliases: ['Bus', 'Anschluss verpasst'], targets: [{
    anchor: 'rechte', question: 'Was passiert, wenn ich den letzten Bus verpasse?',
    keywords: ['Anschluss', 'Ersatzbeförderung'], excerpt: 'Wartezeit und Ersatzfahrt',
  }] };
  const job = { ...portalDetail, title: 'Verkehrsplaner:in in Potsdam', aliases: ['Stelle', 'Anschlussplanung'],
    text: 'Den letzten Bus verpasst? Aufgabe ist die Anschlussplanung.' };
  for (const q of ['letzter Bus', 'Letzten Bus verpasst', 'Was mache ich, wenn ich den letzten Anschluss verpasse?',
    'Verpasster Anschluss', 'Ersatzbefoerderung']) {
    const hits = rankEntries([job, transit], [], q);
    assert.equal(hits[0].entry.url, transit.url + '#rechte', q);
    assert.equal(hits[0].entry.description, 'Wartezeit und Ersatzfahrt');
    assert.equal(hits.filter((hit) => hit.entry.id === transit.id).length, 1);
  }
  assert.equal(rankEntries([job, transit], [], 'Bus')[0].entry.url, transit.url);
  for (const q of ['Stellen Anschlussplanung', 'Verkehrsplaner Potsdam']) {
    assert.equal(rankEntries([transit, job], [], q)[0].entry, job);
  }
});

test('Schreibweisen und Füllwörter bewahren die Sachfrage und die Hervorhebung', () => {
  const aid = { ...portalDetail, title: 'Hilfe für Selbständige bei Krankheit' };
  const noise = { ...portalLanding, title: 'Selbständige Krankenhäuser', text: 'Wo bin ich und wer ist hier?' };
  for (const q of ['Ich bin selbständig und krank', 'selbstständig krank', 'Krankheit bei Selbstaendigen']) {
    assert.deepEqual(rankEntries([aid, noise], [lawGeneric], q).map((hit) => hit.entry), [aid]);
  }
  const ranges = findTermRanges(aid.title, toSearchTerms('selbststaendig krank'));
  assert.deepEqual(ranges.map((r) => aid.title.slice(r.start, r.end)), ['Selbständige', 'Krankheit']);
  for (const q of ['ich bin und', 'xyzunbekannt']) assert.deepEqual(rankEntries([aid, noise], LAW, q), []);
});

test('Kürzel und Amtsrollen sind keine beliebigen Wortteile', () => {
  const accidental = { ...portalDetail, title: 'Hochschule, Post und Videos', text: 'Staatssekretariat' };
  for (const term of ['HO', 'POS', 'EOS', 'Staatssekretär']) {
    const exact = { ...portalLanding, aliases: [term] };
    assert.deepEqual(rankEntries([accidental, exact], [], term).map((hit) => hit.entry), [exact]);
  }
  assert.deepEqual(findTermRanges(accidental.title, toSearchTerms('HO POS EOS')), []);
});

function candidate(title: string, slug: string, text = ''): RankableEntry {
  const url = `/${slug}/`;
  return { id: url, url, title, description: '', typeLabel: 'Seite', text };
}

const competing = [
  candidate('Erster Staatsrat', 'archiv', 'Der Staatsrat und sein Staatssekretariat im Archiv'),
  candidate('Haushalt und Finanzen', 'etat', 'Unterschied zwischen Staatsrat und Staatssekretariat. Anteile, die zum Bezirk gehören.'),
  candidate('Archivierte Stelle', 'stelle', 'Ich gehöre zum Bezirk. Den letzten Bus verpasst?'),
  candidate('Beteiligungsnavigator', 'anteile', 'Ich gehöre zu einem Bezirk.'),
  candidate('Bildungsreform', 'reform', 'Wie kommt mein Kind zum Abitur?'),
];

const answers: RankableEntry[] = [
  { ...candidate('Arbeit', 'arbeit'), targets: [
    { anchor: 'hilfe', question: 'Welche Hilfe gibt es für Selbständige bei Krankheit?', excerpt: 'Betriebshilfe für Selbständige bei Krankheit' },
  ] },
  { ...candidate('Schulsystem', 'schule'), aliases: ['POS', 'Abitur'], targets: [
    { anchor: 'wege', question: 'Welche Wege hat mein Kind von der POS zum Abitur?', keywords: ['Abitur'], excerpt: 'Wechsel zur EOS' },
  ] },
  { ...candidate('Verkehr', 'verkehr', 'Ich habe den letzten Bus verpasst.'), targets: [
    { anchor: 'anschluss', question: 'Was passiert, wenn ich den letzten Bus verpasse?', excerpt: 'Bei Verspätung des Zubringers' },
  ] },
  { ...candidate('Gebiete', 'gebiet'), aliases: ['Bezirk'], targets: [
    { anchor: 'suche', question: 'Gemeinde suchen', keywords: ['Bezirk'], excerpt: 'Zuordnung der Gemeinde' },
  ] },
  { ...candidate('Regierung', 'rat'), aliases: ['Staatsrat'], targets: [
    { anchor: 'wer', question: 'Was unterscheidet Staatsrat und Staatssekretariat?', excerpt: 'Regierung, Amt und Fachbehörde' },
  ] },
];

for (const [q, url, excerpt] of [
  ['Ich bin selbständig und werde krank', '/arbeit/#hilfe', 'Betriebshilfe'],
  ['Wie komme ich von der POS zum Abitur?', '/schule/#wege', 'Wechsel'],
  ['Ich habe den Bus verpasst', '/verkehr/#anschluss', 'Verspätung'],
  ['Zu welchem Bezirk gehöre ich?', '/gebiet/#suche', 'Zuordnung'],
  ['Was ist der Unterschied zwischen Staatsrat und Staatssekretariat?', '/rat/#wer', 'Fachbehörde'],
  ['Staatsrat und Staatssekretariat', '/rat/#wer', 'Fachbehörde'],
  ['Ich habe den letzten Bus verpasst', '/verkehr/#anschluss', 'Verspätung'],
  ['Wie kommt mein Kind zum Abitur?', '/schule/#wege', 'Wechsel'],
  ['Welche Hilfen bekomme ich als Selbstaendiger, wenn ich krank werde?', '/arbeit/#hilfe', 'Betriebshilfe'],
  ['Wenn ich als Selbstständige krank bin, wer hilft mir?', '/arbeit/#hilfe', 'Betriebshilfe'],
  ['Welche Wege führen nach der POS zum Abitur?', '/schule/#wege', 'Wechsel'],
  ['Was passiert, wenn wir unseren letzten Bus verpassen?', '/verkehr/#anschluss', 'Verspätung'],
  ['In welchem Bezirk liegt meine Gemeinde?', '/gebiet/#suche', 'Zuordnung'],
  ['Worin unterscheiden sich ein Staatssekretariat und der Staatsrat?', '/rat/#wer', 'Fachbehörde'],
]) {
  test(`Portalsuche: ${q}`, () => {
    const pool = [...competing, ...answers];
    const hits = rankEntries(pool, [], q);
    assert.equal(hits[0]?.entry.url, url);
    assert.ok(hits[0].entry.description.includes(excerpt));
    assert.equal(hits.filter((hit) => hit.entry.id === hits[0].entry.id).length, 1);
    const withLaw = rankEntries(pool, [{ ...lawGeneric, aliases: [q] }], q);
    assert.deepEqual(withLaw.filter((hit) => hit.area === 'portal'), hits);
  });
}

test('Eine präzise Bezeichnung bleibt vor der toleranten Auswertung, auch im Archiv', () => {
  const title = candidate('Wie komme ich zum Abitur?', 'ratgeber');
  const pool = [...answers, ...competing, title];
  assert.equal(rankEntries(pool, [], title.title)[0].entry.url, title.url);
  assert.equal(rankEntries(pool, [], 'Erster Staatsrat')[0].entry.url, '/archiv/');
  assert.equal(rankEntries(pool, [], 'Staatsrat')[0].entry.url, '/rat/');
  for (const q of ['Abitur Unbekanntwort', 'Wie komme ich zum Bus?', 'Ich habe und werde', 'Bezirk 2045']) {
    assert.deepEqual(rankEntries(answers, [], q), [], q);
  }
});

test('Die passendste Abschnittsfrage gewinnt unabhängig von der Reihenfolge der Ziele', () => {
  const school = answers[1];
  const generic = { anchor: 'start', question: 'Schularten', keywords: ['POS', 'Abitur'], excerpt: 'Übersicht' };
  for (const targets of [[generic, ...school.targets!], [...school.targets!, generic]]) {
    const hits = rankEntries([{ ...school, targets }], [], 'Wie komme ich von der POS zum Abitur?');
    assert.deepEqual(hits.map((hit) => hit.entry.url), ['/schule/#wege']);
  }
});

test('Fundstellen unterscheiden Jahr und Nummer, Markierungen folgen der Originalschreibweise', () => {
  const issues = ['2026 Nr. 14', '2025 Nr. 41', '2026 Nr. 41'].map((issue) =>
    ({ ...candidate('Mitteilungsblatt', issue), description: 'MBl. ' + issue }));
  assert.deepEqual(rankEntries([], issues, 'MBl. 2026 Nr. 41').map((hit) => hit.entry), [issues[2]]);
  const references = [
    candidate('Fristen', 'alt', 'MBl. 2025 Nr. 41 und MBl. 2026 Nr. 14'),
    candidate('Antrag', 'neu', 'Siehe MBl. 2026 Nr. 41'),
  ];
  assert.deepEqual(rankEntries(references, issues, 'MBl. 2026 Nr. 41').map(hit => hit.entry.url).sort(),
    ['/neu/', issues[2].url].sort());
  const text = 'Selbständige bei Krankheit';
  for (const q of ['selbstaendig – krank!', 'Selbst-ständig, krank?', 'selbststaendig krank']) {
    const marks = findTermRanges(text, toSearchTerms(q));
    assert.deepEqual(marks.map(({ start, end }) => text.slice(start, end)), ['Selbständige', 'Krankheit']);
  }
  assert.deepEqual(findTermRanges('Staatssekretariat', toSearchTerms('Staatssekretär')), []);
});

test('Mehrere Fragen einer Seite behalten ihr eigenes Ziel, ihren Titel und ihren Auszug', () => {
  const targets = [
    { anchor: 'antrag', question: 'Wo stelle ich den Antrag?', keywords: ['Antrag'], excerpt: 'Im Ortsbüro' },
    { anchor: 'kosten', question: 'Was kostet die Abholung?', keywords: ['Gebühr'], excerpt: 'Die Abholung ist kostenfrei.' },
    { anchor: 'termin', question: 'Wann kann ich abholen?', keywords: ['Abholtag'], excerpt: 'Jeden Mittwoch' },
  ];
  for (const [q, target] of [['Antrag', targets[0]], ['Gebühr', targets[1]], ['Abholtag', targets[2]]] as const) {
    const hits = rankEntries([{ ...portalLanding, targets }], [], q);
    assert.deepEqual(hits.map(({ entry, question }) => [entry.url, question, entry.description]),
      [[portalLanding.url + '#' + target.anchor, target.question, target.excerpt]]);
  }
});

test('PM-Kennung und Kurzform stammen ausschließlich aus der nummerierten Originaldatei', () => {
  const aliases = pressIdentifiers('/assets/presse/PM-15112030-42.pdf');
  assert.deepEqual(aliases, ['PM-15112030-42', 'PM 42']);
  for (const path of [undefined, '/assets/presse/Erklaerung.pdf', '/assets/presse/PM-2030-42.pdf', '/assets/presse/anderes-PM-15112030-42.pdf']) {
    assert.deepEqual(pressIdentifiers(path), []);
  }
  const press = { ...portalDetail, aliases };
  const other = { ...portalLanding, text: 'PM 42 und PM-15112030-42' };
  for (const query of aliases) {
    assert.deepEqual(rankEntries([other, press], [], query).map((hit) => hit.entry.id), [press.id]);
  }
  assert.equal(rankEntries([press], [], 'PM 4').length, 0);
});

test('Kurzer Ländername im amtlichen Kurztitel und fremde Zitate in einer Anlage', () => {
  const issue = { ...portalDetail, typeLabel: 'Verkündung', title: 'Bekanntmachung',
    description: 'BlattA. 2031 Nr. 12', aliases: ['Vereinbarung zur Lima-Hilfe'], text: 'Hilfe für Limas Kliniken nach BlattB. 2031 Nr. 12 und BlattA. 2031 Nr. 13' };
  for (const query of ['Lima', 'Lima Hilfe', 'Vereinbarung Lima', 'BlattA. 2031 Nr. 12']) {
    assert.equal(rankEntries([], [issue], query).length, 1);
  }
  for (const query of ['BlattB. 2031 Nr. 12', 'BlattA. 2031 Nr. 13']) assert.equal(rankEntries([], [issue], query).length, 0);
});

test('Der zentrale Einstieg gewinnt vor dem Schlagwort der Stelle, aber nicht vor dem genauen Titel', () => {
  const office = { ...portalLanding, aliases: ['Fahrkarte'] };
  const entry = { ...portalDetail, intents: ['Fahrkarte'] };
  const article = { ...portalDetail, id: '/meldungen/', title: 'Fahrkarte' };
  const hits = rankEntries([office, entry, article], [], 'Fahrkarte');
  assert.deepEqual(hits.map(hit => hit.entry.id), [article.id, entry.id, office.id]);
  assert.equal(rankEntries([entry], [], 'Fahrkarte 2031').length, 0);
});

test('Eine Antragsfrage führt zur Auskunft und die Stellenbezeichnung weiter zum Archiv', () => {
  const job = candidate('Sachbearbeitung Gästekarte', 'archiv', 'Karte beantragen, Antrag stellen');
  const info = { ...candidate('Gästekarte vor Ort', 'karte'), description: 'Prüfung von Amts wegen.',
    intents: ['Gästekarte beantragen', 'Gästekarte Antrag stellen'], intentContext: '2034' };
  for (const q of ['Wie beantrage ich die Gästekarte?', 'Gästekarte beantragen', 'Muss ich für die Gästekarte einen Antrag stellen?',
    'Gästekarte im Jahr 2034 beantragen']) {
    const [first] = rankEntries([job, info], [lawGeneric], q);
    assert.equal(first.entry, info, q);
    assert.equal(first.entry.description, info.description);
  }
  assert.equal(rankEntries([info, job], [], job.title)[0].entry, job);
  assert.deepEqual(rankEntries([info], [], 'Gästekarte beantragen 2035'), []);
});

test('Eine exakte Titelnummer verweist nur auf die Kapitel mit diesem Titel', () => {
  const entry = { ...portalDetail, titleNumbers: ['12345'] };
  for (const q of ['123 45', 'Titel 12345']) {
    assert.equal(rankEntries([entry], [], q)[0].entry.url, entry.url + '#titel-12345');
  }
  assert.equal(rankEntries([entry], [], '123 46').length, 0);
});

test('Aktionsnamen vertragen Wortstellung und Fragezusätze, aber keine unbekannten Zahlen oder Orte', () => {
  const overview = { ...portalLanding, intents: ['Baupläne herunterladen', 'Bauplan für 16-Jährige', '16. Geburtstag'] };
  const filter = { ...portalDetail, intents: ['Baugebiet'], intentContext: 'November 2034 Musterstadt Grundstück' };
  const article = candidate('Bauplan für 16-Jährige im Vorjahr', 'nachricht', 'Baugebiet gilt ab November in Musterstadt.');
  for (const query of ['Wie kann ich Baupläne herunterladen?', 'Herunterladen der Baupläne',
    'Bauplan für 16 Jährige', 'Muss ich zum 16. Geburtstag etwas beantragen?']) {
    assert.equal(rankEntries([article, overview], [], query)[0].entry.id, overview.id, query);
  }
  assert.equal(rankEntries([article, overview], [], article.title)[0].entry.id, article.id);
  for (const month of ['November', 'November 2034']) {
    const hits = rankEntries([article, filter], [], `Welches Baugebiet gilt ab ${month} für mein Grundstück in Musterstadt?`);
    assert.equal(hits[0].entry.url, filter.url);
  }
  for (const query of ['Baugebiet in Fremdstadt', 'Baugebiet November 2034 Fremdstadt', 'Baugebiet November 2035 Musterstadt',
    'Bauplan für 19-Jährige', 'Muss ich etwas beantragen?']) {
    assert.deepEqual(rankEntries([overview, filter], [], query), [], query);
  }
});

test('Eine Downloadaktion akzeptiert beide Planjahre nur am zugehörigen Ziel', () => {
  const current = { ...candidate('Unterlagen', 'neu'), intents: ['Pläne'], intentContext: 'herunterladen 2034 2035' };
  const previous = { ...candidate('Archiv', 'alt'), intents: ['Pläne 2032', 'Pläne 2033'], intentContext: 'herunterladen 2032 2033' };
  const downloads = (q: string) => rankEntries([previous, current], [], q).map(hit => hit.entry.url);
  for (const year of ['', '2034', '2035', '2034/2035']) {
    assert.deepEqual(downloads(`Pläne ${year} herunterladen`), [current.url]);
  }
  assert.deepEqual(downloads('Pläne herunterladen 2032/2033'), [previous.url]);
  for (const year of ['2033/2034', '2036', '20340']) assert.deepEqual(downloads(`Pläne ${year} herunterladen`), []);
});

test('Weitere Wortformen eines Angebots erweitern keine Dokumenttitel im Recht', () => {
  const guide = { ...portalDetail, targets: [{ anchor: 'foerderung', question: 'Winter-Stipendium',
    subject: 'Winter-Stipendium', year: 2034, excerpt: 'Bewerbung' }] };
  const law = candidate('Winter-Stipendien', 'richtlinie');
  for (const q of ['Winter Stipendien 2034', 'Winter-Stipendium']) {
    assert.deepEqual(rankEntries([guide], [law], q).map(hit => hit.entry.url), [guide.url + '#foerderung']);
  }
  assert.equal(rankEntries([], [law], law.title)[0].entry, law);
});

test('Nur der volle Programmname führt von einer allgemeinen Auskunft zum einzelnen Angebot', () => {
  const overview = { anchor: 'fristen', question: 'Wann kann ich die Reisehilfe für die Sommerakademie beantragen?',
    keywords: ['Fristen Reisehilfe'], excerpt: 'Beide Programme' };
  const grant = { anchor: 'zuschuss', question: 'Sommerakademie', subject: 'Sommerakademie', year: 2034,
    keywords: ['Reisehilfe', 'Fristen', 'beantragen'], excerpt: 'Aufruf steht aus' };
  for (const targets of [[overview, grant], [grant, overview]]) {
    const guide = { ...portalDetail, title: 'Reisehilfe und Fristen', text: 'Beschluss 2033 zur Sommerakademie schon beantragen', targets };
    for (const query of ['Sommerakademie Reisehilfe', 'Kann ich die Reisehilfe für die Sommerakademie schon beantragen?',
      'Reisehilfe-Sommerakademie 2034', 'Sommerakademie Reisehilfe 2034']) {
      const hits = rankEntries([guide], [], query);
      assert.deepEqual(hits.map(hit => [hit.entry.url, hit.entry.description]), [[guide.url + '#zuschuss', grant.excerpt]]);
    }
    assert.deepEqual(rankEntries([guide], [], 'Reisehilfe Sommerakademie 2033'), []);
    assert.deepEqual(rankEntries([guide], [], 'Kann ich die Sommerakademie 2033 schon beantragen?'), []);
    assert.deepEqual(rankEntries([guide], [], '2034'), []);
    assert.equal(rankEntries([guide], [], 'Fristen Reisehilfe')[0].entry.url, guide.url + '#fristen');
    assert.equal(rankEntries([guide], [], guide.title)[0].entry.url, guide.url);
  }
});
