import { existsSync, readFileSync, readdirSync, lstatSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { HaushaltError, sha256 } from './common.mjs';
import { pdfPageCount } from '../publication-pdf.mjs';
import { scanArtifact } from './artefakte.mjs';
import { leseBeilage } from './beilage.mjs';

import { pruefeFundstellen, pruefeTitelexport, titelabsaetze, titelansicht } from './fundstellen.mjs';
import { getDatendatei } from '../../../apps/portal/src/components/haushalt/ruecklagen/downloads.ts';

const lesen = (pfad) => JSON.parse(readFileSync(pfad, 'utf8'));
const zahl = (wert) => Number(wert.replaceAll('.', '').replaceAll('−', '-').replace(/^–$/u, '0'));
const schluessel = (kapitel, titel) => kapitel + '/' + titel.replace(/\s/gu, '');

export function pruefeVerkuendung(contentRoot, snapshot, periode, zusatzmarken) {
  const basis = join(contentRoot, 'haushalt', periode);
  const register = lesen(join(contentRoot, 'haushalt', 'perioden.json')).perioden.find((p) => p.id === periode);
  if (register?.datenquelle !== 'snapshot' || !register.freigabe?.eingebrachtAm
    || !['verkuendet', 'historisch'].includes(register.status)) return;
  const plan = lesen(join(basis, 'verkuendung.json'));
  const pruefe = (ok, grund) => {
    if (!ok) throw new HaushaltError('Verkündeter Haushalt ' + periode + ': ' + grund);
  };
  pruefe(plan.periode === periode && plan.normSlug === register.rechtsgrundlage.normSlug
    && /^[a-z0-9-]+$/u.test(plan.publication), 'Zuordnung der Beilage');
  const ausgabe = lesen(join(contentRoot, 'verkuendungen', plan.publication + '.json'));
  pruefe(ausgabe.entries.some((e) => e.normSlug === plan.normSlug), 'Ausgabe enthält das Haushaltsgesetz nicht');
  const plaene = lesen(join(snapshot, 'einzelplaene.json')).einzelplaene;
  const jahre = periode.split('-');
  const soll = ['gesamtplan', ...plaene.map((p) => 'ep-' + p.ep), ...Array.from({ length: 9 }, (_, i) => 'anlage-' + (i + 1)), 'finanzbeziehungen'];
  const dateien = new Set(readdirSync(join(basis, 'verkuendung')));
  const hashes = new Set();
  const texte = lesen(join(basis, 'freitexte.json'));
  const pfad = join(basis, 'fundstellen.json');
  const entscheidungen = existsSync(pfad) ? lesen(pfad) : {};
  const ungeprueft = new Set(Object.keys(entscheidungen));
  const exportZeilen = new Map();
  const ve = new Map();
  pruefe(plan.dokumente.length === soll.length, 'Dokumentzahl');
  for (const [index, d] of plan.dokumente.entries()) {
    const id = soll[index];
    const art = id.startsWith('ep-') ? 'einzelplan' : id.startsWith('anlage-') ? 'anlage'
      : id === 'gesamtplan' ? id : 'beilage';
    pruefe(d.id === id && d.position === index + 1 && d.art === art && d.nummer === id.split('-')[1]
      && (art === 'beilage' ? d.bezug === 'Nachrichtliche Beilage' : d.bezug.startsWith('§ 1 ')), 'Reihenfolge oder Rechtscharakter ' + id);
    function original(typ, mime) {
      const quelle = d[typ];
      const name = id + '.' + typ;
      const pfad = join(basis, 'verkuendung', name);
      pruefe(quelle.localSource === 'content/haushalt/' + periode + '/verkuendung/' + name && quelle.mediaType === mime
        && dateien.delete(name) && lstatSync(pfad).isFile(), name + ' fehlt oder hat einen falschen Pfad');
      const bytes = readFileSync(pfad);
      pruefe(sha256(bytes) === quelle.sha256 && !hashes.has(quelle.sha256), name + ' Prüfsumme falsch oder doppelt');
      hashes.add(quelle.sha256);
      return bytes;
    }
    const pdf = original('pdf', 'application/pdf');
    const { zeilen, titel, absaetze, sichttext } = leseBeilage(original('html', 'text/html').toString('utf8'));
    pruefe(titel === d.titel && zeilen.length > 0 && d.pdf.pages > 0
      && pdfPageCount(pdf) === d.pdf.pages, id + ' Titel, Inhalt oder Seitenzahl');
    for (const scan of [scanArtifact(id + '.pdf', pdf), scanArtifact(id + '.txt', Buffer.from(sichttext), zusatzmarken)]) {
      pruefe(scan.ok, id + ': ' + [...scan.findings, ...scan.inhaltsbefunde].join(', '));
    }
    if (art === 'einzelplan') {
      const felder = titelabsaetze(absaetze);
      const ep = plaene[index - 1];
      const titelListe = lesen(join(snapshot, 'titel', ep.ep + '.json')).titel;
      const offen = new Map(titelListe.map((t) => [schluessel(t.kapitel, t.titel), t]));
      for (const [i, jahr] of jahre.entries()) {
        for (const [name, wert] of [['Einnahmen', ep.jahre[jahr].einnahmen], ['Ausgaben', ep.jahre[jahr].ausgaben],
          ['Verpflichtungsermächtigungen', titelListe.reduce((n, t) => n + (t.jahre[jahr].ve ?? 0), 0)]]) {
          pruefe(zahl(zeilen.find((z) => z[0] === name)[i + 1]) === wert, [id, name, jahr].join(' '));
        }
      }
      let kapitel;
      for (const [nr, funktion, zweck, ...ansaetze] of zeilen) {
        const abschnitt = nr.match(/^Kapitel\s+(\d{2})\s*(\d{2})\b/u);
        if (abschnitt) kapitel = abschnitt[1] + abschnitt[2];
        if (!/^\d{3}\s*\d{2}$/u.test(nr)) continue;
        const key = schluessel(kapitel, nr);
        const t = offen.get(key);
        pruefe(t && t.funktion === funktion && ansaetze.length === jahre.length, 'Titel oder Funktion ' + key);
        for (const [i, jahr] of jahre.entries()) {
          pruefe(zahl(ansaetze[i]) === t.jahre[jahr].betrag, 'Ansatz ' + key + ' ' + jahr);
          const ansicht = titelansicht(t, jahr, texte);
          pruefeFundstellen(key, { ...felder.get(key), Zweckbestimmung: zweck }, ansicht, entscheidungen, ungeprueft);
          exportZeilen.set(key + '/' + jahr, {
            ...ansicht, Funktion: funktion, 'Betrag (Euro)': zahl(ansaetze[i]),
            'Verpflichtungsermächtigung (Euro)': t.jahre[jahr].ve ?? 0,
          });
          if (t.jahre[jahr].ve) ve.set(key + '/' + jahr, t.jahre[jahr].ve);
        }
        felder.delete(key);
        offen.delete(key);
      }
      pruefe(!felder.size, 'Text ohne Titel ' + felder.keys().next().value);
      pruefe(!offen.size, 'Fehlender Titel ' + offen.keys().next().value);
    }
    if (id === 'anlage-5') {
      let jahr;
      for (const [kapitel, nr, , betrag, ...rest] of zeilen) {
        if (kapitel.startsWith('Haushaltsjahr ')) jahr = kapitel.slice(-4);
        if (!/^\d{4}$/u.test(kapitel) || rest.length) continue;
        const key = schluessel(kapitel, nr) + '/' + jahr;
        // Ein Haushaltstitel kann mehrere Vorhaben mit eigenen Bindungen enthalten.
        const restbetrag = ve.get(key) - zahl(betrag);
        pruefe(restbetrag >= 0, 'Verpflichtungsermächtigung ' + key);
        if (restbetrag) ve.set(key, restbetrag);
        else ve.delete(key);
      }
    }
  }
  pruefe(!ungeprueft.size, 'Überholte Fundstellenentscheidung ' + [...ungeprueft].join(', '));
  // Der Webexport liest nur den kanonischen Bestand, keine temporären Importziele.
  if (resolve(snapshot) === resolve('data/haushalt', periode) && resolve(contentRoot) === resolve('content')) {
    const datei = getDatendatei(periode, 'titel.csv');
    pruefeTitelexport(Buffer.from(datei.body).toString('utf8'), exportZeilen);
  }
  pruefe(!dateien.size && !ve.size, 'Weitere Dateien oder nicht belegte Verpflichtungsermächtigungen: ' + [...dateien, ...ve.keys()].join(', '));
}
