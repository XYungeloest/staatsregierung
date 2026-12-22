import { HaushaltError, sha256 } from './common.mjs';

/**
 * Rekonstruiert die Positivliste der öffentlichen Leseansicht. Die feste Feldfolge
 * erhält auch bei numerischen JSON-Schlüsseln die Reihenfolge der Quelle. So kann
 * haushalt:check dieselbe Prüfung offline anhand der Quellprüfsumme wiederholen.
 */
export function pruefeTitelfassung(dateien, freitexte, hash) {
  const kapitel = new Map(dateien.get('kapitel.json').kapitel.map((k) => [k.kapitel, k.bezeichnung]));
  const jahre = Object.keys(dateien.get('gesamtplan.json').jahre);
  const felder = ['kapitel', 'kapitel_bezeichnung', 'titel', 'zweckbestimmung', 'seite', 'funktion',
    'erlaeuterung', 'vermerk', 'rechtsgrundlage', ...jahre.flatMap((jahr) => [jahr, `ve_${jahr}`])];
  const bezeichnung = (text) => freitexte?.bezeichnungen?.[text] ?? text;
  const liste = [...dateien].filter(([pfad]) => /^titel\/\d{2}\.json$/u.test(pfad))
    .sort(([a], [b]) => a.localeCompare(b)).flatMap(([, datei]) => datei.titel);
  const zeilen = liste.map((t) => {
    const zeile = { kapitel: t.kapitel, titel: t.titel, seite: t.seite, kapitel_bezeichnung: bezeichnung(kapitel.get(t.kapitel)) };
    for (const jahr of jahre) {
      const werte = t.jahre[jahr];
      const text = (feld) => {
        const roh = werte[feld] ?? t[feld];
        if (!roh) return '';
        const eintrag = freitexte?.[feld]?.[roh];
        if (!eintrag) throw new HaushaltError(`Titel.json: ${t.kapitel}/${t.titel} ${feld} nicht klassifiziert`);
        // Bei einer redaktionellen Kürzung oder einer geänderten Fundstelle im
        // Einzelplan bleibt für den Abgleich der genaue Wortlaut von Titel.json erhalten.
        // Bei einer Aufteilung nur für die Anzeige kann die erste Referenz das
        // gesamte ursprüngliche Feld belegen. Einzelbelege bleiben einzeln prüfbar.
        if (eintrag.titelreferenz && !eintrag.weitere?.some((e) => e.titelreferenz)) return eintrag.titelreferenz;
        return [eintrag, ...(eintrag.weitere ?? [])].filter((e) => e.anzeige)
          .map((e) => e.titelreferenz ?? e.anzeige).join('; ');
      };
      const spalten = {
        zweckbestimmung: bezeichnung(werte.zweckbestimmung ?? t.zweckbestimmung),
        funktion: werte.funktion ?? t.funktion,
        erlaeuterung: text('erlaeuterung'), vermerk: text('vermerk'), rechtsgrundlage: text('rechtsgrundlage'),
      };
      for (const [feld, wert] of Object.entries(spalten)) {
        if (feld in zeile && zeile[feld] !== wert) throw new HaushaltError(`Titel.json: ${t.kapitel}/${t.titel} ${feld} wechselt im Jahr ${jahr}`);
        zeile[feld] = wert;
      }
      zeile[jahr] = werte.betrag;
      zeile[`ve_${jahr}`] = werte.ve ?? 0;
    }
    return zeile;
  });
  if (sha256(`${JSON.stringify(zeilen, felder, 1)}\n`) !== hash) {
    throw new HaushaltError('Titel.json: Titelmenge, Bezeichnungen, Freitexte, Beträge oder VE weichen von der öffentlichen Lesefassung ab.');
  }
}
