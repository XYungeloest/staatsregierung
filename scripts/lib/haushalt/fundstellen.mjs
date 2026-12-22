import { HaushaltError } from './common.mjs';
import { parseCsv } from './csv.mjs';
import { publicBezeichnung, publicTiteltexte, rechtsgrundlageBezuege } from '../../../apps/portal/src/lib/haushalt/oeffentlich.ts';

// Bei gleicher Titelnummer in verschiedenen Kapiteln darf kein Erläuterungsblock wandern.
export function titelabsaetze(absaetze) {
  const titel = new Map();
  let kapitel;
  for (const { tag, text } of absaetze) {
    if (tag !== 'p') {
      const match = text.match(/^Kapitel (\d{2}) ?(\d{2})\b/u);
      if (match) kapitel = match[1] + match[2];
      continue;
    }
    const feld = text.match(/^(\d{3}) ?(\d{2}) (Haushaltsvermerk|Rechtsgrundlage|Erläuterung)\.\s*(.*)$/u);
    if (!feld) continue;
    const key = kapitel + '/' + feld[1] + feld[2];
    const block = titel.get(key) ?? {};
    if (!kapitel || feld[3] in block) throw new HaushaltError('Unklare Zuordnung ' + key + ' ' + feld[3]);
    block[feld[3]] = feld[4];
    titel.set(key, block);
  }
  return titel;
}

// Reihenfolge und Gruppierung erhalten, damit etwa § 2 Abs. 3 und § 3 Abs. 2
// nicht dieselbe Signatur bilden. Auch die zweite Nummer einer Aufzählung zählt.
function normalisiere(text) {
  return text.normalize('NFKC').replace(/\s+/gu, ' ')
    .replace(/Abs(?:atz|ätze|ätzen|\.)\s*/gu, 'Abs. ')
    .replace(/Artikel(?:s)?\s+/gu, 'Art. ').replace(/Nummer(?:n)?\s+/gu, 'Nr. ');
}

export function fundstellen(text) {
  const normal = normalisiere(text);
  const stellen = [...normal.matchAll(/(?:§+|\b(?:Abs\.|Art\.|Satz|Sätze|Nr\.|Anlage|Abschnitt))\s*(?:\d+[a-z]?|[IVX]+)\b(?:\s*(?:,|und|oder|bis|[–-])\s*\d+[a-z]?\b)*/gu)];
  // Auch das genannte Gesetz zählt. Das Kürzel kann vor oder nach dem Paragraphen stehen.
  const kuerzel = normal.match(/\b[A-ZÄÖÜ][a-zäöüß]*[A-ZÄÖÜ][a-zA-ZäöüÄÖÜß]*\b/gu) ?? [];
  const gesetze = kuerzel.filter((wort) => /(?:G|O|GB|Verf)$/u.test(wort));
  return [...gesetze, ...stellen.map(([wert]) => wert.replace(/§+/gu, '§').replace(/\bund\b/gu, ',').replace(/\bbis\b|–/gu, '-').replace(/\s/gu, ''))].join(' ');
}

export function pruefeFundstellen(key, original, anzeige, entscheidungen = {}, offen = new Set()) {
  for (const feld of ['Zweckbestimmung', 'Erläuterung', 'Haushaltsvermerk', 'Rechtsgrundlage']) {
    const quelle = original[feld] ?? '';
    const ziel = anzeige[feld] ?? '';
    const fundort = key + ' ' + feld;
    const entscheidung = entscheidungen[fundort];
    const von = fundstellen(quelle);
    const nach = fundstellen(ziel);
    // Im Grundlagenfeld zusätzlich Gesetze ohne Paragraphennummer prüfen.
    const identisch = feld === 'Rechtsgrundlage'
      ? normalisiere(quelle).replace(/Entwurf des Haushaltsgesetzes/gu, 'Haushaltsgesetz') === normalisiere(ziel)
      : von === nach;
    if (identisch && !entscheidung) continue;
    if (!identisch && entscheidung?.quelle === quelle && entscheidung.anzeige === ziel
        && entscheidung.beleg?.trim() && entscheidung.grund?.trim()) {
      offen.delete(fundort);
      continue;
    }
    throw new HaushaltError(fundort + ': Fundstellen der Beilage (' + von + ') und der Anzeige (' + nach + ') abgleichen');
  }
}

export function titelansicht(t, jahr, texte) {
  const werte = t.jahre[jahr];
  const felder = publicTiteltexte(t, jahr, texte);
  return {
    Zweckbestimmung: publicBezeichnung(werte.zweckbestimmung ?? t.zweckbestimmung, texte),
    Erläuterung: felder.erlaeuterung ?? '',
    Haushaltsvermerk: felder.vermerk ?? '',
    Rechtsgrundlage: rechtsgrundlageBezuege(felder.rechtsgrundlage).map((b) => b.text).join('; '),
  };
}

export function pruefeTitelexport(csv, erwartet) {
  const offen = new Map(erwartet);
  for (const zeile of parseCsv(csv, 'titel.csv', ';').records) {
    const key = [zeile.Kapitel, zeile.Titel, zeile.Jahr].join('/');
    const soll = offen.get(key);
    if (!soll) throw new HaushaltError('titel.csv: unbekannte oder doppelte Zeile ' + key);
    for (const [feld, wert] of Object.entries(soll)) {
      if (zeile[feld] !== String(wert)) throw new HaushaltError('titel.csv: ' + key + ' ' + feld + ' weicht ab');
    }
    offen.delete(key);
  }
  if (offen.size) throw new HaushaltError('titel.csv: fehlender Titel ' + offen.keys().next().value);
}
