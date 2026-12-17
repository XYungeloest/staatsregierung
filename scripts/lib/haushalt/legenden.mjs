/**
 * Redaktionelle Zuordnungen des Imports: öffentliche Bezeichnungen der Herkunfts- und
 * Qualitätsklassen sowie die Einstufung der Dokumente des Gesetzgebungspakets. Taucht in den
 * Quelldaten eine Klasse oder ein Dokument auf, das hier nicht eingeordnet ist, bricht der
 * Import ab, statt es ungeprüft zu übernehmen.
 */

/** Öffentliche Bezeichnungen der Herkunftskennzeichen O/D/S/P. */
export const HERKUNFT_LEGENDE = [
  { kennung: 'O', bezeichnung: 'amtliche Quelle' },
  { kennung: 'D', bezeichnung: 'rechnerisch abgeleitet' },
  { kennung: 'S', bezeichnung: 'Planungsannahme' },
  { kennung: 'P', bezeichnung: 'politische Festlegung' },
];

/** Qualitätsklassen der Titel (Bedeutungen nach dem Titelqualitätsbericht der Quelle). */
export const QUALITAET_LEGENDE = [
  { kennung: 'D_belegt', bezeichnung: 'belegt', herkunft: 'D' },
  { kennung: 'D_ableitung', bezeichnung: 'abgeleitet aus Finanzrechnung oder Rechtsgrundlage', herkunft: 'D' },
  { kennung: 'D_quellgewicht', bezeichnung: 'nach Herkunftsgewicht abgeleitet', herkunft: 'D' },
  { kennung: 'D_struktur', bezeichnung: 'nach Haushaltssystematik gegliedert', herkunft: 'D' },
  { kennung: 'S_statusmodell', bezeichnung: 'Personalansatz nach Statusmodell', herkunft: 'S' },
  { kennung: 'S_mengenmodell', bezeichnung: 'Mengen- und Kostenmodell', herkunft: 'S' },
  { kennung: 'S_fachmodell', bezeichnung: 'fachliches Aufgabenmodell', herkunft: 'S' },
  { kennung: 'S_rest', bezeichnung: 'noch nicht untersetzter Restansatz', herkunft: 'S' },
];

/**
 * Einstufung der Dokumente des Gesetzgebungspakets nach ihrem Titel. Öffentlich sind Entwürfe
 * von Rechtsvorschriften und die Übersicht der erforderlichen Parlamentsbeschlüsse; interne
 * Vorlagen, Verhandlungsrahmen, Vollzugsmatrizen und Formulierungshilfen werden ausgeschlossen.
 */
export const GESETZ_DOKUMENT_REGELN = [
  { muster: /^Gesetz\b/u, art: 'gesetzentwurf', status: 'entwurf', oeffentlich: true },
  { muster: /^Synopse\b/u, art: 'synopse', status: 'entwurf', oeffentlich: true },
  { muster: /^(?:Verordnungsentwürfe|Verordnungs- und Verwaltungsvorschriftenentwürfe)\b/u, art: 'verordnungsentwuerfe', status: 'entwurf', oeffentlich: true },
  { muster: /^(?:Erforderliche Beschlüsse der Volkskammer|Beschlüsse und Beteiligungsrechte der Volkskammer)\b/u, art: 'beschlussuebersicht', status: 'vorgesehen', oeffentlich: true },
  { muster: /^Unternehmens- und Beteiligungsbeschlüsse\b/u, art: 'beschlussentwuerfe', oeffentlich: false, grund: 'interne Beschlussentwürfe der Trägerorgane' },
  { muster: /^Entwürfe von Verwaltungsvereinbarungen\b/u, art: 'verwaltungsvereinbarungen', oeffentlich: false, grund: 'interner Verhandlungsrahmen' },
  { muster: /^Beschlussvorlage\b/u, art: 'beschlussvorlage', oeffentlich: false, grund: 'interne Kabinettsvorlage' },
  { muster: /^Einbringung und Beteiligung zum Doppelhaushalt\b/u, art: 'anschreiben', oeffentlich: false, grund: 'interne Verfahrensakte' },
  { muster: /^Aufstellung und Beteiligung zum Gesellschafts- und Wirtschaftsplan\b/u, art: 'plananhoerung', oeffentlich: false, grund: 'interne Verfahrensakte, nur die gesonderte öffentliche Anhörungsfassung ist geeignet' },
  { muster: /^Vollzugs- und Beschlussmatrix\b/u, art: 'vollzugsmatrix', oeffentlich: false, grund: 'internes Vollzugsdokument' },
  { muster: /^Änderungsempfehlungen\b/u, art: 'aenderungsempfehlungen', oeffentlich: false, grund: 'interne Stellungnahme' },
  { muster: /^Formulierungshilfe\b/u, art: 'formulierungshilfe', oeffentlich: false, grund: 'interne Formulierungshilfe' },
];

