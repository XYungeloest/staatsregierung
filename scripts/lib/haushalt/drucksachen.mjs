import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { scanArtifact } from './artefakte.mjs';
import { HaushaltError, sha256 } from './common.mjs';

// Die Einbringungsfassung ist ein eigenständiger, abschließend geprüfter Satz.
// Weder weitere Dateien im Ordner noch PDFs aus einer früheren Arbeitsfassung nachladen.
const fassungen = {
  '2027-2028': {
    gesetzentwurf: ['08/49', '08/50', '08/51', '08/52', '08/53'],
    unterrichtung: ['08/54'],
    gesamtplan: ['08/49'],
    einzelplan: Array(20).fill('08/49'),
    anlage: Array(9).fill('08/49'),
    beilage: ['08/49'],
    plananlagen: ['08/52'],
  },
};

/** Überprüft das Verzeichnis auch beim erneuten Import und ohne benachbartes Haushaltsrepo. */
export function leseDrucksachen(contentRoot, periode, { snapshot, zusatzmarken = [] } = {}) {
  const basis = join(contentRoot, 'haushalt', periode);
  const katalog = join(basis, 'drucksachen.json');
  const ordner = join(basis, 'drucksachen');
  const register = join(contentRoot, 'haushalt', 'perioden.json');
  const eintrag = existsSync(register) && JSON.parse(readFileSync(register, 'utf8')).perioden?.find((p) => p.id === periode);
  const erforderlich = eintrag?.datenquelle === 'snapshot'
    && (eintrag.status === 'parlamentarische-beratung' || Boolean(eintrag.freigabe?.eingebrachtAm) || Object.hasOwn(fassungen, periode));
  if (!erforderlich && !existsSync(katalog) && !existsSync(ordner)) return [];
  const pruefe = (ok, grund) => {
    if (!ok) throw new HaushaltError(`Drucksachen ${periode}: ${grund}`);
  };
  pruefe(existsSync(katalog) && existsSync(ordner), 'Verzeichnis oder Katalog fehlt');
  const daten = JSON.parse(readFileSync(katalog, 'utf8'));
  const soll = fassungen[periode];
  pruefe(soll && daten.periode === periode && /^\d{4}-\d{2}-\d{2}$/u.test(daten.eingebrachtAm)
    && daten.eingebrachtAm === eintrag?.freigabe?.eingebrachtAm, 'Periode oder Einbringungsdatum falsch');
  const datum = new Intl.DateTimeFormat('de-DE', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(daten.eingebrachtAm));
  const dokumente = daten.dokumente;
  pruefe(Array.isArray(dokumente), 'Dokumentliste fehlt');
  const namen = new Set(readdirSync(ordner));
  const hashes = new Set();
  for (const [art, nummern] of Object.entries(soll)) {
    const gruppe = dokumente.filter((d) => d.art === art);
    pruefe(gruppe.length === nummern.length, `unvollständige Gruppe ${art}`);
    gruppe.forEach((d, index) => {
      const nr = String(index + 1).padStart(2, '0');
      pruefe(d.drucksache === nummern[index] && d.titel?.trim() && Number.isSafeInteger(d.seiten) && d.seiten > 0, `ungültige Angaben für ${d.datei}`);
      if (art === 'einzelplan' || art === 'anlage') {
        const name = art === 'einzelplan' ? 'Einzelplan' : 'Anlage';
        pruefe(d.datei === `${name}-${nr}.pdf` && d.titel.startsWith(`${name} ${art === 'anlage' ? index + 1 : nr} – `), `Reihenfolge oder Kennung falsch: ${d.datei}`);
      }
    });
  }
  for (const d of dokumente) {
    pruefe(Object.hasOwn(soll, d.art) && /^[A-Za-z0-9][A-Za-z0-9-]*\.pdf$/u.test(d.datei) && namen.delete(d.datei), `fehlende oder doppelte Datei: ${d.datei}`);
    const pfad = join(ordner, d.datei);
    pruefe(lstatSync(pfad).isFile(), `keine reguläre Datei: ${d.datei}`);
    const pdf = readFileSync(pfad);
    pruefe(pdf.subarray(0, 5).toString() === '%PDF-' && pdf.subarray(-32).toString().trimEnd().endsWith('%%EOF'), `ungültiges PDF: ${d.datei}`);
    pruefe(sha256(pdf) === d.sha256 && !hashes.has(d.sha256), `Prüfsumme falsch oder doppelt: ${d.datei}`);
    hashes.add(d.sha256);
    if (snapshot) {
      // Eingebettete Schriften und Glyphenindizes sind keine lesbaren Zeichenketten.
      // Die Struktur inklusive Metadaten bleibt zusätzlich zur Textprüfung abgesichert.
      const scan = scanArtifact(d.datei, pdf);
      pruefe(scan.ok, `${d.datei}: ${[...scan.findings, ...scan.inhaltsbefunde].join(', ')}`);
      const text = execFileSync('pdftotext', ['-layout', '-enc', 'UTF-8', '-', '-'], { input: pdf, encoding: 'utf8', maxBuffer: 8 * 1024 ** 2 });
      const seiten = text.trimEnd().split('\f');
      pruefe(seiten.length === d.seiten && seiten.every((s) => s.trim()), `${d.datei}: Seitenzahl oder Text fehlt`);
      if (['gesetzentwurf', 'unterrichtung'].includes(d.art)) {
        pruefe(seiten[0].includes(datum), `${d.datei}: abweichendes Einbringungsdatum`);
        pruefe(seiten[0].includes(`Drucksache ${d.drucksache}`), `${d.datei}: abweichende Drucksachennummer`);
      }
      if (d.art === 'einzelplan') {
        const ep = d.datei.slice(-6, -4);
        pruefeEinzelplan(text, snapshot.get(`titel/${ep}.json`).titel, periode.split('-'));
      }
      const sichttext = scanArtifact('drucksache.txt', Buffer.from(text), zusatzmarken);
      pruefe(sichttext.ok, `${d.datei}: ${[...sichttext.findings, ...sichttext.inhaltsbefunde].join(', ')}`);
    }
  }
  pruefe(namen.size === 0, 'nicht freigegebene Datei im Verzeichnis');
  return dokumente;
}

/** Der Nachweis im Importmanifest gilt nur für die geprüften Originale und Sperrmarken. */
export function drucksachenNachweis(dokumente, zusatzmarken) {
  return sha256(Buffer.from(JSON.stringify({ dokumente, zusatzmarken }, (_, wert) => wert instanceof RegExp ? wert.toString() : wert)));
}

/** Zeilen der eingebrachten Einzelpläne. Umgebrochene Zweckbestimmungen stehen teils
 * ober- und unterhalb von Titelnummer, Funktion und Beträgen. Keine Abweichung zulassen. */
export function pruefeEinzelplan(text, titel, jahre) {
  const offen = new Map(titel.map((t) => [`${t.kapitel}/${t.titel}`, t]));
  let kapitel;
  for (const zeile of text.split(/[\r\n\f]/u)) {
    const kopf = /^Kapitel (\d{2}) (\d{2})\b/u.exec(zeile);
    if (kopf) kapitel = kopf[1] + kopf[2];
    const wert = /^(\d{3}) (\d{2}) +(\d{3})\s+.*?(-?[\d.]+)\s+(-?[\d.]+)\s*$/u.exec(zeile);
    if (!wert) continue;
    const id = `${kapitel}/${wert[1]}${wert[2]}`;
    const t = offen.get(id);
    if (!t || !jahre.every((jahr, i) => (t.jahre[jahr].funktion ?? t.funktion) === wert[3]
      && t.jahre[jahr].betrag === Number(wert[i + 4].replaceAll('.', '')))) {
      throw new HaushaltError(`Einzelplan: abweichender oder doppelter Titel ${id}`);
    }
    offen.delete(id);
  }
  if (offen.size) throw new HaushaltError(`Einzelplan: Titel fehlt: ${offen.keys().next().value}`);
}