/** Besoldungstabellen, die als Rechtsstände übernommen werden (ohne überholte Entwurfsfassungen). */
export const BESOLDUNG_RECHTSSTAENDE = ['ost_2023', 'sn_2025_01', 'sn_2025_02', 'reform_2027'];

/**
 * Feste Quellkennung des Haushaltsrepos im import-manifest.json. Sie hängt bewusst nicht vom
 * lokalen Verzeichnisnamen des Klons ab, damit der Snapshot reproduzierbar bleibt.
 */
export const QUELL_REPOSITORY = 'osthaushalt-2027-2028';

/**
 * Abschnitte, die in den Ausgabedateien (PDF, Arbeitsmappe) auf nicht öffentliche Inhalte
 * hinweisen. Sie entsprechen den Ausschlüssen der Datenübernahme (Finanzierungsbrücke,
 * Vergleichsrechnungen, interne Vorlagen, Auffälligkeiten- und Quellenlisten, Vollzugsmatrix,
 * Änderungsempfehlungen, Verweise auf interne Dateien). Enthält ein Artefakt einen dieser
 * Abschnitte, wird es nicht übernommen, bis das Haushaltsrepo eine öffentliche Fassung erzeugt.
 */
export const ARTEFAKT_SPERRMARKEN = [
  { muster: /Finanzierungsbr(?:ü|ue)cke/u, bezeichnung: 'Finanzierungsbrücke' },
  { muster: /Vergleichsrechnungen\s*\(keine Beschlussalternativen\)/u, bezeichnung: 'Vergleichsrechnungen' },
  { muster: /Kurzfassung f(?:ü|ue)r den Staatsrat/u, bezeichnung: 'Kurzfassung für den Staatsrat' },
  { muster: /Risiko- und Sensitivit(?:ä|ae)tsanalyse/u, bezeichnung: 'Risiko- und Sensitivitätsanalyse' },
  { muster: /Auff(?:ä|ae)lligkeiten der Reformtabellen/u, bezeichnung: 'Auffälligkeiten der Reformtabellen' },
  { muster: /Quellenverzeichnis\s*\(archiviert/u, bezeichnung: 'Quellenverzeichnis' },
  { muster: /Vollzugs- und Beschlussmatrix/u, bezeichnung: 'Vollzugs- und Beschlussmatrix' },
  { muster: /(?:Ä|Ae)nderungsempfehlungen zum Entwurf/u, bezeichnung: 'Änderungsempfehlungen' },
  { muster: /Fundstelle im Datenpaket/u, bezeichnung: 'Verweise auf interne Dateien des Datenpakets' },
];

/** Geprüfte Paare unter ausgabe/vorlagen/. Interne Akten gleichen Namens werden nie ausgeliefert. */
export const VORLAGEN = [
  ['01_HAUSHALTSGESETZ_2027_2028', 'gesetzentwurf', 'Haushaltsgesetz'],
  ['02_HAUSHALTSBEGLEITGESETZ_2027_2028', 'gesetzentwurf', 'Haushaltsbegleitgesetz'],
  ['03_RUECKLAGEN_UND_FONDSNEUORDNUNGSGESETZ', 'gesetzentwurf', 'Ruecklagen-und-Fondsneuordnungsgesetz'],
  ['04_SYNOPSE_VERSORGUNGSFONDSGESETZ', 'synopse', 'Synopse-Versorgungsfondsgesetz'],
  ['05_UNTERNEHMENS_UND_BETEILIGUNGSBESCHLUESSE', 'beschlussentwuerfe', null, 'interne Beschlüsse der Trägerorgane'],
  ['06_VERORDNUNGSENTWUERFE', 'verordnungsentwuerfe', 'Verordnungen-und-Verwaltungsvorschriften'],
  ['07_VERWALTUNGSVEREINBARUNGEN', 'verwaltungsvereinbarungen', null, 'interner Verhandlungsrahmen'],
  ['08_BESCHLUSSVORLAGE_STAATSRAT', 'beschlussvorlage', null, 'interne Beschlussvorlage des Staatsrats'],
  ['09_BESCHLUESSE_DER_VOLKSKAMMER', 'beschlussuebersicht', 'Beteiligungsrechte-Volkskammer'],
  ['11_GESELLSCHAFTS_UND_WIRTSCHAFTSPLAN_2027_2031', 'gesetzentwurf', 'Gesellschafts-und-Wirtschaftsplan-2027-2031'],
  ['12_DIENSTRECHTLICHES_BEGLEITGESETZ', 'gesetzentwurf', 'Dienstrechtliches-Begleitgesetz'],
  ['13_ANHOERUNGSSCHREIBEN', 'anschreiben', null, 'Schreiben an einzelne Stellen einschließlich interner Prüfaufträge'],
  ['14_PLANFRISTGESETZ', 'gesetzentwurf', 'Planfristgesetz'],
  ['15_PLANANHOERUNG', 'plananhoerung', 'Plananhoerung-2027-2031'],
].map(([basis, art, name, grund]) => ({
  nr: basis.slice(0, 2), art, grund,
  original: ({ '13': '13_EINBRINGUNG_UND_BETEILIGUNG.md', '15': '15_PLANBETEILIGUNG.md' })[basis.slice(0, 2)] ?? `${basis}.md`,
  quelle: `vorlagen/${basis}.pdf`,
  text: `vorlagen/${basis}.md`,
  datei: name ? `${name}.pdf` : null,
  status: art === 'gesetzentwurf' ? 'regierungsentwurf' : 'entwurf',
}));

export function ausgaberegel(name, jahre) {
  if (/^Haushalt_\d{4}_\d{4}(?:_oeffentlich)?\.(?:xlsx|pdf)$/u.test(name)) {
    if (jahre && !name.startsWith(`Haushalt_${jahre.join('_')}`)) return null;
    return {};
  }
  const vorlage = VORLAGEN.find((eintrag) => eintrag.quelle === name);
  if (vorlage) return vorlage;
  if (name === 'vorlagen/index.html' || name === 'vorlagen/Titel.json' || VORLAGEN.some((v) => v.text === name)) {
    return { grund: 'Referenz für den Abgleich, kein Download' };
  }
  return null;
}

/** Ausschlüsse auf Dateiebene. Ein neuer Eintrag in einem bekannten Verzeichnis bleibt prüfpflichtig. */
export const INTERNE_DATEN = new Map();
function intern(ordner, dateien, grund) {
  for (const name of dateien.split(' ')) INTERNE_DATEN.set(`daten/${ordner}${name}`, grund);
}

intern('abschluss/', 'allgemeine_ruecklage.json entnahmen_bedarf.csv finanzfolgen.csv gesamtplan_k05.json k07_journal.csv massnahmen.csv verkehr.csv wirkungen.csv', 'interne Abschlussrechnung und frühere Planstände');
intern('bundesrecht/', 'bau.csv ergebnis.csv jahre.csv schwammstadt.csv titel.csv vollzug.csv', 'interne Herleitung der Bundesrechtsfolgen');
intern('einbringung/', 'gastronomie.csv gebuehren.csv journal.csv normallage.csv steuern.csv zuweisungen.csv', 'interne Berechnungen und Einzelbuchungen zur Einbringung');
intern('endfassung/', 'bestaende_lose.csv bestaende_versorgungsfonds.csv entnahmen_bedarf.csv entschaedigungen.csv k04_journal.csv restansaetze.csv ueberleitung_k03_endfassung.csv versorgungspauschale.csv', 'interne Herleitung der Endfassung');
intern('geheim/', 'stellen_1306.csv stellenplan_1306.csv stellenueberleitung_1306.csv stellenumsetzung.csv', 'vertrauliche Stellen und Überleitung');
intern('personal/', 'annahmen.csv familienzuschlag.csv szenarien.csv tabellenvergleich.csv', 'interne Personalannahmen und Vergleichsrechnungen');
intern('steuern/', 'berlin_gemeindesteuern.csv effekte.csv entnahmen_bedarf.csv finanzausgleich.csv finanzfolgen.csv k05_journal.csv p04.json tarif_wirkung.csv tarif_zonen.csv titelueberleitung.csv vermoegensteuer_fallgruppen.csv vermoegensteuer_kasse.csv', 'interne Steuerberechnung und Überleitung');
intern('', 'ueberleitung.json umgliederungen.csv wirtschaftsplaene_26.csv', 'interne Überleitung und Vergleichsrechnung');
