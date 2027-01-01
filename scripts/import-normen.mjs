#!/usr/bin/env node

import { readdirSync, readFileSync } from 'node:fs';
import { access, copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { basename, join, relative, resolve } from 'node:path';

import {
  classifyHtmlSource,
  hasSpacedLetters,
  parseConsolidatedHtml,
  parsePublicationHtml,
  withoutTocPageReferences,
  summarizeHtmlAudit,
  summarizeParsedSource,
} from './lib/norm-html-parser.mjs';
import { publicationEntryTypeForNormType } from './lib/publication-entry-types.mjs';
import {
  classifyMarkdownSource,
  parseConsolidatedMarkdown,
  parsePublicationMarkdown,
  summarizeParsedSource as summarizeMarkdownSource,
} from './lib/norm-markdown-parser.mjs';
import {
  publicationParserOptions,
  filesWithoutSourceNote,
  validateConstitutionParserContract,
  withSourceNotes,
  validatePublicationParserContract,
} from './lib/norm-parser-contract.mjs';
import { resolveSunsetDates, sunsetStatusAt } from './lib/consolidation-engine.mjs';
import { buildConsolidation } from './consolidate-norms.mjs';
import { applyCorrectionsToRecord, correctPublicationTitle, loadCorrectionBundles } from './lib/correction-engine.mjs';
import {
  preferReviewedSeedBodies,
  publicationEntryTitle,
  reviewedSeedVersionIds,
} from './lib/import-reviewed-versions.mjs';
import {
  legacyEntryCitation,
  legacyEntryDocumentDate,
  issuePageRangeFromSources,
  publicationEntryPages,
} from './lib/publication-entry-fields.mjs';
import {
  abbreviationProblem,
  generatedKeywordProblem,
  isFormulaSummary,
  isOwnTitleQuotingSummary,
  normBodyText,
  UNVERIFIED_GENERATED_ABBREVIATIONS as UNVERIFIED_ABBREVIATIONS,
} from './lib/norm-title-rules.mjs';
import {
  HISTORICAL_PUBLICATION_PAGE_RANGE_MAP,
  pageRangeForPublication,
  pdfPageCount,
  preserveVerifiedAt,
  publicationPdfFileName,
  publicationPdfPublicPath,
  publicationSourceReferences as buildPublicationSourceReferences,
  resolvePublicationPdf,
} from './lib/publication-pdf.mjs';

const ROOT = process.cwd();
const args = process.argv.slice(2);
const valueAfter = (flag) => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
};
const allValuesAfter = (flag) => args.flatMap((entry, index) => entry === flag && args[index + 1] ? [args[index + 1]] : []);
const sourceDir = resolve(ROOT, valueAfter('--source-dir') ?? 'Gesetze');
const outputDir = resolve(ROOT, 'content', 'normen');
const publicationDir = resolve(ROOT, 'content', 'verkuendungen');
const shouldWrite = args.includes('--write');
const strictMode = args.includes('--strict');
const quietMode = args.includes('--quiet');
const allowExistingUpdate = args.includes('--update-existing');
const selectedFiles = new Set(allValuesAfter('--file').flatMap((value) => value.split(',')).map((value) => basename(value.trim())));
const editorialConfig = JSON.parse(await readFile(resolve(ROOT, 'packages/shared/src/config/editorial.json'), 'utf8'));
const asOf = valueAfter('--as-of') ?? editorialConfig.referenceDate;
const correctionBundles = await loadCorrectionBundles(ROOT);
const consolidationSources = JSON.parse(await readFile(resolve(ROOT, 'data/recht/consolidation-sources.json'), 'utf8'));
const consolidationManagedTargetSlugs = new Set(Object.keys(consolidationSources.targets ?? {}));
let availablePdfFileNames = [];

if (!/^\d{4}-\d{2}-\d{2}$/u.test(asOf)) {
  throw new Error(`Ungültiger Stichtag „${asOf}“. Erwartet wird --as-of JJJJ-MM-TT.`);
}
if (strictMode && shouldWrite) {
  throw new Error('--strict ist ein reiner Prüfmodus und kann nicht mit --write kombiniert werden.');
}

// Nutzerorientierte Quellhinweise zu den amtlich belegten Quellbefunden aus
// ACCEPTED_SEQUENCE_ISSUES (scripts/lib/norm-parser-contract.mjs), je Quelldatei und Norm. Eine
// Ausgabe mit zugelassenem Befund ohne Hinweis bricht den Import ab (docs/NORM_WORKFLOW.md).
const NUMBERING_NOTE_LABEL = 'Nummerierung in der Originalquelle';
const ACCEPTED_FINDING_SOURCE_NOTES = {
  'OGVBl. 2026 Nr. 18.html': {
    'gesetz-zur-starkung-des-schutzes-von-wohnraum-und-zur-verbes-1bxmhzx': [{
      label: NUMBERING_NOTE_LABEL,
      text: 'In Artikel 1 ist Nummer 6 im amtlichen Blatt (S. 5) ohne Text abgedruckt; auf Nummer 5 folgt deshalb unmittelbar Nummer 7. Die Zählung bleibt unverändert.',
    }],
  },
  'OGVBl. 2026 Nr. 21.html': {
    'gesetz-zur-starkung-der-menschenrechte-im-fluchtlingswesen-u-12v5fpq': [{
      label: NUMBERING_NOTE_LABEL,
      text: 'In Artikel 1 ist Nummer 3 im amtlichen Blatt (S. 5) ohne Text abgedruckt; auf Nummer 2 folgt deshalb unmittelbar Nummer 4. Die Zählung bleibt unverändert.',
    }],
  },
  'OGVBl. 2026 Nr. 47.html': {
    'ostdeutsche-eisenbahn-neuordnungsgesetz': [{
      label: NUMBERING_NOTE_LABEL,
      text: 'Artikel 4 zählt die Änderungen des Ostdeutschen Personennahverkehrsgesetzes im amtlichen Blatt (S. 38–42) mit 1., 2., 3. und erneut 3.; die Änderung zu § 7 trägt dieselbe Nummer wie die vorangehende Änderung. Die Zählung bleibt unverändert.',
    }],
  },
  'StAnzO. 2026 Nr. 7.html': {
    'verwaltungsvorschrift-des-staatsministeriums-fur-rechtsstaat-13k3zjo': [{
      label: 'Kennzeichnungen in Anlage 8',
      text: 'Die Kennzeichnungen der vier Geheimhaltungsstufen in der zweiten Spalte der Anlage 8 sind im amtlichen Blatt (S. 2–3) nur als Abbildung abgedruckt. Ihr Wortlaut liegt nicht als Text vor; die Felder bleiben deshalb leer.',
    }],
  },
};
{
  const missing = filesWithoutSourceNote(ACCEPTED_FINDING_SOURCE_NOTES);
  if (missing.length) {
    throw new Error(`Zugelassene Quellbefunde ohne Quellhinweis in ACCEPTED_FINDING_SOURCE_NOTES: ${missing.join(', ')}`);
  }
}

function acceptedFindingSourceNotesFor(fileName, slug) {
  return ACCEPTED_FINDING_SOURCE_NOTES[basename(fileName)]?.[slug] ?? [];
}

const ISSUE_CONFIG = {
  '46': [
    { slug: 'kreis-und-bezirksneuordnungsgesetz', verifiedAt: '2026-09-13', shortTitle: 'Kreis- und Bezirksneuordnungsgesetz', responsibleMinistry: 'Staatssekretariat des Innern und für Wohnungswirtschaft', summary: 'Führt die Kreis- und Bezirksneuordnung ein, ersetzt die Bezirksordnung und passt kommunal- und verwaltungsrechtliche Vorschriften an.' },
    { slug: 'ostdeutsches-kreis-und-bezirksneuordnungsgesetz', verifiedAt: '2026-09-13', shortTitle: 'Ostdeutsches Kreis- und Bezirksneuordnungsgesetz', responsibleMinistry: 'Staatssekretariat des Innern und für Wohnungswirtschaft', summary: 'Ordnet die Bezirke und Kreise neu und bestimmt deren Errichtung, Zuordnung, Rechtsnachfolge und Übergang zum 1. August 2026.' },
    { slug: 'ostdeutsche-bezirksordnung', verifiedAt: '2026-09-13', shortTitle: 'Ostdeutsche Bezirksordnung', effectiveOverride: '2026-08-01', replacesExistingStem: true, responsibleMinistry: 'Staatssekretariat des Innern und für Wohnungswirtschaft', summary: 'Bestimmt Rechtsstellung, Aufgaben, Organe, Verwaltung und Aufsicht der Bezirke.' },
  ],
  '47': [
    { slug: 'ostdeutsche-eisenbahn-neuordnungsgesetz', shortTitle: 'Gesetz zur gemeinwirtschaftlichen Neuordnung des öffentlichen Verkehrs', responsibleMinistry: 'Staatssekretariat für Mobilität und regionale Entwicklung', summary: 'Errichtet die Ostdeutsche Eisenbahn und schafft die gesetzlichen Grundlagen für Verkehrsvergesellschaftung und dauerhafte Gemeinwohlbindung.' },
    { slug: 'ostdeutsches-eisenbahngesetz', shortTitle: 'Ostdeutsches Eisenbahngesetz', responsibleMinistry: 'Staatssekretariat für Mobilität und regionale Entwicklung', summary: 'Errichtet die Ostdeutsche Eisenbahn als Anstalt des öffentlichen Rechts und bestimmt Aufgaben, Organisation und gemeinwirtschaftliche Bindung.' },
    { slug: 'ostdeutsches-verkehrsvergesellschaftungsgesetz', shortTitle: 'Ostdeutsches Verkehrsvergesellschaftungsgesetz', responsibleMinistry: 'Staatssekretariat für Mobilität und regionale Entwicklung', summary: 'Regelt die Überführung privater Verkehrsproduktionsmittel in Gemeineigentum sowie Verfahren und Entschädigung.' },
    { slug: 'verkehrsbindungsgesetz', shortTitle: 'Verkehrsbindungsgesetz', responsibleMinistry: 'Staatssekretariat für Mobilität und regionale Entwicklung', summary: 'Bindet private Verkehrsunternehmen, die nicht nach dem Ostdeutschen Verkehrsvergesellschaftungsgesetz vergesellschaftet werden, bei öffentlich finanzierten Personenverkehrsleistungen an gemeinwirtschaftliche Pflichten, insbesondere Verbundtarif, Offenlegung von Kosten und Erlösen und Gewinnbegrenzung, und sichert landesfinanzierte Betriebsmittel für die öffentliche Hand.' },
  ],
  '48': [
    { slug: 'boom-europe-umsetzungsgesetz', shortTitle: 'Boom-Europe-Umsetzungsgesetz', responsibleMinistry: 'Staatssekretariat für Wirtschaft und Arbeit', summary: 'Schafft Standort- und Finanzierungsgrundlagen für das Vorhaben „Boom Europe Leipzig/Halle“.' },
    { slug: 'hochgeschwindigkeitsluftfahrt-standortgesetz', shortTitle: 'Hochgeschwindigkeitsluftfahrt-Standortgesetz', responsibleMinistry: 'Staatssekretariat für Wirtschaft und Arbeit', summary: 'Bestimmt das Vorhaben als Projekt besonderer Landesbedeutung und regelt Projektstelle, Koordinierung und Verfahrensunterstützung.' },
    { slug: 'hochgeschwindigkeitsluftfahrt-sondervermoegensgesetz', shortTitle: 'Hochgeschwindigkeitsluftfahrt-Sondervermögensgesetz', responsibleMinistry: 'Staatssekretariat der Finanzen', summary: 'Errichtet das Sondervermögen Hochgeschwindigkeitsluftfahrt Ost und bestimmt Zweck, Finanzierung und Wirtschaftsführung.' },
  ],
  '49': [
    { slug: 'energie-und-waermevergesellschaftungs-paketgesetz', shortTitle: 'Energie- und Wärmevergesellschaftungspaket', responsibleMinistry: 'Staatssekretariat für Nachhaltigkeit und Energie', summary: 'Führt die Vorschriften zur Vergesellschaftung, zu öffentlichen Energieträgern und zur Finanzierung der Energie- und Wärmeinfrastruktur ein.' },
    { slug: 'energie-und-waermevergesellschaftungsgesetz', shortTitle: 'Energie- und Wärmevergesellschaftungsgesetz', responsibleMinistry: 'Staatssekretariat für Nachhaltigkeit und Energie', summary: 'Bestimmt Gegenstand, Verfahren und Entschädigung bei der Überführung von Energie- und Wärmeinfrastruktur in Gemeineigentum.' },
    { slug: 'ostdeutsche-netze-gesetz', shortTitle: 'Ostdeutsche-Netze-Gesetz', responsibleMinistry: 'Staatssekretariat für Nachhaltigkeit und Energie', summary: 'Ordnet öffentliche Netzträger, Netzbetrieb und demokratische Kontrolle der Energie- und Wärmeinfrastruktur.' },
    { slug: 'landesenergiewerke-gesetz', shortTitle: 'Landesenergiewerke-Gesetz', responsibleMinistry: 'Staatssekretariat für Nachhaltigkeit und Energie', summary: 'Errichtet die Landesenergiewerke und bestimmt ihre Aufgaben, Organisation und Gemeinwohlbindung.' },
    { slug: 'energie-und-waermefinanzierungsgesetz', shortTitle: 'Energie- und Wärmefinanzierungsgesetz', responsibleMinistry: 'Staatssekretariat der Finanzen', summary: 'Regelt Finanzierung, Sondervermögen und haushaltsrechtliche Absicherung der Energie- und Wärmevergesellschaftung.' },
  ],
  '50': [
    { slug: 'kasernierte-grenzpolizei-errichtungsgesetz', shortTitle: 'Grenzpolizei-Errichtungsgesetz', responsibleMinistry: 'Staatssekretariat für Staats- und Grenzsicherheit', summary: 'Errichtet die Kasernierte Grenzpolizei und führt deren gesetzliche Aufgaben- und Organisationsgrundlage ein.' },
    { slug: 'kasernierte-grenzpolizei-gesetz', shortTitle: 'Kasernierte-Grenzpolizei-Gesetz', responsibleMinistry: 'Staatssekretariat für Staats- und Grenzsicherheit', summary: 'Bestimmt Auftrag, Befugnisse, Organisation und parlamentarische Kontrolle der Kasernierten Grenzpolizei.' },
  ],
  '51': [
    { slug: 'gesetz-zur-staerkung-der-psychologischen-psychotherapeutischen-und-psychiatrischen-versorgung', shortTitle: 'Gesetz zur Stärkung der psychologischen Versorgung', type: 'aenderungsvorschrift', affectedNorms: ['ostdeutsches-krankenhausgesetz'], responsibleMinistry: 'Staatssekretariat für Gesundheits- und Sozialwesen', summary: 'Ändert das Ostdeutsche Krankenhausgesetz und fügt § 14a über regionale Strukturzulagen zur Vergütung im psychotherapeutischen und psychiatrischen Dienst ein.' },
  ],
  '52': [
    { slug: 'sportneuordnungsgesetz', shortTitle: 'Ostdeutsches Sportneuordnungsgesetz', responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft', summary: 'Ordnet Sportförderung, Spitzensport, Sportfonds, Athletenversorgung und Betriebssport durch mehrere Stammgesetze neu.' },
    { slug: 'ostdeutsches-sportfoerdergesetz', shortTitle: 'Ostdeutsches Sportfördergesetz', responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft', summary: 'Bestimmt Ziele, Grundsätze, Träger und Instrumente der öffentlichen Sportförderung.' },
    { slug: 'landesagentur-spitzensport-gesetz', shortTitle: 'Landesagentur-Spitzensport-Gesetz', responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft', summary: 'Errichtet die Landesagentur Spitzensport und bestimmt Aufgaben, Organisation und Aufsicht.' },
    { slug: 'sportstiftungs-und-sportfondsgesetz', shortTitle: 'Sportstiftungs- und Sportfondsgesetz', responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft', summary: 'Errichtet Sportstiftung und Sportfonds und regelt deren Finanzierung und Mittelverwendung.' },
    { slug: 'athletenfoerder-und-versorgungsgesetz', shortTitle: 'Athletenförder- und Versorgungsgesetz', responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft', summary: 'Bestimmt Förderung, soziale Absicherung und Versorgung von Athletinnen und Athleten.' },
    { slug: 'betriebssportgemeinschaftengesetz', shortTitle: 'Betriebssportgemeinschaftengesetz', responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft', summary: 'Schafft die rechtlichen Grundlagen für Betriebssportgemeinschaften und ihre Förderung.' },
  ],
  '53': [{ slug: 'erstes-gesetz-zur-grossen-staatsreform', shortTitle: 'Erstes Gesetz zur Großen Staatsreform', responsibleMinistry: 'Staatssekretariat für Rechtsstaatlichkeit und kulturelle Emanzipation', summary: 'Ändert die Staatsverfassung zur Neuordnung der Verfassungsorgane, Rechtsetzung und staatlichen Organisation.' }],
  '54': [{ slug: 'zweites-gesetz-zur-grossen-staatsreform', shortTitle: 'Zweites Gesetz zur Großen Staatsreform', responsibleMinistry: 'Staatssekretariat der Finanzen', summary: 'Ändert die Finanzverfassung und stärkt den Schutz gemeinwirtschaftlichen Vermögens.' }],
  '55': [{ slug: 'drittes-gesetz-zur-grossen-staatsreform', shortTitle: 'Drittes Gesetz zur Großen Staatsreform', responsibleMinistry: 'Staatssekretariat für Rechtsstaatlichkeit und kulturelle Emanzipation', summary: 'Erweitert die Staatsziele insbesondere zu Daseinsvorsorge, Wohnen, Gesundheit, Pflege und gesellschaftlicher Teilhabe.' }],
  '56': [{ slug: 'viertes-gesetz-zur-grossen-staatsreform', shortTitle: 'Viertes Gesetz zur Großen Staatsreform', responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft', summary: 'Ändert die Verfassungsvorschriften zu Bildung, Schulwesen, Wissenschaft und Religion.' }],
  '57': [{ slug: 'gesetz-ueber-die-einfuehrung-einer-zweitveroeffentlichungspflicht', shortTitle: 'Gesetz über die Einführung einer Zweitveröffentlichungspflicht', responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft', summary: 'Ergänzt das Hochschulgesetz um eine satzungsrechtlich auszugestaltende Zweitveröffentlichungspflicht.' }],
  '58': [{ slug: 'sero-verordnung', shortTitle: 'SERO-Verordnung', responsibleMinistry: 'Staatssekretariat für Nachhaltigkeit und Energie', summary: 'Ordnet die Erfassung von Sekundärrohstoffen und die landeseigene Infrastruktur für Wiederverwendung, Reparatur und Kreislaufwirtschaft.' }],
  '59': [{ slug: 'volksbefragungsverordnung-2026', shortTitle: 'Volksbefragungsverordnung 2026', responsibleMinistry: 'Staatsrat des Freistaates Ostdeutschland', summary: 'Ordnet für den 5. und 6. September 2026 eine freiwillige, rechtlich nicht bindende Volksbefragung mit fünf Fragen an und regelt Information, Durchführung, Ergebnisermittlung und politische Auswertung.' }],
};

// Sachgebiete der amtlichen Systematik (packages/shared/src/config/law-subjects.json)
// je Ausgabe des Gesetz- und Verordnungsblatts; das erste ist das Hauptsachgebiet.
const ISSUE_SUBJECTS = {
  '46': ['Kommunalrecht', 'Raumordnung, Landesplanung'],
  '47': ['Verkehr'],
  '48': ['Gewerbe- und Berufsrecht', 'Haushaltwesen, Rechnungshof'],
  '49': ['Umweltschutz, Abfallwirtschaft', 'Gewerbe- und Berufsrecht'],
  '50': ['Sicherheitsrecht und Polizeirecht'],
  '51': ['Allgemeines zum Sozialwesen'],
  '52': ['Sport'],
  '53': ['Verfassungsrecht'],
  '54': ['Verfassungsrecht', 'Haushaltwesen, Rechnungshof'],
  '55': ['Verfassungsrecht'],
  '56': ['Verfassungsrecht', 'Bildungswesen'],
  '57': ['Bildungswesen', 'Presse-, Rundfunk-, Filmwesen'],
  '58': ['Umweltschutz, Abfallwirtschaft'],
  '59': ['Verfassungsrecht'],
};

const SCHOOL_LAW_SUBJECTS = ['Bildungswesen'];
const NEW_PUBLICATION_CONFIG = {
  'OGVBl.|2027|1': [
    {
      slug: 'ostdeutsche-kulturpassverordnung',
      shortTitle: 'Ostdeutsche Kulturpassverordnung',
      abbr: 'OstKulturPassV',
      shortTitleSource: 'official',
      type: 'verordnung',
      enactingBody: 'Staatssekretariat für Kultur, Medien und kulturelle Emanzipation',
      responsibleMinistry: 'Staatssekretariat für Kultur, Medien und kulturelle Emanzipation',
      subjects: ['Kultur', 'Jugendhilfe'],
      pageCount: 5,
      verifiedAt: '2027-01-01',
      dateNote: 'Mit der Verkündung am 1. Januar 2027 in Kraft. Nicht genutztes Guthaben verfällt mit Ablauf des Kalenderjahres, das auf den 18. Geburtstag folgt.',
      summary: 'Das Kulturressort ermittelt den berechtigten Jahrgang von Amts wegen. Die Verordnung regelt Hauptwohnung, Freischaltung, Nachweise, Anerkennung von Kulturangeboten und Abrechnung aus dem einmaligen Guthaben von 100 Euro.',
      keywords: ['Kulturmodul', 'Kulturguthaben', 'analoger Nachweis'],
      relatedNorms: ['ostdeutsches-kulturpassgesetz', 'organisationserlass-09-2026', 'bekanntmachung-teilhabepass-ost'],
    },
  ],
  'OGVBl.|2027|2': [
    {
      slug: 'ostdeutsche-fachlaufbahnverordnung',
      shortTitle: 'Ostdeutsche Fachlaufbahnverordnung',
      abbr: 'OstFachLV',
      shortTitleSource: 'official',
      type: 'verordnung',
      enactingBody: 'Staatsrat des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat des Innern und für Staats- und Grenzsicherheit',
      subjects: ['Recht der im öffentlichen Dienst stehenden Personen'],
      pageCount: 5,
      verifiedAt: '2027-01-01',
      dateNote: 'Am Tag nach der Veröffentlichung, dem 2. Januar 2027, in Kraft.',
      summary: 'Bestimmt die Zuordnung zu den Fachlaufbahnen, den Nachweis der Befähigung sowie die Anrechnung von Zeiten. Probezeit und Erprobung bleiben getrennt. Ergänzend gilt das bisherige Laufbahnrecht.',
      keywords: ['Probezeit', 'Erprobung', 'Befähigungsnachweis'],
      relatedNorms: ['landesbeamtengesetz', 'ostdeutsche-laufbahnverordnung', 'dienstrechtliches-begleitgesetz-2027-2028', 'vwv-personalverfahren', 'fachlaufbahn-vorbereitungsdienstverordnung'],
    },
  ],
  'OGVBl.|2027|3': [
    {
      slug: 'anpassung-vorbereitungsdienst-polizeiausbildung',
      shortTitle: 'Anpassung von Vorbereitungsdienst und Polizeiausbildung',
      type: 'aenderungsvorschrift',
      enactingBody: 'Staatsräte für Frieden, Überfluss und Wahrheit und Staatsrätin für Liebe',
      responsibleMinistry: 'Staatssekretariat des Innern und für Staats- und Grenzsicherheit',
      subjects: ['Recht der im öffentlichen Dienst stehenden Personen', 'Bildungswesen', 'Sicherheitsrecht und Polizeirecht'],
      pageCount: 8,
      verifiedAt: '2027-01-01',
      dateNote: 'Am Tag nach der Veröffentlichung, dem 2. Januar 2027, in Kraft. Für vor 2027 begonnene Ausbildungen und vor 2028 übertragene Führungsaufgaben gelten Übergangsregeln.',
      summary: 'Vier Mitglieder des Staatsrates regeln gemeinsam den Vorbereitungsdienst. Der Staatsrat für Frieden passt im Einvernehmen mit dem Staatsrat für Überfluss die Ausbildung im öffentlich-rechtlichen Verhältnis und die Polizeiausbildung an.',
      keywords: ['Polizeistudium', 'Führungsqualifizierung', 'Anwärtergrundbetrag'],
      relatedNorms: ['landesbeamtengesetz', 'ostdeutsches-besoldungsgesetz', 'organisationserlass-09-2026', 'ostdeutsche-laufbahnverordnung', 'ostdeutsches-polizeifachhochschulgesetz', 'ostdeutsche-fachlaufbahnverordnung', 'vwv-personalverfahren'],
      affectedNorms: ['verordnung-des-ostdeutschen-staatsministeriums-des-innern-zur-ausgestaltung-des-oeffentlich', 'ausbildungs-und-pruefungsordnung-polizei'],
    },
    {
      slug: 'fachlaufbahn-vorbereitungsdienstverordnung',
      shortTitle: 'Fachlaufbahn-Vorbereitungsdienstverordnung',
      abbr: 'FachVorbDV',
      shortTitleSource: 'official',
      type: 'verordnung',
      enactingBody: 'Staatsräte für Frieden, Überfluss und Wahrheit und Staatsrätin für Liebe',
      responsibleMinistry: 'Staatssekretariat des Innern und für Staats- und Grenzsicherheit',
      subjects: ['Recht der im öffentlichen Dienst stehenden Personen', 'Bildungswesen'],
      pageCount: 8,
      verifiedAt: '2027-01-01',
      startPage: '3',
      pages: '3–4',
      effectiveOverride: '2027-01-02',
      dateNote: 'Artikel 1 gilt ab 2. Januar 2027. § 4 schützt bereits begonnene Ausbildungen.',
      summary: 'Regelt Zulassung, Rechtsstellung, praktische Ausbildung und Prüfungen in den Fachrichtungen. Die Zuordnung zu einer Fachlaufbahn ändert keine laufende Rechtsstellung.',
      keywords: ['Ausbildungsbehörde', 'Abschlusszeugnis'],
      relatedNorms: ['landesbeamtengesetz', 'ostdeutsche-fachlaufbahnverordnung', 'verordnung-des-ostdeutschen-staatsministeriums-des-innern-zur-ausgestaltung-des-oeffentlich', 'ausbildungs-und-pruefungsordnung-polizei'],
    },
  ],
  'OGVBl.|2027|4': [
    {
      slug: 'aenderung-beihilfeverordnung-2027',
      shortTitle: 'Änderung der Beihilfeverordnung 2027',
      type: 'aenderungsvorschrift',
      enactingBody: 'Staatsrat für Überfluss',
      responsibleMinistry: 'Staatssekretariat der Finanzen',
      subjects: ['Recht der im öffentlichen Dienst stehenden Personen'],
      pageCount: 5,
      verifiedAt: '2027-01-01',
      dateNote: 'In Kraft ab 2. Januar 2027. Für am 1. Januar 2027 abgegebene Erklärungen zur Wahl der pauschalen Beihilfe bleibt nach Ziffer V Nr. 1 der VwV Beihilfe 2027 das ursprüngliche Eingangsdatum maßgeblich.',
      summary: 'Ergänzt im Einvernehmen mit dem Staatsrat für Frieden die §§ 61a bis 61e. Geregelt sind die Wahl der pauschalen Beihilfe, die Beitragsprüfung und die Abgrenzung zur individuellen Erstattung.',
      keywords: ['Wahlerklärung', 'Belastungsgrenze', 'Beitragszuschuss'],
      relatedNorms: ['landesbeamtengesetz', 'beihilfehinweise-2027', 'vwv-beihilfe-2027'],
      affectedNorms: ['ostdeutsche-beihilfeverordnung'],
    },
  ],
  'OGVBl.|2027|5': [
    {
      slug: 'aenderung-bezuegezustaendigkeit-2027',
      shortTitle: 'Neuordnung der Bezügezuständigkeiten',
      type: 'aenderungsvorschrift',
      enactingBody: 'Staatsrat des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat der Finanzen',
      subjects: ['Recht der im öffentlichen Dienst stehenden Personen'],
      pageCount: 3,
      verifiedAt: '2027-01-01',
      dateNote: 'In Kraft ab 2. Januar 2027. Artikel 1 Nr. 4 regelt die Zuständigkeit für die Abwicklung der bis zum 31. Dezember 2026 gewährten Jubiläumszuwendungen und der bis dahin entstandenen Ansprüche. Artikel 2 regelt die Fortführung anhängiger Verfahren und wahrt den ursprünglichen Antragseingang.',
      summary: 'Ordnet die Zuständigkeit für Zahlungen neu und sichert bei der Weiterleitung laufender Verfahren den Eingangstag. Die Abwicklung früherer Jubiläumsansprüche bleibt möglich.',
      keywords: ['Bezügestelle', 'Jubiläumszuwendung', 'Weiterleitung'],
      relatedNorms: ['landesbeamtengesetz', 'dienstrechtliches-begleitgesetz-2027-2028', 'vwv-besoldung-o', 'vwv-versorgungsneuordnung'],
      affectedNorms: ['ostdeutsche-bezuegezustaendigkeitsverordnung'],
    },
  ],
  'OGVBl.|2027|6': [
    {
      slug: 'ehren-und-musikdienstverordnung',
      shortTitle: 'Ehren- und Musikdienstverordnung',
      abbr: 'EMDVO',
      shortTitleSource: 'official',
      type: 'verordnung',
      enactingBody: 'Staatsrat für Frieden',
      responsibleMinistry: 'Staatssekretariat des Innern und für Staats- und Grenzsicherheit',
      subjects: ['Sicherheitsrecht und Polizeirecht', 'Staatliche Organisation'],
      pageCount: 4,
      verifiedAt: '2027-01-01',
      dateNote: 'In Kraft ab 1. März 2027. Die Monatsfrist nach § 16 Absatz 1 Satz 2 VPOG ist gewahrt. Der Einführungsplan sieht die feierliche Indienststellung für den 18. März vor.',
      summary: 'Bestimmt Gliederung, Aufgaben und Führung des Ehren- und Musikdienstes der Volkspolizei. Das Staatsprotokoll und die Freigabe der einzelnen Auftritte bleiben gesondert zu beachten.',
      keywords: ['Ehrenkompanie', 'Staatsmusikkorps', 'Wachablösung'],
      relatedNorms: ['volkspolizeiorganisationsgesetz', 'staatsprotokollordnung', 'vwv-ehren-und-musikdienst', 'einfuehrungsplan-ehrenkompanie-staatsmusikkorps'],
    },
  ],
  'OGVBl.|2027|7': [
    {
      slug: 'ostdeutsche-mietpreisbegrenzungsverordnung-2027',
      shortTitle: 'Ostdeutsche Mietpreisbegrenzungsverordnung',
      abbr: 'OstMPBVO',
      shortTitleSource: 'official',
      type: 'verordnung',
      enactingBody: 'Staatsrat des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft',
      subjects: ['Wohnungsbau, Wohnungswesen'],
      pageCount: 28,
      verifiedAt: '2027-01-01',
      expiryBasis: 'nach § 2 Absatz 2 bis zum Ablauf des 29. Februar 2032',
      expiryDate: '2032-02-29',
      reasonBlocks: 486,
      pages: '2–3',
      dateNote: 'In Kraft ab 1. März 2027. Befristet bis einschließlich 29. Februar 2032. Löst die Verordnung vom 30. Dezember 2025 ab.',
      summary: 'Bestimmt 63 Gemeinden mit angespanntem Wohnungsmarkt für die Begrenzung der Miete bei Vertragsbeginn. Höhe und Ausnahmen folgen aus dem Bürgerlichen Gesetzbuch.',
      keywords: ['Mietpreisbremse', 'Wiedervermietung', 'Vergleichsmiete'],
      relatedNorms: ['verordnung-zur-bestimmung-der-gebiete-mit-mietpreisbegrenzung-bei-mietbeginn', 'ostdeutsche-indexmieten-und-kuendigungsschutzverordnung', 'ostdeutsche-mietenstoppverordnung', 'vwv-mieterschutz'],
    },
  ],
  'OGVBl.|2027|8': [
    {
      slug: 'ostdeutsche-indexmieten-und-kuendigungsschutzverordnung',
      shortTitle: 'Ostdeutsche Indexmieten- und Kündigungsschutzverordnung',
      abbr: 'OstIKSchVO',
      shortTitleSource: 'official',
      type: 'verordnung',
      enactingBody: 'Staatsrat des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft',
      subjects: ['Wohnungsbau, Wohnungswesen'],
      pageCount: 28,
      verifiedAt: '2027-01-01',
      expiryBasis: 'nach § 4 Satz 2 bis zum Ablauf des 29. Februar 2032',
      expiryDate: '2032-02-29',
      reasonBlocks: 487,
      pages: '2–3',
      dateNote: 'In Kraft vom 1. März 2027 bis einschließlich 29. Februar 2032. § 1 gilt für Änderungserklärungen, die der Mieterin oder dem Mieter nach dem 28. Februar 2027 zugehen. § 2 gilt für Veräußerungen und Belastungen nach diesem Tag. Laufende Schutzfristen sind gesondert zu prüfen.',
      summary: 'Bestimmt 63 Gebiete für Indexmieten und verlängert dort die Kündigungsbeschränkung nach einer Umwandlung je nach Gemeinde auf zehn oder fünfzehn Jahre.',
      keywords: ['Eigenbedarf', 'Umwandlung in Eigentum', 'Mietanpassung'],
      relatedNorms: ['ostdeutsche-mietpreisbegrenzungsverordnung-2027', 'ostdeutsche-mietenstoppverordnung', 'ostdeutsche-erhaltungsgebietsverordnung', 'vwv-mieterschutz'],
    },
  ],
  'OGVBl.|2027|9': [
    {
      slug: 'ostdeutsche-mietenstoppverordnung',
      shortTitle: 'Ostdeutsche Mietenstoppverordnung',
      abbr: 'OstMStVO',
      shortTitleSource: 'official',
      type: 'verordnung',
      enactingBody: 'Staatsrat des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft',
      subjects: ['Wohnungsbau, Wohnungswesen'],
      pageCount: 28,
      verifiedAt: '2027-01-01',
      expiryBasis: 'nach § 4 Absatz 2 bis zum Ablauf des 31. Dezember 2030',
      expiryDate: '2030-12-31',
      reasonBlocks: 487,
      pages: '2–3',
      dateNote: 'In Kraft ab 1. März 2027. Ersetzt die bisherige Gebietsverordnung und gilt bis einschließlich 31. Dezember 2030.',
      summary: 'Untersagt in 63 Gemeinden Erhöhungen für die bei Inkrafttreten bestehenden Wohnraummietverhältnisse. Ausnahmen betreffen belegte Modernisierungen und notwendige Anpassungen an gestiegene Betriebskosten oder öffentliche Abgaben.',
      keywords: ['Bestandsmiete', 'Staffelmiete', 'Modernisierungskosten'],
      relatedNorms: ['verordnung-zur-bestimmung-der-gebiete-mit-mieterhohungsbegrenzung', 'ostdeutsche-kappungsgrenzen-verordnung', 'ostdeutsche-mietpreisbegrenzungsverordnung-2027', 'ostdeutsche-indexmieten-und-kuendigungsschutzverordnung', 'vwv-mieterschutz'],
    },
  ],
  'OGVBl.|2027|10': [
    {
      slug: 'ostdeutsche-erhaltungsgebietsverordnung',
      shortTitle: 'Ostdeutsche Erhaltungsgebietsverordnung',
      abbr: 'OstErhGebVO',
      shortTitleSource: 'official',
      type: 'verordnung',
      enactingBody: 'Staatsrat des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft',
      subjects: ['Wohnungsbau, Wohnungswesen', 'Kommunalrecht'],
      pageCount: 3,
      verifiedAt: '2027-01-01',
      expiryBasis: 'nach § 3 Satz 2 bis zum Ablauf des 29. Februar 2032',
      expiryDate: '2032-02-29',
      reasonBlocks: 6,
      pages: '2',
      dateNote: 'In Kraft ab 1. März 2027. Befristet bis einschließlich 29. Februar 2032.',
      summary: 'Verlangt in sozialen Erhaltungsgebieten für die Begründung von Wohnungs- oder Teileigentum eine Genehmigung. Entscheidend sind das Grundstück und die Geltung der örtlichen Satzung.',
      keywords: ['Milieuschutz', 'Umwandlungsgenehmigung', 'Erhaltungssatzung'],
      relatedNorms: ['ostdeutsche-indexmieten-und-kuendigungsschutzverordnung', 'vwv-mieterschutz'],
    },
  ],
  'OGVBl.|2027|11': [
    {
      slug: 'ostdeutsche-wohnraumversorgungsverordnung',
      shortTitle: 'Ostdeutsche Wohnraumversorgungsverordnung',
      abbr: 'OstWoVersVO',
      shortTitleSource: 'official',
      type: 'verordnung',
      enactingBody: 'Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft',
      subjects: ['Wohnungsbau, Wohnungswesen', 'Kommunalrecht'],
      pageCount: 7,
      verifiedAt: '2027-01-01',
      reasonBlocks: 8,
      pages: '2–6',
      dateNote: 'In Kraft ab 1. März 2027.',
      summary: 'Regelt die landesweite Bedarfsplanung, die Versorgungsbilanz und die Anforderungen an kommunale Konzepte und Unterkünfte. Der Planungsmaßstab für die Warmmiete begründet keinen individuellen Zahlungsanspruch.',
      keywords: ['Wohnungslosigkeit', 'Bedarfsplanung', 'Unterkunft'],
      relatedNorms: ['soziale-grundversorgungsgesetz', 'finanzausgleichsgesetz', 'staatsverfassung-des-freistaates-ostdeutschland', 'vwv-mieterschutz'],
    },
  ],
  'StAnzO.|2027|1': [
    {
      slug: 'landesprogramm-jugend-begegnet-europa',
      shortTitle: 'Jugend begegnet Europa und der Welt',
      type: 'bekanntmachung',
      enactingBody: 'Staatssekretariat für Gesundheits- und Sozialwesen',
      responsibleMinistry: 'Staatssekretariat für Gesundheits- und Sozialwesen',
      subjects: ['Jugendhilfe', 'Bildungswesen'],
      pageCount: 5,
      verifiedAt: '2027-01-01',
      effectiveOverride: '2027-01-01',
      dateNote: 'Landesprogramm ab 1. Januar 2027 für 2027 bis 2029. Nummer 5 und die Nummern 2 und 3 der Anlage sind erst ab 1. August 2027 anzuwenden.',
      summary: 'Das Gesundheits- und Sozialressort legt im Einvernehmen mit dem Bildungsressort den Zugang zum internationalen Jugendaustausch fest. Die Anlage nennt die Angaben für Beratung, Förderung und Kostenerstattung.',
      keywords: ['Jugendaustausch', 'Austauschfonds', 'Freistellung'],
      relatedNorms: ['jugendaustauschgesetz', 'landesbeirat-und-partnerschaften-voelkerfreundschaft'],
    },
  ],
  'StAnzO.|2027|2': [
    {
      slug: 'landesbeirat-und-partnerschaften-voelkerfreundschaft',
      shortTitle: 'Landesbeirat und internationale Partnerschaften',
      type: 'bekanntmachung',
      enactingBody: 'Staatsrat für Frieden',
      responsibleMinistry: 'Staatssekretariat für Völkerfreundschaft und Nachbarschaftspolitik',
      subjects: ['Staatsverträge, Abkommen, Durchführung völkerrechtlicher und zwischenstaatlicher Vereinbarungen, Auslandsbeziehungen', 'Kommunalrecht'],
      pageCount: 5,
      verifiedAt: '2027-01-01',
      effectiveOverride: '2027-01-01',
      dateNote: 'Bekanntgabe am 1. Januar 2027. Vorschläge bis 1. Februar, Förderanträge möglichst bis 1. März und vor Beginn. Nur die Richtlinie in der Anlage endet mit Ablauf des 31. Dezember 2028.',
      summary: 'Fordert Vorschläge für den Landesbeirat mit 13 Mitgliedern an und regelt in der Anlage Pauschalen für Partnerschaften sowie Zuschüsse für zivile Projekte.',
      keywords: ['Kommunale Partnerschaften', 'Projektzuschüsse', 'Beiratsvorschläge'],
      relatedNorms: ['voelkerfreundschaftsgesetz', 'saechsische-haushaltsordnung', 'landesprogramm-jugend-begegnet-europa'],
    },
  ],
  'StAnzO.|2027|3': [
    {
      slug: 'ausstiegsberatung-und-beirat-wehrhafte-demokratie',
      shortTitle: 'Ausstiegsberatung und Beirat Wehrhafte Demokratie',
      type: 'bekanntmachung',
      enactingBody: 'Staatsrat für Frieden',
      responsibleMinistry: 'Staatssekretariat des Innern und für Staats- und Grenzsicherheit',
      subjects: ['Sicherheitsrecht und Polizeirecht', 'Staatliche Organisation'],
      pageCount: 3,
      verifiedAt: '2027-01-01',
      effectiveOverride: '2027-01-01',
      dateNote: 'Kontakt ab 1. Januar 2027. Vorschläge bis 1. Februar. Über das erste Programm entscheidet der Staatsrat nach Beteiligung des Beirats bis 30. Juni 2027.',
      summary: 'Eröffnet die freiwillige Beratung zum Ausstieg aus extremistischen Bestrebungen und beschreibt den vertraulichen Erstkontakt. Daneben wird um Vorschläge für den Beirat gebeten.',
      keywords: ['Extremismusprävention', 'Rückruf', 'Wehrhafte Demokratie'],
      relatedNorms: ['demokratiefoerderungsgesetz'],
    },
  ],
  'StAnzO.|2027|4': [
    {
      slug: 'vwv-beamtenfunktionen',
      shortTitle: 'VwV Beamtenfunktionen',
      shortTitleSource: 'official',
      separateShortTitle: true,
      type: 'verwaltungsvorschrift',
      enactingBody: 'Staatsrat für Frieden',
      responsibleMinistry: 'Staatssekretariat des Innern und für Staats- und Grenzsicherheit',
      subjects: ['Recht der im öffentlichen Dienst stehenden Personen'],
      pageCount: 5,
      verifiedAt: '2027-01-01',
      dateNote: 'Am Tag nach der Veröffentlichung, dem 2. Januar 2027, in Kraft. Ergebnisse sind bis 31. März 2027 vorzulegen.',
      summary: 'Verlangt für die einzelnen Dienstposten eine dokumentierte Prüfung der Aufgaben. Von der Funktionsprüfung zu unterscheiden sind die anschließende Stellenbesetzung und die persönliche Eignung.',
      keywords: ['Funktionsvorbehalt', 'Stellenbesetzung'],
      relatedNorms: ['landesbeamtengesetz', 'dienstrechtsneuordnungsgesetz', 'staatsverfassung-des-freistaates-ostdeutschland', 'vwv-personalverfahren'],
    },
  ],
  'StAnzO.|2027|5': [
    {
      slug: 'vwv-personalverfahren',
      shortTitle: 'VwV Personalverfahren',
      shortTitleSource: 'official',
      separateShortTitle: true,
      type: 'verwaltungsvorschrift',
      enactingBody: 'Staatsrat für Frieden',
      responsibleMinistry: 'Staatssekretariat des Innern und für Staats- und Grenzsicherheit',
      subjects: ['Recht der im öffentlichen Dienst stehenden Personen'],
      pageCount: 5,
      verifiedAt: '2027-01-01',
      dateNote: 'Am Tag nach der Veröffentlichung, dem 2. Januar 2027, in Kraft.',
      summary: 'Leitet die Personalstellen bei der Feststellung der Befähigung, der Probezeit und der Prüfung der Dienstfähigkeit an. Übergangsfälle und Nachweise sind einzeln zu beurteilen.',
      keywords: ['Probezeit', 'Dienstfähigkeit', 'Laufbahnwechsel'],
      relatedNorms: ['landesbeamtengesetz', 'ostdeutsche-fachlaufbahnverordnung', 'anpassung-vorbereitungsdienst-polizeiausbildung', 'fachlaufbahn-vorbereitungsdienstverordnung', 'vwv-beamtenfunktionen'],
    },
  ],
  'StAnzO.|2027|6': [
    {
      slug: 'vwv-besoldung-o',
      shortTitle: 'VwV Besoldung O',
      shortTitleSource: 'official',
      separateShortTitle: true,
      type: 'verwaltungsvorschrift',
      enactingBody: 'Staatsrat für Überfluss',
      responsibleMinistry: 'Staatssekretariat der Finanzen',
      subjects: ['Recht der im öffentlichen Dienst stehenden Personen'],
      pageCount: 5,
      verifiedAt: '2027-01-01',
      dateNote: 'Am Tag nach der Veröffentlichung, dem 2. Januar 2027, in Kraft. Die gesetzlichen Bezugszeiträume ab Jahresbeginn bleiben maßgeblich.',
      summary: 'Legt die Prüfung der Ämterbewertung und die Überleitung in die Besoldungsordnung O fest. Bei Zulagen und Zuschlägen sind Fortzahlung und ausgeschlossene Neubewilligungen zu unterscheiden.',
      keywords: ['Ämterbewertung', 'Besitzstand', 'Sonderzuschläge'],
      relatedNorms: ['ostdeutsches-besoldungsgesetz', 'dienstrechtsneuordnungsgesetz', 'dienstrechtliches-begleitgesetz-2027-2028', 'staatsverfassung-des-freistaates-ostdeutschland', 'ergaenzungsbesoldungsgesetz', 'aenderung-bezuegezustaendigkeit-2027'],
    },
  ],
  'StAnzO.|2027|7': [
    {
      slug: 'vwv-beihilfe-2027',
      shortTitle: 'VwV Beihilfe 2027',
      shortTitleSource: 'official',
      separateShortTitle: true,
      type: 'verwaltungsvorschrift',
      enactingBody: 'Staatsrat für Überfluss',
      responsibleMinistry: 'Staatssekretariat der Finanzen',
      subjects: ['Recht der im öffentlichen Dienst stehenden Personen'],
      pageCount: 5,
      verifiedAt: '2027-01-01',
      dateNote: 'In Kraft ab 2. Januar 2027. Nach Ziffer V Nr. 1 sind am 1. Januar 2027 abgegebene Erklärungen zur Wahl der pauschalen Beihilfe mit ihrem ursprünglichen Eingangsdatum zu übernehmen. Eine erneute Wahl oder ein rückwirkender Wechsel ist ausgeschlossen.',
      summary: 'Erläutert die Wahl und Berechnung der pauschalen Beihilfe, den Wechsel zur neuen Berechnung und die Belastungsgrenzen der individuellen Beihilfe anhand von Beispielen.',
      keywords: ['Beitragsnachweis', 'Belastungsgrenze', 'Wahlerklärung'],
      relatedNorms: ['landesbeamtengesetz', 'ostdeutsche-beihilfeverordnung', 'aenderung-beihilfeverordnung-2027', 'beihilfehinweise-2027', 'klarstellung-beihilfe-besoldungsstufe'],
    },
  ],
  'StAnzO.|2027|8': [
    {
      slug: 'vwv-versorgungsneuordnung',
      shortTitle: 'VwV Versorgungsneuordnung',
      shortTitleSource: 'official',
      separateShortTitle: true,
      type: 'verwaltungsvorschrift',
      enactingBody: 'Staatsrat für Überfluss',
      responsibleMinistry: 'Staatssekretariat der Finanzen',
      subjects: ['Recht der im öffentlichen Dienst stehenden Personen'],
      pageCount: 5,
      verifiedAt: '2027-01-01',
      dateNote: 'Am Tag nach der Veröffentlichung, dem 2. Januar 2027, in Kraft. Die Neufestsetzung für Januar richtet sich nach dem Gesetz vom 14. Dezember 2026.',
      summary: 'Beschreibt die Neufestsetzung der Versorgung von Amts wegen, die Ermittlung maßgeblicher Zeiten und die Prüfung von Altersgeld. Die Bezügestelle berücksichtigt die gesetzlich bestimmten Bezugszeiträume.',
      keywords: ['Ruhegehalt', 'Hinterbliebenenversorgung', 'Altersgeldberechnung'],
      relatedNorms: ['ostdeutsches-beamtenversorgungsgesetz', 'dienstrechtsneuordnungsgesetz', 'aenderung-bezuegezustaendigkeit-2027', 'bezuegehinweise-2027'],
    },
  ],
  'StAnzO.|2027|9': [
    {
      slug: 'vwv-gnadensachen-dienstrecht',
      shortTitle: 'VwV Gnadensachen im Dienstrecht',
      shortTitleSource: 'official',
      separateShortTitle: true,
      type: 'verwaltungsvorschrift',
      enactingBody: 'Staatsrat für Frieden',
      responsibleMinistry: 'Staatssekretariat des Innern und für Staats- und Grenzsicherheit',
      subjects: ['Recht der im öffentlichen Dienst stehenden Personen'],
      pageCount: 3,
      verifiedAt: '2027-01-01',
      dateNote: 'Am Tag nach der Veröffentlichung, dem 2. Januar 2027, in Kraft.',
      summary: 'Bestimmt die Prüfung und Vorlage von Gnadensachen bei Verlust der Beamtenrechte. Die Bearbeitung durch die Dienststelle ist von der Entscheidung über den Einzelfall zu trennen.',
      keywords: ['Verlust der Beamtenrechte', 'Gnadenprüfung'],
      relatedNorms: ['landesbeamtengesetz', 'staatsverfassung-des-freistaates-ostdeutschland'],
    },
  ],
  'StAnzO.|2027|10': [
    {
      slug: 'aenderung-frl-gebundener-mietwohnraum',
      shortTitle: 'Änderung der Förderung gebundenen Wohnraums',
      type: 'aenderungsvorschrift',
      enactingBody: 'Staatsrat für Überfluss',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft',
      subjects: ['Wohnungsbau, Wohnungswesen'],
      pageCount: 5,
      verifiedAt: '2027-01-01',
      dateNote: 'Am Tag nach der Veröffentlichung, dem 2. Januar 2027, in Kraft. Die Gebietsliste gilt für die Förderjahre 2027 und 2028. Ab 2029 zählt der gesonderte Bedarfsnachweis.',
      summary: 'Öffnet die Förderung gebundenen Wohnraums für weitere Gemeinden mit zusätzlichem Bedarf und ordnet die Zuständigkeiten neu. Für die Bedarfsanmeldung 2027 gelten besondere Nachweisfristen.',
      keywords: ['Belegungsbindung', 'Fördergebiet', 'Wohnraumbedarf'],
      relatedNorms: ['saechsische-haushaltsordnung', 'staatsverfassung-des-freistaates-ostdeutschland', 'ostdeutsche-wohnraumversorgungsverordnung', 'vwv-mieterschutz'],
      affectedNorms: ['frl-gebundener-mietwohnraum'],
    },
  ],
  'StAnzO.|2027|11': [
    {
      slug: 'vwv-mieterschutz',
      shortTitle: 'VwV Mieterschutz',
      shortTitleSource: 'official',
      separateShortTitle: true,
      type: 'verwaltungsvorschrift',
      enactingBody: 'Staatsrat für Überfluss',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft',
      subjects: ['Wohnungsbau, Wohnungswesen', 'Strafrecht, Ordnungswidrigkeiten'],
      pageCount: 7,
      verifiedAt: '2027-01-01',
      dateNote: 'Am Tag nach der Veröffentlichung, dem 2. Januar 2027, in Kraft. Die Beurteilung einer Miete richtet sich nach dem für den jeweiligen Vorgang geltenden Recht.',
      summary: 'Trennt die Prüfung zivilrechtlicher Fragen, möglicher Ordnungswidrigkeiten, Wohnungsmängel und Zweckentfremdung. Die erste Anlage hilft bei freiwilligen Hinweisen, die zweite dient der prüfenden Stelle.',
      keywords: ['Mietpreisüberhöhung', 'Mietspiegelpflicht', 'Freiwilliger Hinweis'],
      relatedNorms: ['staatsverfassung-des-freistaates-ostdeutschland', 'verordnung-zur-bestimmung-der-gebiete-mit-mietpreisbegrenzung-bei-mietbeginn', 'verordnung-zur-bestimmung-der-gebiete-mit-mieterhohungsbegrenzung', 'ostdeutsche-kappungsgrenzen-verordnung', 'ostdeutsche-mietpreisbegrenzungsverordnung-2027', 'ostdeutsche-indexmieten-und-kuendigungsschutzverordnung', 'ostdeutsche-mietenstoppverordnung', 'ostdeutsche-erhaltungsgebietsverordnung', 'ostdeutsche-wohnraumversorgungsverordnung', 'aenderung-frl-gebundener-mietwohnraum'],
    },
  ],
  'OGVBl.|2026|119': [
    {
      slug: 'berichtigung-schreibfehler-datumsangaben-2026',
      affectedNorms: [
        'athletenfoerder-und-versorgungsgesetz',
        'besonderes-gesetz-ueber-wohnen-gesundheit-und-pflege',
        'boom-europe-umsetzungsgesetz',
        'einfuehrung-voelkerfreundschaftsgesetz',
        'elftes-gesetz-zur-anderung-des-bestattungsgesetzes',
        'erlass-des-ministerprasidenten-uber-die-zustandigkeit-der-staatsministerien-organisationserlass-05-2026',
        'erstes-gesetz-zur-anderung-des-gesetzes-uber-den-offentlichen-personennahverkehr',
        'fuenftes-gesetz-zur-grossen-staatsreform',
        'gemeingut-wohnen-ubergangsverordnung',
        'gesetz-uber-verkundungen-und-bekanntmachungen',
        'gesetz-ueber-die-einfuehrung-einer-zweitveroeffentlichungspflicht',
        'gesetz-zur-anderung-des-hochschulmedizingesetzes',
        'gesetz-zur-anderung-des-kindertagesbetreuungsgesetzes-zur-ab-1qhf17w',
        'gesetz-zur-einfuehrung-eines-besonderen-gesetzes-ueber-die-oeffentliche-daseinsvorsorge',
        'gesetz-zur-einfuehrung-eines-zinnwald-vergesellschaftungsgesetzes',
        'gesetz-zur-einfuehrung-von-hinweisgebermeldestellen',
        'gesetz-zur-einfuhrung-eines-tariftreueund-vergabegesetzes',
        'gesetz-zur-errichtung-der-interflug',
        'gesetz-zur-veranderung-der-verfassung-zur-anderung-der-verku-437sg5',
        'hochgeschwindigkeitsluftfahrt-standortgesetz',
        'interflug-gesetz',
        'kasernierte-grenzpolizei-errichtungsgesetz',
        'kasernierte-grenzpolizei-gesetz',
        'kindertagesbetreuungsgesetz',
        'mittelstand-und-selbstaendigkeit',
        'ostdeutsche-eisenbahn-neuordnungsgesetz',
        'ostdeutsches-daseinsvorsorgegesetz',
        'ostdeutsches-hochschulgesetz',
        'ostdeutsches-krankenhaussicherungsund-rekommunalisierungsfondsgesetz',
        'ostdeutsches-landesantidiskriminierungsgesetz',
        'ostdeutsches-personennahverkehrsgesetz',
        'ostdeutsches-vergabegesetz',
        'ostdeutsches-verkehrsvergesellschaftungsgesetz',
        'saechsische-gemeindeordnung',
        'saechsisches-bestattungsgesetz',
        'saechsisches-ladenoeffnungsgesetz',
        'selbstaendigenhilfegesetz',
        'sero-verordnung',
        'sportneuordnungsgesetz',
        'verordnung-des-staatsministerium-fur-bildung-und-sportliche-193i80n',
        'viertes-gesetz-zur-anderung-des-ladenoffnungsgesetzes',
        'voelkerfreundschaftsgesetz',
        'volkspolizei-erreichbarkeitsverordnung',
        'zinnwald-vergesellschaftungsgesetz',
      ],
      shortTitle: 'Berichtigung von Schreibfehlern und Datumsangaben',
      type: 'berichtigung',
      pageCount: 4,
      pdfFileName: 'OGVBl. 2026 Nr. 119.pdf',
      verifiedAt: '2026-12-21',
      enactingBody: 'Staatspräsident des Freistaates Ostdeutschland',
      responsibleMinistry: 'Büro des Staatspräsidenten',
      subjects: ['Staatliche Organisation'],
      summary: 'Berichtigt Schreibweisen, Jahreszahlen, die Nummer der SERO-Ausgabe und einzelne Änderungsbefehle in 23 Punkten.',
      effectiveOverride: '2026-12-21',
      dateNote: 'Die amtliche Berichtigung betrifft die ursprünglichen Fassungen und begründet keinen neuen Geltungszeitraum.',
    },
  ],
  'OGVBl.|2026|120': [
    {
      slug: 'berichtigung-verweisungen-fundstellen-2026',
      affectedNorms: [
        'besonderes-gesetz-zur-neuregelung-des-hoheitszeichenrechts',
        'dienstrechtsneuordnungsgesetz',
        'erstes-gesetz-zur-anderung-des-gesetzes-uber-den-offentlichen-personennahverkehr',
        'gesetz-uber-die-feststellung-des-haushaltsplanes-des-freista-cc1hib',
        'gesetz-zur-einfuehrung-von-hinweisgebermeldestellen',
        'hoheitszeichenverordnung',
        'kostenfreie-kindheit-und-soziale-teilhabe',
        'ostdeutsche-bezirksordnung',
        'ostdeutsches-besoldungsgesetz',
        'ostdeutsches-kulturpassgesetz',
        'ostdeutsches-personennahverkehrsgesetz',
        'saechsische-landkreisordnung',
      ],
      shortTitle: 'Berichtigung von Verweisungen und Fundstellen',
      type: 'berichtigung',
      pageCount: 3,
      pdfFileName: 'OGVBl. 2026 Nr. 120.pdf',
      verifiedAt: '2026-12-21',
      enactingBody: 'Staatspräsident des Freistaates Ostdeutschland',
      responsibleMinistry: 'Büro des Staatspräsidenten',
      subjects: ['Staatliche Organisation'],
      summary: 'Stellt Verweisungen und Fundstellen unter anderem im Nahverkehrs-, Kommunal-, Hoheitszeichen- und Dienstrecht in neun Punkten richtig.',
      effectiveOverride: '2026-12-21',
      dateNote: 'Die amtliche Berichtigung betrifft die ursprünglichen Fassungen und begründet keinen neuen Geltungszeitraum.',
    },
  ],
  'OGVBl.|2026|121': [
    {
      slug: 'bekanntmachung-grenzraumabkommen-polen',
      shortTitle: 'Inkrafttreten des Grenzraumabkommens mit Polen',
      type: 'bekanntmachung',
      pageCount: 2,
      pdfFileName: 'OGVBl. 2026 Nr. 121.pdf',
      verifiedAt: '2026-12-21',
      enactingBody: 'Staatspräsident des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat für Völkerfreundschaft und Nachbarschaftspolitik',
      subjects: ['Staatsverträge, Abkommen, Durchführung völkerrechtlicher und zwischenstaatlicher Vereinbarungen, Auslandsbeziehungen'],
      summary: 'Gibt den Austausch der Notifikationen am 24. März 2026 und das Inkrafttreten des Grenzraumabkommens mit Polen am 1. Mai 2026 bekannt.',
      effectiveOverride: '2026-12-21',
      relatedNorms: ['gesetz-zum-abkommen-zwischen-dem-freistaat-ostdeutschland-un-1ns7c2k', 'zwischen-dem-freistaat-ostdeutschland-und-der-republik-polen-1p4h4x1'],
      dateNote: 'Bekanntmachung nach Artikel 2 Absatz 2 des Zustimmungsgesetzes vom 23. März 2026. Das Abkommen gilt bereits seit dem 1. Mai 2026.',
      statusOverride: 'one-time-act',
    },
  ],
  'OGVBl.|2026|122': [
    {
      slug: 'bekanntmachung-grenzraumabkommen-tschechien',
      shortTitle: 'Inkrafttreten des Grenzraumabkommens mit Tschechien',
      type: 'bekanntmachung',
      pageCount: 2,
      pdfFileName: 'OGVBl. 2026 Nr. 122.pdf',
      verifiedAt: '2026-12-21',
      enactingBody: 'Staatspräsident des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat für Völkerfreundschaft und Nachbarschaftspolitik',
      subjects: ['Staatsverträge, Abkommen, Durchführung völkerrechtlicher und zwischenstaatlicher Vereinbarungen, Auslandsbeziehungen'],
      summary: 'Gibt den Austausch der Notifikationen am 24. März 2026 und das Inkrafttreten des Grenzraumabkommens mit Tschechien am 1. Mai 2026 bekannt.',
      effectiveOverride: '2026-12-21',
      relatedNorms: ['gesetz-zum-abkommen-zwischen-dem-freistaat-ostdeutschland-un-xqa95o', 'zwischen-dem-freistaat-ostdeutschland-und-der-tschechischen-nmd9np'],
      dateNote: 'Bekanntmachung nach Artikel 2 Absatz 2 des Zustimmungsgesetzes vom 23. März 2026. Das Abkommen gilt bereits seit dem 1. Mai 2026.',
      statusOverride: 'one-time-act',
    },
  ],
  'OGVBl.|2026|123': [
    {
      slug: 'haushaltsgesetz-2027-2028',
      shortTitle: 'Haushaltsgesetz 2027/2028',
      type: 'gesetz',
      pageCount: 18,
      pdfFileName: 'OGVBl. 2026 Nr. 123.pdf',
      verifiedAt: '2026-12-21',
      enactingBody: 'Volkskammer des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat der Finanzen',
      subjects: ['Haushaltwesen, Rechnungshof'],
      summary: 'Stellt den Haushaltsplan für beide Jahre fest und regelt Kreditaufnahme, Stellen, Haushaltsvollzug und Verpflichtungsermächtigungen. Die gesonderte Beilage enthält den Gesamtplan, zwanzig Einzelpläne und neun Anlagen.',
      effectiveOverride: '2027-01-01',
      abbr: 'HG 2027/2028',
      relatedNorms: ['haushaltsbegleitgesetz-2027-2028', 'ruecklagen-und-fondsneuordnungsgesetz', 'gesellschafts-und-wirtschaftsplangesetz-2027-2031', 'dienstrechtliches-begleitgesetz-2027-2028', 'saechsische-haushaltsordnung'],
      dateNote: 'Am 21. Dezember 2026 beschlossen und verkündet. Nach § 16 gilt das Gesetz ab 1. Januar 2027.',
    },
  ],
  'OGVBl.|2026|124': [
    {
      slug: 'haushaltsbegleitgesetz-2027-2028',
      shortTitle: 'Haushaltsbegleitgesetz 2027/2028',
      type: 'aenderungsvorschrift',
      pageCount: 15,
      pdfFileName: 'OGVBl. 2026 Nr. 124.pdf',
      verifiedAt: '2026-12-21',
      enactingBody: 'Volkskammer des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat der Finanzen',
      subjects: ['Haushaltwesen, Rechnungshof', 'Finanzverwaltung, Finanzausgleich'],
      summary: 'Regelt die Durchführung des Doppelhaushalts und den Finanzausgleich. Ändert die Kreditregeln und führt die Bezirksfinanzierung ein.',
      effectiveOverride: '2026-12-22',
      abbr: 'HBG 2027/2028',
      relatedNorms: ['haushaltsgesetz-2027-2028', 'bezirksfinanzausgleichsverordnung'],
      affectedNorms: ['saechsische-haushaltsordnung', 'finanzausgleichsgesetz'],
    },
    {
      slug: 'haushaltsdurchfuehrungsgesetz-2027-2028',
      shortTitle: 'Haushaltsdurchführungsgesetz 2027/2028',
      type: 'gesetz',
      pageCount: 15,
      pdfFileName: 'OGVBl. 2026 Nr. 124.pdf',
      verifiedAt: '2026-12-21',
      enactingBody: 'Volkskammer des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat der Finanzen',
      subjects: ['Haushaltwesen, Rechnungshof'],
      summary: 'Regelt Projektfinanzierung, Prüfungen, gemeinsame Verpflegungsbeschaffung, investive Programme und die Abrechnung für Berlin.',
      effectiveOverride: '2026-12-22',
      relatedNorms: ['haushaltsgesetz-2027-2028'],
      shortTitleSource: 'official',
      separateShortTitle: true,
      startPage: '2',
      pages: '2–5',
      expiryDate: '2028-12-31',
    },
    {
      slug: 'finanzausgleichsmassengesetz-2027-2028',
      shortTitle: 'Finanzausgleichsmassengesetz 2027/2028',
      type: 'gesetz',
      pageCount: 15,
      pdfFileName: 'OGVBl. 2026 Nr. 124.pdf',
      verifiedAt: '2026-12-21',
      enactingBody: 'Volkskammer des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat der Finanzen',
      subjects: ['Finanzverwaltung, Finanzausgleich', 'Kommunalrecht'],
      summary: 'Legt die kommunalen Finanzausgleichsmassen fest. Die Bezirksschlüsselmasse und der Ausgleich für übertragene Aufgaben der Bezirke stehen daneben.',
      effectiveOverride: '2026-12-22',
      abbr: 'FAMG 2027/2028',
      relatedNorms: ['finanzausgleichsgesetz', 'bezirksfinanzausgleichsverordnung'],
      startPage: '5',
      pages: '5–6',
    },
  ],
  'OGVBl.|2026|125': [
    {
      slug: 'ruecklagen-und-fondsneuordnungsgesetz',
      shortTitle: 'Rücklagen- und Fondsneuordnungsgesetz',
      type: 'aenderungsvorschrift',
      pageCount: 23,
      pdfFileName: 'OGVBl. 2026 Nr. 125.pdf',
      verifiedAt: '2026-12-21',
      enactingBody: 'Volkskammer des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat der Finanzen',
      subjects: ['Haushaltwesen, Rechnungshof'],
      summary: 'Ordnet Rücklagen und Versorgungsvermögen neu. Ändert zwei Fondsgesetze und die Haushaltsordnung und hebt die Grundlagen der bisherigen Anstalt Generationenfonds auf.',
      effectiveOverride: '2027-01-01',
      abbr: 'RFNG',
      keywords: ['Rücklagenneuordnung', 'Fondsneuordnung'],
      relatedNorms: ['haushaltsgesetz-2027-2028', 'versorgungspauschalenverordnung'],
      dateNote: 'Beide in Artikel 6 genannten Gesetze wurden am 21. Dezember 2026 verkündet. Daraus allein folgen weder Freigabe noch Entnahme oder Erstattung.',
      affectedNorms: [
        'versorgungsfondsgesetz-ost',
        'generationenfondsgesetz-ost',
        'saechsische-haushaltsordnung',
        'ostdeutsches-generationenfondsgesetz',
        'verordnung-des-ostdeutschen-staatsministeriums-der-finanzen-ueber-die-zufuehrungen-an-den',
      ],
    },
    {
      slug: 'ruecklagenverwendungsgesetz',
      shortTitle: 'Rücklagenverwendungsgesetz',
      type: 'gesetz',
      pageCount: 23,
      pdfFileName: 'OGVBl. 2026 Nr. 125.pdf',
      verifiedAt: '2026-12-21',
      enactingBody: 'Volkskammer des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat der Finanzen',
      subjects: ['Haushaltwesen, Rechnungshof'],
      summary: 'Regelt Zuordnung, Nachweis und zweckgebundene Verwendung übergeleiteter Rücklagen. Das Register und der Verwendungsplan sind Bestandteile des Gesetzes. Die Höchstbeträge bestätigen keinen Bestand.',
      effectiveOverride: '2027-01-01',
      abbr: 'RüVG',
      relatedNorms: ['haushaltsgesetz-2027-2028', 'versorgungsfondsgesetz-ost', 'generationenfondsgesetz-ost'],
      dateNote: 'Die Anlagen beginnen auf den Seiten 10 und 19. Freigaben nach § 5 sind bis zum 31. Dezember 2028 zulässig.',
      startPage: '2',
      pages: '2–5, 10–23',
    },
  ],
  'OGVBl.|2026|126': [
    {
      slug: 'gesellschafts-und-wirtschaftsplangesetz-2027-2031',
      shortTitle: 'Gesellschafts- und Wirtschaftsplangesetz 2027–2031',
      type: 'gesetz',
      pageCount: 45,
      pdfFileName: 'OGVBl. 2026 Nr. 126.pdf',
      verifiedAt: '2026-12-21',
      enactingBody: 'Volkskammer des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat der Finanzen',
      subjects: ['Haushaltwesen, Rechnungshof'],
      summary: 'Unterscheidet verbindliche Planaufträge und Zielkennzahlen von priorisierten Investitionsvorhaben, Prüfaufträgen, Orientierungen und nachrichtlichen Angaben. Die Zahlen in Anlagen 3 und 4 ermächtigen nicht zu Ausgaben.',
      effectiveOverride: '2026-12-22',
      abbr: 'GWPlG 2027–2031',
      relatedNorms: ['haushaltsgesetz-2027-2028', 'wirtschaftsplanungs-und-gemeinwirtschaftsgesetz'],
      dateNote: 'Anlagen 1 bis 4 ab Seite 5, 23, 32 und 39. Die Staatsplankommission stellt Ausgangswerte bis 30. Juni 2027 fest. Der erste Bericht betrifft 2027.',
    },
  ],
  'OGVBl.|2026|127': [
    {
      slug: 'bezirksfinanzausgleichsverordnung',
      shortTitle: 'Bezirksfinanzausgleichsverordnung',
      type: 'verordnung',
      pageCount: 4,
      pdfFileName: 'OGVBl. 2026 Nr. 127.pdf',
      verifiedAt: '2026-12-21',
      enactingBody: 'Staatsrat für Überfluss',
      responsibleMinistry: 'Staatssekretariat der Finanzen',
      subjects: ['Finanzverwaltung, Finanzausgleich', 'Kommunalrecht'],
      summary: 'Bestimmt den Verteilungsschlüssel für allgemeine Zuweisungen, Nachweise für übertragene Aufgaben, Stellungnahmen, Festsetzung und monatliche Zahlung an die Bezirke.',
      effectiveOverride: '2026-12-23',
      abbr: 'BzFAGVO',
      relatedNorms: ['finanzausgleichsgesetz', 'haushaltsbegleitgesetz-2027-2028', 'finanzausgleichsmassengesetz-2027-2028'],
      dateNote: '§ 4 bestimmt den zweiten Tag nach der Verkündung. Die Meldefrist für 2027 endet frühestens einen Monat nach Inkrafttreten. Rechtsgrundlage sind §§ 22d und 22e des Finanzausgleichsgesetzes in der ab 22. Dezember geltenden Fassung.',
    },
  ],
  'OGVBl.|2026|128': [
    {
      slug: 'dienstrechtliches-begleitgesetz-2027-2028',
      shortTitle: 'Dienstrechtliches Begleitgesetz 2027/2028',
      type: 'aenderungsvorschrift',
      pageCount: 7,
      pdfFileName: 'OGVBl. 2026 Nr. 128.pdf',
      verifiedAt: '2026-12-21',
      enactingBody: 'Volkskammer des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat der Finanzen',
      subjects: ['Recht der im öffentlichen Dienst stehenden Personen'],
      summary: 'Führt die ergänzende Besoldung ein, ändert Anwärterbezüge und Beamtenrecht und regelt Altansprüche nach der Aufhebung der Jubiläumszuwendungsverordnung.',
      effectiveOverride: '2026-12-22',
      abbr: 'DBG 2027/2028',
      relatedNorms: ['haushaltsgesetz-2027-2028', 'dienstrechtsneuordnungsgesetz'],
      dateNote: 'Artikel 3 und 4 gelten ab 22. Dezember 2026, Artikel 1 und 2 ab 1. Januar 2027. Die Umnummerierung in § 27 des Beamtengesetzes wirkt erst im Januar. Die Abwicklung von Altansprüchen bleibt vorbehalten.',
      affectedNorms: ['ostdeutsches-besoldungsgesetz', 'landesbeamtengesetz', 'ostdeutsche-jubilaeumszuwendungsverordnung'],
      sourceNotes: [{
        label: 'Übergang zum neuen Dienstrecht',
        text: 'Artikel 3 Nummer 2 nennt die Absatznummern des § 27, die erst ab 1. Januar 2027 gelten. Artikel 4 hebt die Verordnung bereits am 22. Dezember auf und verweist zugleich auf eine am 31. Dezember geltende Fassung. Die Regelungen über Abwicklung und entstandene Ansprüche bleiben im Wortlaut erhalten.',
      }],
    },
    {
      slug: 'ergaenzungsbesoldungsgesetz',
      shortTitle: 'Ergänzungsbesoldungsgesetz',
      type: 'gesetz',
      pageCount: 7,
      pdfFileName: 'OGVBl. 2026 Nr. 128.pdf',
      verifiedAt: '2026-12-21',
      enactingBody: 'Volkskammer des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat der Finanzen',
      subjects: ['Recht der im öffentlichen Dienst stehenden Personen'],
      summary: 'Regelt Anspruch, Mindestbetrag, Vergleichsbezüge, Berechnung und Abrechnung der ergänzenden Besoldung in der Besoldungsordnung O sowie die Überprüfung der Besoldung.',
      effectiveOverride: '2027-01-01',
      abbr: 'ErgBesG',
      relatedNorms: ['ostdeutsches-besoldungsgesetz'],
      startPage: '2',
      pages: '2–6',
    },
  ],
  'StAnzO.|2026|88': [
    {
      slug: 'staatsprotokollordnung',
      shortTitle: 'Staatsprotokollordnung',
      type: 'bekanntmachung',
      pageCount: 9,
      pdfFileName: 'StAnzO. 2026 Nr. 88.pdf',
      verifiedAt: '2026-12-21',
      enactingBody: 'Staatspräsident des Freistaates Ostdeutschland',
      responsibleMinistry: 'Büro des Staatspräsidenten',
      subjects: ['Staatliche Organisation', 'Sicherheitsrecht und Polizeirecht'],
      summary: 'Die als Anlage bekannt gemachte Ordnung regelt Staatsehren, zeremonielle Anlässe, Ehrenformationen und die Zuständigkeit für das staatliche Protokoll.',
      effectiveOverride: '2026-12-22',
      relatedNorms: ['vwv-ehren-und-musikdienst', 'volkspolizeiorganisationsgesetz', 'aenderung-volkspolizeiorganisationsgesetz', 'einfuehrungsplan-ehrenkompanie-staatsmusikkorps', 'ehren-und-musikdienstverordnung'],
      dateNote: '§§ 3 bis 6 und 24 gelten ab 22. Dezember 2026 nur zur Vorbereitung. Im Übrigen gilt die Regelung ab 1. März 2027, wenn die Ehren- und Musikdienstverordnung nach § 6 in Kraft tritt (OGVBl. 2027 Nr. 6 S. 4). Ein vorzeitiger regulärer Dienst ist damit nicht zugelassen.',
      shortTitleSource: 'official',
      separateShortTitle: true,
      keywords: ['StPrO'],
      sourceNotes: [{
        label: 'Vorbereitung und regulärer Dienst',
        text: '§§ 3 bis 6 und 24 gelten ab 22. Dezember 2026 nur zur Vorbereitung. Im Übrigen gilt die Regelung ab 1. März 2027, wenn die Ehren- und Musikdienstverordnung nach § 6 in Kraft tritt (OGVBl. 2027 Nr. 6 S. 4). Ein vorzeitiger regulärer Dienst ist damit nicht zugelassen.',
      }],
    },
  ],
  'StAnzO.|2026|89': [
    {
      slug: 'vwv-ehren-und-musikdienst',
      shortTitle: 'VwV Ehren- und Musikdienst',
      type: 'verwaltungsvorschrift',
      pageCount: 10,
      pdfFileName: 'StAnzO. 2026 Nr. 89.pdf',
      verifiedAt: '2026-12-21',
      enactingBody: 'Staatsrat für Frieden',
      responsibleMinistry: 'Staatssekretariat des Innern und für Staats- und Grenzsicherheit',
      subjects: ['Sicherheitsrecht und Polizeirecht', 'Staatliche Organisation'],
      summary: 'Regelt Dienstplanung, Personal, Ausbildung, Durchführung und Ausstattung. Sechs Anlagen konkretisieren den Ehren- und Musikdienst der Bereitschaftspolizei.',
      effectiveOverride: '2026-12-22',
      relatedNorms: ['staatsprotokollordnung', 'volkspolizeiorganisationsgesetz', 'aenderung-volkspolizeiorganisationsgesetz', 'einfuehrungsplan-ehrenkompanie-staatsmusikkorps', 'ehren-und-musikdienstverordnung'],
      dateNote: 'Abschnitte I bis III und V, Abschnitt IV Nummer 1 und die Bestimmungen der Anlagen über Ausbildung, Ausstattung und Proben gelten ab 22. Dezember 2026 nur zur Vorbereitung. Im Übrigen gilt die Regelung ab 1. März 2027, wenn die Ehren- und Musikdienstverordnung nach § 6 in Kraft tritt (OGVBl. 2027 Nr. 6 S. 4). Ein vorzeitiger regulärer Dienst ist damit nicht zugelassen.',
      shortTitleSource: 'official',
      separateShortTitle: true,
      keywords: ['Staatsmusikkorps'],
      sourceNotes: [{
        label: 'Vorbereitung und regulärer Dienst',
        text: 'Abschnitte I bis III und V, Abschnitt IV Nummer 1 und die Bestimmungen der Anlagen über Ausbildung, Ausstattung und Proben gelten ab 22. Dezember 2026 nur zur Vorbereitung. Im Übrigen gilt die Regelung ab 1. März 2027, wenn die Ehren- und Musikdienstverordnung nach § 6 in Kraft tritt (OGVBl. 2027 Nr. 6 S. 4). Ein vorzeitiger regulärer Dienst ist damit nicht zugelassen.',
      }],
    },
  ],
  'StAnzO.|2026|90': [
    {
      slug: 'sammelgnadenerweis-weihnachten-2026',
      shortTitle: 'Sammelgnadenerweis zu Weihnachten 2026',
      type: 'verwaltungsvorschrift',
      pageCount: 5,
      verifiedAt: '2026-12-21',
      enactingBody: 'Staatsrat des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat für Rechtsstaatlichkeit und Justiz',
      subjects: ['Strafrecht, Ordnungswidrigkeiten', 'Gerichtsverfahren'],
      summary: 'Die Behörden prüfen jeden Fall von Amts wegen. Bei Freiheits- und Jugendstrafen bis drei Jahre sind bis zu 39 Tage Erlass möglich, wenn die reguläre Entlassung zwischen dem 24. Dezember 2026 und dem 31. Januar 2027 liegt und mindestens ein Drittel verbüßt ist. Bei Geldstrafen gilt je Person der Gegenwert von bis zu 90 Tagen Ersatzfreiheitsstrafe ohne Mindesthaftzeit. Vor Haftantritt muss die Vollstreckung am 21. Dezember bereits angeordnet und die Zahlung auch in zumutbaren Raten nachweislich unmöglich sein. Bestimmte Taten und konkrete erhebliche Gefahren für Dritte schließen eine Begnadigung aus.',
      relatedNorms: ['erlass-sammelgnadenerweis-weihnachten-2026', 'staatsverfassung-des-freistaates-ostdeutschland'],
      dateNote: 'Der Beschluss gilt seit seiner Bekanntmachung am 21. Dezember 2026. Nur die Übertragung der Entscheidungsbefugnis auf die Staatsrätin für Liebe endet mit Ablauf des 31. Januar 2027. Bereits erteilte Gnadenerweise bleiben wirksam.',
      keywords: ['Weihnachtsamnestie', 'Weihnachtsgnadenerweis', 'Begnadigung', 'Strafrest', 'Ersatzfreiheitsstrafe', 'Amnestie', 'gelbextremistisch'],
    },
  ],
  'StAnzO.|2026|91': [
    {
      slug: 'erlass-sammelgnadenerweis-weihnachten-2026',
      shortTitle: 'Durchführung des Sammelgnadenerweises zu Weihnachten 2026',
      type: 'verwaltungsvorschrift',
      pageCount: 5,
      verifiedAt: '2026-12-21',
      enactingBody: 'Staatsrätin für Liebe',
      responsibleMinistry: 'Staatssekretariat für Rechtsstaatlichkeit und Justiz',
      subjects: ['Strafrecht, Ordnungswidrigkeiten', 'Gerichtsverfahren'],
      summary: 'Anstalten und Staatsanwaltschaften ermitteln die Fälle ohne Antrag. Sie prüfen Strafzeiten, Zahlungsfähigkeit, Ausschlussgründe für jede Tat und den Schutz Verletzter. Die Prüfung hält die Vollstreckung nicht an. Die Staatsrätin für Liebe entscheidet schriftlich im Einzelfall. Vor der Entlassung kontrollieren zwei Bedienstete die Voraussetzungen unabhängig voneinander. Einverständnis, Entlassungsanordnung, Unterkunft, Versorgung und Heimreise müssen gesichert sein.',
      effectiveOverride: '2026-12-21',
      relatedNorms: ['sammelgnadenerweis-weihnachten-2026'],
      keywords: ['Weihnachtsamnestie', 'Entlassungshilfe', 'Strafvollstreckung', 'Opferschutz', 'Amnestie', 'Weihnachtsgnadenerweis', 'gelbextremistisch'],
    },
  ],
  'StAnzO.|2026|92': [
    {
      slug: 'einfuehrungsplan-ehrenkompanie-staatsmusikkorps',
      shortTitle: 'Einführungsplan für die Wachablösung in Dresden',
      type: 'bekanntmachung',
      pageCount: 3,
      verifiedAt: '2026-12-22',
      enactingBody: 'Staatspräsident des Freistaates Ostdeutschland',
      responsibleMinistry: 'Büro des Staatspräsidenten',
      subjects: ['Staatliche Organisation', 'Sicherheitsrecht und Polizeirecht'],
      summary: 'Der Plan sieht die Indienststellung am 18. März 2027 und die erste Wachablösung am 20. März jeweils um 12 Uhr vor. Ab 3. Juli ist am ersten Samstag jedes Monats ein Großer Wachaufzug mit Platzkonzert vorgesehen. Der Zutritt ist kostenlos und ohne Anmeldung möglich.',
      effectiveOverride: '2026-12-22',
      dateNote: 'Der Plan ist seit 22. Dezember 2026 bekannt. Die Ehren- und Musikdienstverordnung tritt am 1. März 2027 in Kraft (OGVBl. 2027 Nr. 6 S. 4). Die jeweilige Stufenfreigabe ist zusätzlich erforderlich. Bis dahin bleibt die zuletzt freigegebene Form bestehen.',
      relatedNorms: ['staatsprotokollordnung', 'vwv-ehren-und-musikdienst', 'ehren-und-musikdienstverordnung'],
      keywords: ['Ehrenposten', 'Platzkonzert', 'Großer Zapfenstreich', 'Staatsehren'],
    },
  ],
  'StAnzO.|2026|93': [
    {
      slug: 'berichtigung-staatsanzeiger-2026',
      shortTitle: 'Berichtigung von 16 Staatsanzeigerausgaben',
      type: 'berichtigung',
      pageCount: 3,
      verifiedAt: '2026-12-22',
      enactingBody: 'Staatspräsident des Freistaates Ostdeutschland',
      responsibleMinistry: 'Büro des Staatspräsidenten',
      subjects: ['Staatliche Organisation'],
      summary: 'Berichtigt in 14 Ziffern unter anderem Amtsbezeichnungen, Fundstellen, Vertragsmuster und die Überschrift einer Anlage der Bezügehinweise. Die ursprünglichen Geltungszeiten bleiben bestehen.',
      effectiveOverride: '2026-12-22',
      dateNote: 'Die Berichtigung vom 22. Dezember 2026 stellt den Wortlaut der jeweiligen Ausgangsfassung richtig.',
      affectedNorms: [
        'forderrichtlinie-des-staatsministeriums-fur-soziale-und-gesu-17lqyb5',
        'vwv-vergesellschaftungswert',
        'bekanntmachung-eines-vereinsverbots-gemass-3-des-vereinsgesetzes-verbot-der-vereinigung-elblandrevolte',
        'bekanntmachung-eines-vereinsverbots-gemass-3-des-vereinsgesetzes-verbot-der-vereinigung-jagertruppe-berlin-bra',
        'verwaltungsvorschrift-der-staatsregierung-des-freistaates-ostdeutschland-uber-die-aussetzung-und-beendigung-la',
        'verwaltungsvorschrift-der-staatsregierung-des-freistaates-ostdeutschland-uber-den-einsatz-von-stroboskoplicht',
        'verwaltungsvorschrift-des-staatsministeriums-fur-volksbildung-und-wissenschaft-zur-anderung-der-vwv-stundentaf',
        'vwv-ethik-religion-und-weltanschauung',
        'vwv-eos-abitur',
        'aendvwv-radfahrausbildung-2026',
        'bekanntmachung-bestellung-gruendungsvorstand-interflug',
        'vwv-sysgastvergg',
        'foerderrichtlinie-meisterkredit',
        'bekanntmachung-verfahren-mittelstandsfoerderung',
        'hinweise-dienstrechtsneuordnung',
        'bezuegehinweise-2027',
      ],
      keywords: ['Schreibfehler', 'Interflug', 'Meisterkredit', 'Radfahrausbildung', 'Stundentafeln'],
    },
  ],
  'StAnzO.|2026|94': [
    {
      slug: 'klarstellung-gruendungsauftrag-ho-gastronomie',
      shortTitle: 'Klarstellung zum Auftrag der HO Gastronomie',
      type: 'bekanntmachung',
      pageCount: 2,
      verifiedAt: '2026-12-22',
      enactingBody: 'Staatsrat für Überfluss',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft',
      subjects: ['Gewerbe- und Berufsrecht', 'Haushaltwesen, Rechnungshof'],
      summary: 'Fresswürfel soll alle Bezirke versorgen. Eine feste Zahl von Betriebsstätten je Bezirk ist nicht vorgegeben. Registergericht, Registernummer und Anschrift in den Mustern sind Ausfüllbeispiele. Sie belegen weder eine Eintragung noch die Vertretung der Gesellschaften.',
      effectiveOverride: '2026-12-22',
      dateNote: 'Die Klarstellung vom 22. Dezember 2026 erläutert den Gründungsauftrag und die Verwendung der Muster vom 16. Dezember.',
      relatedNorms: ['bekanntmachung-gruendung-ho-gastronomie', 'ho-bewirtschaftungserlass', 'frl-ho-gastronomie', 'franchiseordnung-fresswuerfel'],
      keywords: ['Fresswürfel', 'Systemgastronomie', 'Handelsregister', 'Musterverträge'],
    },
  ],
  'StAnzO.|2026|95': [
    {
      slug: 'klarstellung-beihilfe-besoldungsstufe',
      shortTitle: 'Beihilfegrenze und Stufenfeststellung ab 2027',
      type: 'bekanntmachung',
      pageCount: 2,
      verifiedAt: '2026-12-22',
      enactingBody: 'Staatsrat für Überfluss',
      responsibleMinistry: 'Staatssekretariat der Finanzen',
      subjects: ['Recht der im öffentlichen Dienst stehenden Personen', 'Krankenkassen, Unfallfürsorge'],
      summary: 'Für beihilfeberechtigte Versorgungsempfänger:innen einschließlich Hinterbliebener mit Versorgungsbezügen liegt die jährliche Grenze bei 1,5 Prozent der Bruttoversorgungsbezüge. Für aktive Beamt:innen gelten 2 Prozent der Bruttodienstbezüge. In der Besoldungsordnung A zählt die am 31. Dezember 2026 rechtmäßig erreichte Stufe. Alle späteren zeitabhängigen Aufstiege entfallen.',
      effectiveOverride: '2027-01-01',
      dateNote: 'Bekannt gemacht am 22. Dezember 2026 für die Anwendung der Hinweise ab dem 1. Januar 2027.',
      relatedNorms: ['beihilfehinweise-2027', 'bezuegehinweise-2027', 'landesbeamtengesetz', 'ostdeutsches-besoldungsgesetz'],
      keywords: ['Hinterbliebene', 'Eigenanteil', 'Stufenaufstieg', 'Versorgungsbezüge'],
    },
  ],
  'StAnzO.|2026|96': [
    {
      slug: 'aenderung-bekanntmachung-teilhabepass-ost',
      shortTitle: 'Änderung der Hinweise zum Teilhabepass',
      type: 'aenderungsvorschrift',
      pageCount: 2,
      verifiedAt: '2026-12-22',
      enactingBody: 'Staatsrätin für Liebe',
      responsibleMinistry: 'Staatssekretariat für Gesundheits- und Sozialwesen',
      subjects: ['Allgemeines zum Sozialwesen', 'Jugendhilfe', 'Sport'],
      summary: 'Die durch Rechtsverordnung nach § 9 des Kulturpassgesetzes bestimmte Behörde prüft den Anspruch von Amts wegen. Die Änderung regelt die Fristen für Familienservicestellen und Jugendorte und verweist auf die Voraussetzungen für die Heranziehung bestehender Beratungsstellen.',
      effectiveOverride: '2027-01-01',
      dateNote: 'Die am 22. Dezember 2026 bekannt gemachten Änderungen sind beide ab 1. Januar 2027 anzuwenden.',
      affectedNorms: ['bekanntmachung-teilhabepass-ost'],
      relatedNorms: ['ostdeutsches-kulturpassgesetz', 'ostdeutsches-teilhabegesetz'],
      keywords: ['Kulturpass', 'Familienservicestellen', 'Beratungsstellen', 'Jugendorte'],
    },
  ],
  'StAnzO.|2026|97': [
    {
      slug: 'aenderung-abrechnungsmuster-verkehrsverbund',
      shortTitle: 'Änderung der Abrechnungsmuster des Verkehrsverbundes',
      type: 'aenderungsvorschrift',
      pageCount: 2,
      verifiedAt: '2026-12-22',
      enactingBody: 'Staatssekretariat für Mobilität und regionale Entwicklung',
      responsibleMinistry: 'Staatssekretariat für Mobilität und regionale Entwicklung',
      subjects: ['Verkehr', 'Finanzverwaltung, Finanzausgleich'],
      summary: 'Zur Jahresabrechnung gehören die Abrechnungen, Verteilungsschlüssel, die Berechnung der Grundumlage sowie eine Übersicht über Abschläge und offene Erstattungen Dritter. Zusätzliche Jahresnachweise der Verkehrsunternehmen entfallen.',
      effectiveOverride: '2027-01-01',
      dateNote: 'Am 22. Dezember 2026 im Einvernehmen mit dem Staatssekretariat der Finanzen bekannt gemacht. Die Änderung gilt ab 1. Januar 2027. Die vollständige Abrechnung für 2027 bleibt bis 30. Juni 2028 vorzulegen.',
      affectedNorms: ['bekanntmachung-abrechnungsmuster-verkehrsverbund'],
      relatedNorms: ['ostticket-ausgleichsverordnung'],
      keywords: ['Ostticket', 'OVV', 'Grundumlage', 'Jahresnachweise'],
    },
  ],
  'StAnzO.|2026|99': [
    {
      slug: 'anordnung-sonderbeflaggung-kuba',
      shortTitle: 'Sonderbeflaggung für Kuba',
      type: 'verwaltungsvorschrift',
      enactingBody: 'Staatsrat für Frieden',
      responsibleMinistry: 'Staatssekretariat des Innern und für Staats- und Grenzsicherheit',
      subjects: ['Staatliche Organisation'],
      pageCount: 3,
      verifiedAt: '2026-12-28',
      effectiveOverride: '2026-12-28',
      keywords: ['Flagge der Republik Kuba', 'Flaggentage', 'Bundesflagge', 'Dienstgebäude', 'Tagesanbruch'],
      summary: 'Vom 29. Dezember 2026 bis einschließlich 29. Januar 2027 ist an den Dienstgebäuden des Staatsrates und des Büros des Staatspräsidenten zusätzlich die Flagge der Republik Kuba zu setzen. Sie steht vor der Bundesflagge. Die ständige Beflaggung bleibt bestehen. Trauerbeflaggung ist nicht angeordnet.',
      relatedNorms: ['hoheitszeichenverordnung', 'besonderes-gesetz-zur-neuregelung-des-hoheitszeichenrechts', 'ostdeutsches-hoheitszeichengesetz', 'ostdeutsche-hoheitszeichenverordnung', 'bekanntmachung-beflaggung-2027'],
    },
  ],
  'StAnzO.|2026|100': [
    {
      slug: 'vwv-ruecklagenfreigabe',
      shortTitle: 'VwV Rücklagenfreigabe',
      shortTitleSource: 'official',
      type: 'verwaltungsvorschrift',
      enactingBody: 'Staatssekretariat der Finanzen',
      responsibleMinistry: 'Staatssekretariat der Finanzen',
      subjects: ['Haushaltwesen, Rechnungshof', 'Finanzverwaltung, Finanzausgleich'],
      pageCount: 3,
      verifiedAt: '2026-12-31',
      effectiveOverride: '2027-01-01',
      dateNote: 'Nummer 6 knüpft den Beginn an den Tag nach der Veröffentlichung und an das Rücklagen- und Fondsneuordnungsgesetz. Dieses und das für die Freigabe erforderliche Haushaltsgesetz wurden am 21. Dezember 2026 verkündet.',
      summary: 'Regelt, wie die Ressorts den verbleibenden Rest einer Rücklage und eine zweckgleiche Verwendung nachweisen. Die Finanzverwaltung prüft die Anträge, führt das Freigabeverzeichnis und berichtet dem Haushalts- und Finanzausschuss.',
      keywords: ['Verwendungsplan', 'Freigabeverzeichnis', 'Sondervermögen'],
      relatedNorms: ['ruecklagenverwendungsgesetz', 'ruecklagen-und-fondsneuordnungsgesetz', 'saechsische-haushaltsordnung', 'haushaltsgesetz-2027-2028'],
    },
  ],
  'StAnzO.|2026|101': [
    {
      slug: 'vwv-haushaltsvollzug-2027-2028',
      shortTitle: 'VwV Haushaltsvollzug 2027/2028',
      shortTitleSource: 'official',
      type: 'verwaltungsvorschrift',
      enactingBody: 'Staatssekretariat der Finanzen',
      responsibleMinistry: 'Staatssekretariat der Finanzen',
      subjects: ['Haushaltwesen, Rechnungshof', 'Finanzverwaltung, Finanzausgleich'],
      pageCount: 3,
      verifiedAt: '2026-12-31',
      effectiveOverride: '2027-01-01',
      dateNote: 'Nach Nummer 7 gilt die Vorschrift ab dem Tag nach ihrer Veröffentlichung. Das Haushaltsgesetz 2027/2028 wurde bereits am 21. Dezember 2026 verkündet.',
      summary: 'Regelt den Einsatz der Personalverstärkung, die Freigabe gesperrter Ansätze und den Nachweis zweckgebundener Einnahmen. Für unvorhergesehene und unabweisbare Ausgaben legt sie das Verfahren der Zustimmung und Unterrichtung fest.',
      keywords: ['Personalverstärkung', 'Haushaltssperre', 'Programmreserven'],
      relatedNorms: ['haushaltsgesetz-2027-2028', 'saechsische-haushaltsordnung', 'haushaltsdurchfuehrungsgesetz-2027-2028'],
    },
  ],
  'StAnzO.|2026|102': [
    {
      slug: 'aenderung-anlagerichtlinien-versorgungsfonds-ost',
      shortTitle: 'Änderung der Anlagerichtlinien Versorgungsfonds Ost',
      type: 'aenderungsvorschrift',
      enactingBody: 'Staatssekretariat der Finanzen',
      responsibleMinistry: 'Staatssekretariat der Finanzen',
      subjects: ['Haushaltwesen, Rechnungshof', 'Geld- und Kreditwesen, Versicherungen'],
      pageCount: 3,
      verifiedAt: '2026-12-31',
      effectiveOverride: '2027-01-01',
      dateNote: 'Abschnitt II bestimmt den Tag nach der Veröffentlichung. Das Rücklagen- und Fondsneuordnungsgesetz und das für Erstattungen erforderliche Haushaltsgesetz wurden am 21. Dezember 2026 verkündet.',
      summary: 'Trennt den Nachweis der Versorgungspauschalen und ihrer Erträge vom Altvermögen. Bis Ende 2035 sind nur Erstattungen nach § 6 Absatz 6 bis 8 des Versorgungsfondsgesetzes Ost aus dem Altvermögen zulässig.',
      keywords: ['Versorgungspauschalen', 'Altvermögen', 'Erstattungen'],
      affectedNorms: ['anlagerichtlinien-versorgungsfonds-ost'],
      relatedNorms: ['versorgungsfondsgesetz-ost', 'ruecklagen-und-fondsneuordnungsgesetz', 'haushaltsgesetz-2027-2028'],
    },
  ],
  'StAnzO.|2026|103': [
    {
      slug: 'frl-humanitaere-hilfe-kuba',
      shortTitle: 'FRL Humanitäre Hilfe Kuba',
      shortTitleSource: 'official',
      type: 'foerderrichtlinie',
      fundingArea: '558',
      enactingBody: 'Staatsrat für Frieden und Staatsrätin für Liebe',
      responsibleMinistry: 'Staatssekretariat für Völkerfreundschaft und Nachbarschaftspolitik',
      subjects: ['Öffentlicher Gesundheitsdienst', 'Staatsverträge, Abkommen, Durchführung völkerrechtlicher und zwischenstaatlicher Vereinbarungen, Auslandsbeziehungen'],
      pageCount: 8,
      verifiedAt: '2026-12-31',
      effectiveOverride: '2027-01-01',
      expiryDate: '2027-12-31',
      dateNote: 'Nummer 9 lässt die Abwicklung bewilligter Vorhaben über den 31. Dezember 2027 hinaus zu. Die Antragsannahme beginnt erst mit Bekanntgabe der Mittelfreigabe im Staatsportal und endet am 30. September 2027.',
      summary: 'Regelt Zuschüsse an gemeinnützige Träger für die Versorgung der Zivilbevölkerung in Kuba. Die Richtlinie unterscheidet laufende Hilfe und Investitionen und verlangt Nachweise bis zur Empfangsstelle.',
      keywords: ['Kuba-Hilfe', 'Krankenhäuser', 'Trinkwasser', 'Hilfslieferungen', 'Johanna Schwade', 'Yannik Schmäle'],
      relatedNorms: ['saechsische-haushaltsordnung', 'frl-partnerschaften-kuba', 'richtlinie-kuba-stipendium'],
    },
  ],
  'StAnzO.|2026|104': [
    {
      slug: 'frl-partnerschaften-kuba',
      shortTitle: 'FRL Partnerschaften Kuba',
      shortTitleSource: 'official',
      type: 'foerderrichtlinie',
      fundingArea: '550',
      enactingBody: 'Staatsrat für Frieden',
      responsibleMinistry: 'Staatssekretariat für Völkerfreundschaft und Nachbarschaftspolitik',
      subjects: ['Staatsverträge, Abkommen, Durchführung völkerrechtlicher und zwischenstaatlicher Vereinbarungen, Auslandsbeziehungen', 'Kommunalrecht'],
      pageCount: 5,
      verifiedAt: '2026-12-31',
      effectiveOverride: '2027-01-01',
      expiryDate: '2028-12-31',
      dateNote: 'Die Antragsfrist endet am 1. März des Förderjahres, frühestens sechs Wochen nach dem jährlichen Aufruf. Nummer 9 erhält die Regeln zur Abwicklung bewilligter Vorhaben über das Laufzeitende hinaus.',
      summary: 'Bestimmt, welche gemeinsamen Projekte ostdeutscher und kubanischer Einrichtungen der Solidaritätsfonds unterstützen kann. Vor jedem Aufruf empfiehlt der Landesbeirat für Völkerfreundschaft die Förderschwerpunkte.',
      keywords: ['Klinikpartnerschaften', 'Völkerfreundschaft', 'Yannik Schmäle'],
      relatedNorms: ['voelkerfreundschaftsgesetz', 'saechsische-haushaltsordnung', 'frl-humanitaere-hilfe-kuba', 'richtlinie-kuba-stipendium'],
    },
  ],
  'StAnzO.|2026|105': [
    {
      slug: 'richtlinie-kuba-stipendium',
      shortTitle: 'Richtlinie Kuba-Stipendium',
      shortTitleSource: 'official',
      type: 'foerderrichtlinie',
      fundingArea: '557',
      enactingBody: 'Staatsrat für Wahrheit',
      responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft',
      subjects: ['Bildungswesen', 'Staatsverträge, Abkommen, Durchführung völkerrechtlicher und zwischenstaatlicher Vereinbarungen, Auslandsbeziehungen'],
      pageCount: 5,
      verifiedAt: '2026-12-31',
      effectiveOverride: '2027-01-01',
      expiryDate: '2028-12-31',
      dateNote: 'Der Aufruf setzt die Mittelfreigabe und bestätigte Plätze voraus. Die Frist endet am 30. April des Förderjahres, frühestens sechs Wochen nach dem Aufruf. Nummer 9 erhält die Abwicklung bewilligter Stipendien über den 31. Dezember 2028 hinaus.',
      summary: 'Regelt dreimonatige Studien-, Forschungs- und Fortbildungsaufenthalte für Studierende, Forschende und medizinische Fachkräfte aus Kuba. Gasteinrichtungen entscheiden über die akademische Aufnahme.',
      keywords: ['Hospitation', 'Forschungsaufenthalt', 'Tim Dieter'],
      relatedNorms: ['saechsische-haushaltsordnung', 'frl-partnerschaften-kuba', 'frl-humanitaere-hilfe-kuba'],
    },
  ],
  'StAnzO.|2026|107': [
    {
      slug: 'vwv-ostdeutscher-sprachgebrauch',
      shortTitle: 'VwV Ostdeutscher Sprachgebrauch',
      shortTitleSource: 'official',
      type: 'verwaltungsvorschrift',
      enactingBody: 'Staatsrätin für Liebe und Staatsräte für Überfluss, Frieden und Wahrheit',
      responsibleMinistry: 'Staatsrat des Freistaates Ostdeutschland',
      subjects: ['Allgemeine Verwaltung'],
      pageCount: 19,
      verifiedAt: '2026-12-31',
      dateNote: 'Ziffer VII Nummer 5 bestimmt das Inkrafttreten am Tag nach der Veröffentlichung vom 31. Dezember 2026. Die Umstellungsfristen für Vorlagen, Schilder und Druckbestände lassen die Geltung unberührt.',
      summary: 'Regelt den Sprachgebrauch der Verwaltung in vier Geschäftsbereichen, unter anderem auf Speiseplänen und bei Terminangaben. Die Anlage legt 200 Bezeichnungen und regionale Ausnahmen fest. Bürger:innen bleiben in ihrer Wortwahl frei.',
      keywords: ['Verzeichnis der verbindlichen Bezeichnungen', 'Pfannkuchen', 'Eierkuchen', 'Jägerschnitzel', 'Schnitzel mit Pilzsoße', 'Sonnabend', 'dreiviertel acht', 'SERO-Annahmestelle', 'Kantine', 'Uhrzeiten'],
      relatedNorms: ['staatsverfassung-des-freistaates-ostdeutschland', 'sachsisches-verwaltungsorganisationsgesetz', 'handelsorganisationsgesetz'],
    },
  ],
  'OGVBl.|2026|129': [
    {
      slug: 'interflug-vollziehungsverordnung',
      shortTitle: 'Interflug-Vollziehungsverordnung',
      shortTitleSource: 'official',
      abbr: 'InterflugVollzVO',
      type: 'verordnung',
      enactingBody: 'Staatsrat für Überfluss',
      responsibleMinistry: 'Staatssekretariat für Mobilität und regionale Entwicklung',
      subjects: ['Verkehr'],
      pageCount: 5,
      verifiedAt: '2026-12-28',
      keywords: ['Öffentlicher Spezialflug', 'Hilfsflüge', 'Katastrophenschutz', 'Schkeuditz', 'Flughafen Leipzig/Halle', 'Bereitschafts- und Stationierungskonzept'],
      summary: 'Die Verordnung regelt Anforderung, Vorrang, Flugentscheidung, Koordinierung und Abrechnung öffentlicher Spezialflüge. Hauptbetriebsbasis ist der Flughafen Leipzig/Halle in Schkeuditz. Die Interflug entscheidet in eigener flugbetrieblicher Verantwortung über jeden Einsatz.',
      dateNote: 'Der Staatsrat für Überfluss hat die Verordnung im Einvernehmen mit dem Staatsrat für Frieden auf Grund von § 22 Absatz 1 Nummer 1 bis 7 des Interflug-Gesetzes erlassen. Nach § 9 tritt sie am Tag nach der Verkündung vom 28. Dezember 2026 in Kraft.',
      relatedNorms: ['interflug-gesetz', 'gesetz-zur-errichtung-der-interflug'],
    },
  ],
  'StAnzO.|2026|98': [
    {
      slug: 'vwv-phaenomenbereiche',
      shortTitle: 'VwV Phänomenbereiche',
      shortTitleSource: 'official',
      separateShortTitle: true,
      type: 'verwaltungsvorschrift',
      pageCount: 4,
      verifiedAt: '2026-12-24',
      enactingBody: 'Staatsrat für Frieden',
      responsibleMinistry: 'Staatsrat für Frieden',
      subjects: ['Sicherheitsrecht und Polizeirecht'],
      summary: 'Jahresberichte und Kurzberichte weisen Gelbextremismus und Westextremismus jeweils gesondert aus. Islamismus entfällt als eigene Kategorie. Die Vorschrift regelt die Zuordnung und Zählung von Vorgängen und schafft keine neuen Befugnisse zur Verarbeitung von Daten.',
      dateNote: 'Die Vorschrift gilt mit der Veröffentlichung am 24. Dezember 2026. Bis zum 31. Dezember 2026 berichten der Staatsrat für Frieden und das Landesamt für Verfassungsschutz nach § 15 des Ostdeutschen Verfassungsschutzgesetzes, ab 1. Januar 2027 das Landesamt für Staatsschutz nach § 19 des Staatsschutz- und Nachrichtendienstgesetzes.',
      relatedNorms: ['staatsverfassung-des-freistaates-ostdeutschland', 'organisationserlass-09-2026', 'ostdeutsches-verfassungsschutzgesetz', 'staatsschutz-und-nachrichtendienstgesetz'],
      keywords: ['Gelbextremismus', 'Westextremismus', 'Islamismus', 'Verfassungsschutzbericht', 'Staatsschutzbericht'],
    },
  ],
  'OGVBl.|2026|108': [
    {
      slug: 'ho-versorgungsverordnung',
      shortTitle: 'HO-Versorgungsverordnung',
      shortTitleSource: 'official',
      abbr: 'HOVersV',
      type: 'verordnung',
      pageCount: 9,
      pdfFileName: 'OGVBl. 2026 Nr. 108.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatsrat des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft',
      subjects: ['Gewerbe- und Berufsrecht', 'Allgemeines zum Sozialwesen', 'Haushaltwesen, Rechnungshof'],
      summary: 'Legt fest, wie das für Wirtschaft zuständige Mitglied des Staatsrates eine Versorgungslücke bei Lebensmitteln oder bezahlbaren Mahlzeiten nach Anhörung der Bezirke, Landkreise und Gemeinden feststellt und die Handelsorganisation Ost GmbH mit ihrer Schließung betraut. Regelt außerdem Berechnung, getrennte Abrechnung, Kontrolle und Rückforderung des dafür gezahlten Ausgleichs.',
      effectiveOverride: '2026-12-17',
      relatedNorms: ['handelsorganisationsgesetz', 'ausbau-oeffentliche-gastronomie', 'wirtschaftsplanungs-und-gemeinwirtschaftsgesetz', 'bekanntmachung-vollzug-ho-versorgungsverordnung', 'ho-preisleitlinie', 'bekanntmachung-gruendung-ho-gastronomie'],
      dateNote: 'Am 16. Dezember 2026 verkündet; tritt nach § 14 am Tag nach der Verkündung, also am 17. Dezember 2026, in Kraft. Die Verordnung beruht auf § 15 des Handelsorganisationsgesetzes und gilt nach § 1 Absatz 2 in Verbindung mit § 9a Absatz 4 des Handelsorganisationsgesetzes auch für besondere gastronomische Versorgungsaufträge. Sie ist nicht befristet und hebt keine Vorschrift auf.',
      keywords: ['Nahversorgung', 'Bedarfsfeststellung', 'Betrauungsakt', 'Ausgleichsleistung', 'Überkompensation', 'Mahlzeiten'],
    },
  ],
  'OGVBl.|2026|109': [
    {
      slug: 'rohstoffwerke-erstwahlverordnung',
      shortTitle: 'Rohstoffwerke-Erstwahlverordnung',
      shortTitleSource: 'official',
      abbr: 'ORWErstWV',
      type: 'verordnung',
      pageCount: 6,
      pdfFileName: 'OGVBl. 2026 Nr. 109.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft',
      subjects: ['Bergbau, Energiewirtschaft, Wasserwirtschaft', 'Behördenaufbau, Organisation, Geschäftsverteilung, Zuständigkeiten'],
      summary: 'Regelt die erste Wahl der vier Beschäftigtenvertreter:innen und der gemeinsamen Vertretung der von der Rohstoffgewinnung betroffenen Gemeinden, Landkreise und Bezirke im Verwaltungsrat der Ostdeutschen Rohstoffwerke. Bestimmt Wahlleitung, Wahlrecht, Wahlvorschläge, Briefwahl, Auszählung, Nachrücken und Nachwahl.',
      effectiveOverride: '2026-12-17',
      relatedNorms: ['ostdeutsches-rohstoffwerkegesetz', 'rohstoffwirtschafts-neuordnungsgesetz', 'organisationserlass-09-2026'],
      dateNote: 'Am 16. Dezember 2026 verkündet; tritt nach § 10 Satz 1 am 17. Dezember 2026 in Kraft. Nach § 10 Satz 2 tritt die Verordnung mit dem erstmaligen Zusammentritt eines nach Maßgabe der Satzung gewählten Verwaltungsrats der Ostdeutschen Rohstoffwerke außer Kraft; dieser Zeitpunkt steht noch nicht fest. Die Befristung entspricht Artikel 12 Absatz 10 Satz 3 des Gesetzes zur Neuordnung der ostdeutschen Rohstoffwirtschaft und zur generationengerechten Sicherung des Rohstoffvermögens, auf dem die Verordnung beruht.',
      keywords: ['Beschäftigtenvertretung', 'Gebietskörperschaften', 'Wahlleitung', 'Briefwahl', 'Mitbestimmung'],
    },
  ],
  'OGVBl.|2026|110': [
    {
      slug: 'wahltagsverordnung-erste-bezirkstagswahl',
      shortTitle: 'Wahltagsverordnung zur ersten Bezirkstagswahl',
      shortTitleSource: 'official',
      abbr: 'BzTWahlV',
      type: 'verordnung',
      pageCount: 2,
      pdfFileName: 'OGVBl. 2026 Nr. 110.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatsrat des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat des Innern und für Staats- und Grenzsicherheit',
      subjects: ['Kommunalrecht'],
      summary: 'Bestimmt Sonntag, den 21. März 2027, als Wahltag für die erste Wahl der Bezirkstage. Am selben Tag finden nach dem Ostdeutschen Kreis- und Bezirksneuordnungsgesetz grundsätzlich auch die ersten Kreistags- und Stadtratswahlen der neu gebildeten Landkreise und kreisfreien Städte statt.',
      effectiveOverride: '2026-12-17',
      relatedNorms: ['ostdeutsches-kreis-und-bezirksneuordnungsgesetz', 'kreis-und-bezirksneuordnungsgesetz', 'ostdeutsche-bezirksordnung', 'kommunalwahlgesetz', 'ostdeutsche-kommunalwahlordnung'],
      dateNote: 'Am 16. Dezember 2026 verkündet; tritt nach § 2 am 17. Dezember 2026 in Kraft. Die Verordnung bestimmt Sonntag, den 21. März 2027, als Wahltag der ersten Wahl der Bezirkstage und hält damit die Frist nach § 16 Absatz 4 Satz 1 des Ostdeutschen Kreis- und Bezirksneuordnungsgesetzes ein, nach der die Wahl spätestens am 31. März 2027 stattfindet. Nach § 16 Absatz 5 dieses Gesetzes finden die ersten Kreistags- und Stadtratswahlen der neu errichteten Landkreise und kreisfreien Städte zugleich statt, soweit nicht für einzelne kreisfreie Städte eine laufende Wahlperiode fortgeführt wird.',
      keywords: ['Wahltermin', 'Kommunalwahl', 'Kreistagswahl', 'Stadtratswahl'],
    },
  ],
  'OGVBl.|2026|111': [
    {
      slug: 'ostdeutsche-kritis-verordnung',
      shortTitle: 'Ostdeutsche KRITIS-Verordnung',
      shortTitleSource: 'official',
      abbr: 'OstKRITISV',
      type: 'verordnung',
      pageCount: 6,
      pdfFileName: 'OGVBl. 2026 Nr. 111.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatsrat für Frieden',
      responsibleMinistry: 'Staatsrat für Frieden',
      subjects: ['Sicherheitsrecht und Polizeirecht', 'Rettungsdienst, Katastrophenschutz, Brandschutz, Feuerwehr'],
      summary: 'Legt für die acht Sektoren von Energie bis Staat und Verwaltung Anlagenarten und Schwellenwerte fest, ab denen Anlagen als kritische Infrastruktur gelten, und bestimmt, wie Versorgungsumfang, Bewertungsstichtage und das Ende einer Einstufung zu ermitteln sind. Betreiber:innen erfasster Anlagen unterliegen damit den Pflichten des KRITIS-Gesetzes.',
      effectiveOverride: '2026-12-17',
      relatedNorms: ['ostdeutsches-kritis-gesetz', 'einfuehrung-ostdeutsches-kritis-gesetz', 'sicherheitserlass-kritis-09-2026', 'organisationserlass-09-2026'],
      dateNote: 'Am 16. Dezember 2026 verkündet; tritt nach § 4 am 17. Dezember 2026 in Kraft. Die erstmalige Bestimmung kritischer Infrastrukturen erfolgt nach § 3 Absatz 1 an diesem Tag, weitere Bestimmungen jeweils zum 1. April. Weil die Bestimmung vor dem 31. Dezember 2026 liegt, sind Risikoanalyse und Resilienzplan nach Artikel 2 des Einführungsgesetzes erstmals bis zum 30. Juni 2027 zu erstellen; die übrigen Vorschriften des Ostdeutschen KRITIS-Gesetzes gelten ab 1. Januar 2027.',
      keywords: ['Schwellenwerte', 'Betreiber:innen', 'Versorgungssicherheit', 'Resilienz', 'Sektoren'],
    },
  ],
  'OGVBl.|2026|112': [
    {
      slug: 'versorgungspauschalenverordnung',
      shortTitle: 'Versorgungspauschalenverordnung',
      shortTitleSource: 'official',
      abbr: 'VersPauschV',
      type: 'verordnung',
      pageCount: 4,
      pdfFileName: 'OGVBl. 2026 Nr. 112.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatssekretariat der Finanzen',
      responsibleMinistry: 'Staatssekretariat der Finanzen',
      subjects: ['Haushaltwesen, Rechnungshof', 'Recht der im öffentlichen Dienst stehenden Personen'],
      summary: 'Bestimmt, welche Beträge der Freistaat ab 1. Januar 2027 für Beamt:innen und Richter:innen in den Versorgungsfonds Ost einzahlt, um ihre künftigen Pensionen und Beihilfen abzusichern. Regelt die Berechnung der Jahrespauschale, die monatlichen Abschläge, die Jahresabrechnung und die regelmäßige Überprüfung der Sätze.',
      effectiveOverride: '2027-01-01',
      relatedNorms: ['versorgungsfondsgesetz-ost', 'anlagerichtlinien-versorgungsfonds-ost', 'rohstoffwirtschafts-neuordnungsgesetz', 'ostdeutsches-beamtenversorgungsgesetz', 'ostdeutsches-besoldungsgesetz', 'dienstrechtsneuordnungsgesetz', 'organisationserlass-09-2026'],
      dateNote: 'Am 16. Dezember 2026 verkündet; nach § 5 tritt die Verordnung am 1. Januar 2027 in Kraft. Die monatlichen Abschläge werden frühestens am 1. Januar 2027 fällig; der auf Dienstzeiten vom Inkrafttreten des Versorgungsfondsgesetzes Ost am 15. Oktober 2026 bis zum 31. Dezember 2026 entfallende Betrag ist nach § 1 Absatz 3 zum 31. Dezember 2026 zu bewerten und bis zum 31. Juli 2027 zuzuführen. Rechtsgrundlage ist § 4 Absatz 3 des Versorgungsfondsgesetzes Ost.',
      keywords: ['Beamtenversorgung', 'Pensionen', 'Beihilfe', 'Kapitaldeckung'],
    },
  ],
  'OGVBl.|2026|113': [
    {
      slug: 'verpflegungserstattungsverordnung',
      shortTitle: 'Verpflegungserstattungsverordnung',
      shortTitleSource: 'official',
      abbr: 'VerpflErstV',
      type: 'verordnung',
      pageCount: 5,
      pdfFileName: 'OGVBl. 2026 Nr. 113.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatsrat des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft',
      subjects: ['Familie, Kinder', 'Bildungswesen'],
      summary: 'Regelt, was zur kostenfreien Verpflegung in Kita, Kindertagespflege und Schule gehört, an Schulen mit veganer Wahl und kostenlosem Trinkwasser. Bestimmt, wie der Freistaat den Trägern die Mehrkosten über monatliche Abschläge je Kind und Tag und eine Jahresabrechnung erstattet.',
      effectiveOverride: '2027-01-01',
      relatedNorms: ['kostenfreie-kindheit-und-soziale-teilhabe', 'kindertagesbetreuungsgesetz', 'ostdeutsches-schulgesetz', 'bekanntmachung-kostenfreiheit-kita-und-schule'],
      dateNote: 'Am 16. Dezember 2026 verkündet; tritt nach § 7 am 1. Januar 2027 in Kraft, zeitgleich mit der unentgeltlichen Verpflegung nach § 16a des Ostdeutschen Kindertagesbetreuungsgesetzes und § 38c des Ostdeutschen Schulgesetzes. Die Abschlagsbeträge nach § 4 gelten in der ersten Höhe für 2027 und in der zweiten Höhe ab 2028; die erste Jahresabrechnung ist bis zum 31. März 2028 vorzulegen.',
      keywords: ['Schulessen', 'Kita-Essen', 'Mittagessen', 'Schulfrühstück', 'Essensgeld'],
    },
  ],
  'OGVBl.|2026|114': [
    {
      slug: 'ostdeutsche-hoheitszeichenverordnung',
      shortTitle: 'Ostdeutsche Hoheitszeichenverordnung',
      shortTitleSource: 'official',
      abbr: 'OHzV',
      type: 'verordnung',
      pageCount: 10,
      pdfFileName: 'OGVBl. 2026 Nr. 114.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatsrat für Frieden',
      responsibleMinistry: 'Staatssekretariat des Innern und für Staats- und Grenzsicherheit',
      subjects: ['Staatliche Organisation', 'Allgemeine Verwaltung'],
      summary: 'Regelt für die Stellen, die Hoheitszeichen führen, Farbwerte, amtliche Vorlagen und die Wappenführung auf Schreiben, Internetseiten, Dienstfahrzeugen und Amtsschildern, die Beflaggung der Dienstgebäude mit Beflaggungstagen, Flaggenfolge und Trauerbeflaggung sowie Gestaltung, Verwahrung und Verlust der Staatssiegel. Die Anlage legt das gemeinsame Muster der Landesdienstflaggen für See- und Binnenschifffahrt fest.',
      effectiveOverride: '2027-01-01',
      predecessor: 'hoheitszeichenverordnung',
      relatedNorms: ['ostdeutsches-hoheitszeichengesetz', 'besonderes-gesetz-zur-neuregelung-des-hoheitszeichenrechts', 'hoheitszeichenverordnung', 'bekanntmachung-beflaggung-2027', 'organisationserlass-09-2026'],
      dateNote: 'Am 16. Dezember 2026 verkündet; tritt nach § 24 am 1. Januar 2027 in Kraft. Sie ist die neue Vollziehungsverordnung nach § 19 des Ostdeutschen Hoheitszeichengesetzes. Die bisherige Hoheitszeichenverordnung hebt sie nicht ausdrücklich auf; diese tritt nach Artikel 2 Absatz 2 des Besonderen Gesetzes zur Neuregelung des Hoheitszeichenrechts mit Ablauf des 31. Dezember 2026 außer Kraft. Die erstmalige Bestandsprüfung der Staatssiegel ist bis zum 30. Juni 2027 abzuschließen (§ 23).',
      keywords: ['Staatswappen', 'Beflaggung', 'Staatssiegel', 'Amtsschild', 'Landesdienstflagge', 'Trauerbeflaggung'],
    },
  ],
  'OGVBl.|2026|115': [
    {
      slug: 'volkspolizei-erreichbarkeitsverordnung',
      shortTitle: 'Volkspolizei-Erreichbarkeitsverordnung',
      shortTitleSource: 'official',
      abbr: 'VPErrV',
      type: 'verordnung',
      pageCount: 4,
      pdfFileName: 'OGVBl. 2026 Nr. 115.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatsrat für Frieden',
      responsibleMinistry: 'Staatsrat für Frieden',
      subjects: ['Sicherheitsrecht und Polizeirecht'],
      summary: 'Legt fest, wie die Volkspolizei mindestens erreichbar sein muss: Polizeireviere rund um die Uhr persönlich und telefonisch, Polizeiposten an zwei Tagen mit zusammen sechs Stunden Sprechzeit, monatliche Sprechstunden in jeder Gemeinde oder jedem Kontaktbereich und eine erste inhaltliche Antwort auf elektronische Eingaben binnen zwei Arbeitstagen. Hinzu kommen barrierefreie Zugänge, eine geschützte Anzeigenaufnahme auf Wunsch und die Veröffentlichung aller Kontaktangaben.',
      effectiveOverride: '2027-01-01',
      relatedNorms: ['volkspolizeiorganisationsgesetz', 'aenderung-volkspolizeiorganisationsgesetz', 'volkspolizei-organisationsreform', 'vwv-ausstattung-volkspolizei', 'polizeidigitalisierungsgesetz', 'organisationserlass-09-2026'],
      dateNote: 'Am 16. Dezember 2026 verkündet; tritt nach § 6 am 1. Januar 2027 in Kraft. Sie bestimmt die Mindeststandards der Erreichbarkeit, die § 10 Absatz 2 des Volkspolizeiorganisationsgesetzes einer Rechtsverordnung zuweist; die Verwaltungsvorschrift Ausstattung Volkspolizei gibt dazu ein Muster für die örtliche Veröffentlichung vor.',
      keywords: ['Polizeirevier', 'Polizeiposten', 'Sprechzeiten', 'Anzeigenaufnahme', 'Kontaktbereichsbeamt:innen', 'Polizeinotruf'],
    },
  ],
  'OGVBl.|2026|116': [
    {
      slug: 'teilhabepassverordnung',
      shortTitle: 'Teilhabepassverordnung',
      shortTitleSource: 'official',
      abbr: 'OstTeilhPassV',
      type: 'verordnung',
      pageCount: 6,
      pdfFileName: 'OGVBl. 2026 Nr. 116.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatsrat des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat für Gesundheits- und Sozialwesen',
      subjects: ['Allgemeines zum Sozialwesen', 'Familie, Kinder', 'Jugendhilfe'],
      summary: 'Regelt Ausstellung, Geltungsdauer, Sperrung und Ersatz des Teilhabepasses Ost, den getrennten Nachweis einzelner Berechtigungen auch ohne digitales Endgerät und den Schutz der Daten. Bestimmt außerdem, wie Kommunen und teilnehmende Einrichtungen ihre Mehraufwendungen mit dem Freistaat abrechnen.',
      effectiveOverride: '2027-01-01',
      relatedNorms: ['ostdeutsches-teilhabegesetz', 'kostenfreie-kindheit-und-soziale-teilhabe', 'bekanntmachung-teilhabepass-ost', 'ostdeutsches-kulturpassgesetz', 'ostdeutsches-sportfoerdergesetz'],
      dateNote: 'Am 16. Dezember 2026 verkündet; tritt nach § 10 am 1. Januar 2027 in Kraft, zeitgleich mit der Ausgabe des Teilhabepasses Ost nach dem Ostdeutschen Teilhabegesetz. Die kommunalen Aufgabenträger legen die Abrechnung ihrer Mehraufwendungen jeweils bis zum 31. März des Folgejahres vor; auf Antrag werden vierteljährliche Abschläge gezahlt.',
      keywords: ['Sozialpass Ost', 'Berechtigungsnachweis', 'analoger Nachweis', 'Familienservicestellen', 'Jugendorte'],
    },
  ],
  'OGVBl.|2026|117': [
    {
      slug: 'ostticket-ausgleichsverordnung',
      shortTitle: 'Ostticket-Ausgleichsverordnung',
      shortTitleSource: 'official',
      abbr: 'OstTicketAusglV',
      type: 'verordnung',
      pageCount: 6,
      pdfFileName: 'OGVBl. 2026 Nr. 117.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatssekretariat für Mobilität und regionale Entwicklung',
      responsibleMinistry: 'Staatssekretariat für Mobilität und regionale Entwicklung',
      subjects: ['Verkehr', 'Finanzverwaltung, Finanzausgleich'],
      summary: 'Regelt, wie der Ostdeutsche Verkehrsverbund die Kosten der ermäßigten und unentgeltlichen Tarife und des Ost-Tickets abrechnet und welche monatlichen Abschläge der Freistaat darauf zahlt. Bestimmt außerdem Berechnung, Verteilung und Fälligkeit der Grundumlage von Freistaat, Bezirken, Landkreisen und kreisfreien Städten.',
      effectiveOverride: '2027-01-01',
      relatedNorms: ['ostdeutsches-personennahverkehrsgesetz', 'erstes-gesetz-zur-anderung-des-gesetzes-uber-den-offentlichen-personennahverkehr', 'organisationserlass-09-2026', 'bekanntmachung-ovv-tarif-und-anschlusssicherung', 'bekanntmachung-abrechnungsmuster-verkehrsverbund'],
      dateNote: 'Am 16. Dezember 2026 verkündet; tritt nach § 9 am 1. Januar 2027 in Kraft. Die Abrechnung nach den §§ 2 bis 4 gilt für Verkehrsleistungen ab dem 1. Januar 2027, soweit der Ostdeutsche Verkehrsverbund die Abrechnung der jeweiligen Leistung übernommen hat und der Tarif angeboten wird; fortgeltende Verbund- und Übergangstarife bleiben bis zu ihrer Ablösung unberührt (§ 8). Die Verordnung ist im Einvernehmen mit dem Staatssekretariat der Finanzen erlassen.',
      keywords: ['Ost-Ticket', 'OVV', 'Nulltarif', 'Sozialtarif', 'Tarifausgleich'],
    },
  ],
  'OGVBl.|2026|118': [
    {
      slug: 'beschwerdestellen-ermittlungspersonenverordnung',
      shortTitle: 'Beschwerdestellen-Ermittlungspersonenverordnung',
      shortTitleSource: 'official',
      abbr: 'BeschwErmPV',
      type: 'verordnung',
      pageCount: 3,
      pdfFileName: 'OGVBl. 2026 Nr. 118.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatsrat des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat für Rechtsstaatlichkeit und Justiz',
      subjects: ['Gerichtsverfassung und Berufsrecht', 'Sicherheitsrecht und Polizeirecht'],
      summary: 'Bestimmt die kriminalistisch ausgebildeten Beschäftigten des Ermittlungsdienstes der unabhängigen Polizei-Beschwerde- und Ermittlungsstelle zu Ermittlungspersonen der Staatsanwaltschaft und legt fest, wann diese Eigenschaft beginnt und endet. Tariflich Beschäftigte müssen zusätzlich das 21. Lebensjahr vollendet haben und mindestens zwei Jahre in diesem Ermittlungsdienst tätig gewesen sein.',
      effectiveOverride: '2026-12-17',
      relatedNorms: ['polizeibeschwerdestellengesetz', 'einfuehrung-polizeibeschwerdestellengesetz', 'weisung-ermittlungspersonen', 'go-beschwerdestelle', 'vo-ermittlungspersonen-staatsanwaltschaft'],
      dateNote: 'Am 16. Dezember 2026 verkündet; tritt nach § 3 am 17. Dezember 2026 in Kraft. Sie ergeht innerhalb der Sechsmonatsfrist des § 13 Absatz 1 Satz 2 des Polizeibeschwerdestellengesetzes. Die Eigenschaft als Ermittlungsperson entsteht frühestens mit dem Inkrafttreten (§ 2).',
      keywords: ['Hilfsbeamte', 'Ermittlungsdienst', 'kriminalistische Ausbildung', '§ 152 GVG'],
    },
  ],
  'StAnzO.|2026|48': [
    {
      slug: 'bekanntmachung-mitteilungen-systemgastronomie',
      shortTitle: 'Mitteilungen nach § 14 SysGastVergG',
      shortTitleSource: 'official',
      type: 'bekanntmachung',
      pageCount: 5,
      pdfFileName: 'StAnzO. 2026 Nr. 48.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatsrat für Überfluss',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft',
      subjects: ['Gewerbe- und Berufsrecht', 'Vermessungs- und Katasterwesen, Grundstücksverkehr'],
      summary: 'Erläutert, welche Unternehmen der Systemgastronomie ihre Einrichtungen, Grundstücke und Betriebsmittel im Freistaat bis zum 15. März 2027 der Vergesellschaftungsbehörde melden müssen und wie Überführung zum 1. Januar 2027, Entschädigung und Abschlag ablaufen. Enthält einen Meldebogen mit Standortblatt und ein Formular für den Antrag auf Abschlagszahlung.',
      effectiveOverride: '2026-12-16',
      relatedNorms: ['systemgastronomie-vergesellschaftungsgesetz', 'ausbau-oeffentliche-gastronomie', 'vergesellschaftungsrahmengesetz', 'vwv-sysgastvergg', 'ho-bewirtschaftungserlass'],
      dateNote: 'Am 16. Dezember 2026 verkündet. Die Bekanntmachung erläutert die seit 15. Dezember 2026 geltenden Mitteilungspflichten nach § 14 SysGastVergG: Mitteilungen sind bis zum 15. März 2027 zu erstatten, Änderungen bis zum Überführungsstichtag unverzüglich nachzumelden. Die erfassten Gegenstände gehen mit Beginn des 1. Januar 2027 über; ein beantragter Abschlag ist bei hinreichendem Nachweis innerhalb von zwei Monaten nach diesem Tag zu leisten. Die Bekanntmachung ist nicht befristet.',
      keywords: ['Meldepflicht', 'Entschädigung', 'Abschlag', 'Gemeineigentum', 'Schnellrestaurants'],
    },
  ],
  'StAnzO.|2026|49': [
    {
      slug: 'bekanntmachung-gruendung-ho-gastronomie',
      shortTitle: 'Gründungsvollzug HO Gastronomie',
      shortTitleSource: 'official',
      type: 'bekanntmachung',
      pageCount: 8,
      pdfFileName: 'StAnzO. 2026 Nr. 49.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatsrat für Überfluss',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft',
      subjects: ['Gewerbe- und Berufsrecht', 'Haushaltwesen, Rechnungshof'],
      summary: 'Weist die Handelsorganisation Ost GmbH an, die HO Gastronomie GmbH als landeseigene Tochtergesellschaft für das öffentliche Gastronomieangebot „Fresswürfel“ zu gründen, und nennt die Fristen für die Anmeldung zum Handelsregister und den Unternehmensentwicklungsplan. Enthält Muster für den Gesellschafterbeschluss, die Gründungsvollmacht und den Gesellschaftsvertrag.',
      effectiveOverride: '2026-12-16',
      relatedNorms: ['ausbau-oeffentliche-gastronomie', 'handelsorganisationsgesetz', 'gemeinvermoegensschutzgesetz', 'ho-bewirtschaftungserlass', 'ho-preisleitlinie', 'frl-ho-gastronomie', 'franchiseordnung-fresswuerfel', 'klarstellung-gruendungsauftrag-ho-gastronomie'],
      dateNote: 'Am 16. Dezember 2026 verkündet. Die Bekanntmachung dient der Durchführung von Artikel 4 des Gesetzes vom 14. Dezember 2026 (OGVBl. 2026 Nr. 104): Die Anmeldung der HO Gastronomie GmbH zum Handelsregister soll bis zum 15. März 2027 erfolgen, der Unternehmensentwicklungsplan für den Aufbau der öffentlichen Systemgastronomie ist bis zum 15. Juni 2027 aufzustellen. Gesellschafterbeschluss, Gründungsvollmacht und Gesellschaftsvertrag sind als Muster bekannt gemacht; der Gesellschaftsvertrag wird erst mit der notariellen Gründung wirksam. Eine eigene Geltungsdauer bestimmt die Bekanntmachung nicht.',
      sourceNotes: [{ label: 'Klarstellung vom 22. Dezember 2026 (StAnzO. Nr. 94 S. 2)', text: 'Zum Auftrag für „Fresswürfel“ gehören alle Bezirke des Freistaates. Die Zahl der Betriebsstätten je Bezirk ist offen. Registergericht, Registernummer und Geschäftsanschrift in den Mustern sind Ausfüllbeispiele. Sie belegen weder eine Eintragung noch die Vertretungsverhältnisse.' }],
      keywords: ['Fresswürfel', 'Tochtergesellschaft', 'Handelsregister', 'Aufsichtsrat', 'Stammkapital', 'Satzung'],
    },
  ],
  'StAnzO.|2026|50': [
    {
      slug: 'vwv-sysgastvergg',
      shortTitle: 'VwV SysGastVergG',
      shortTitleSource: 'official',
      type: 'verwaltungsvorschrift',
      pageCount: 10,
      pdfFileName: 'StAnzO. 2026 Nr. 50.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatsrat für Überfluss',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft',
      subjects: ['Gewerbe- und Berufsrecht', 'Vermessungs- und Katasterwesen, Grundstücksverkehr'],
      summary: 'Regelt für die Vergesellschaftungsbehörde, wie sie Bestand, Eigentum und Nutzungsrechte der erfassten Systemgastronomie-Unternehmen ermittelt, die Überführung der einzelnen Gegenstände prüft und feststellt und die Entschädigung bewertet, festsetzt, verzinst und auszahlt. Enthält Muster für Auskunftsverlangen, Anhörung, Bescheide, Grundbuchantrag und Rechtsbehelfsbelehrungen.',
      effectiveOverride: '2026-12-17',
      relatedNorms: ['systemgastronomie-vergesellschaftungsgesetz', 'vergesellschaftungsrahmengesetz', 'staatsverfassung-des-freistaates-ostdeutschland', 'bekanntmachung-mitteilungen-systemgastronomie', 'ho-bewirtschaftungserlass'],
      dateNote: 'Am 16. Dezember 2026 verkündet; tritt nach Abschnitt VIII am Tag nach der Veröffentlichung, also am 17. Dezember 2026, in Kraft. Grundlage ist Artikel 75 Absatz 3 der Verfassung; die Verwaltungsvorschrift ist nicht befristet und hebt keine Vorschrift auf.',
      keywords: ['Feststellungsbescheid', 'Entschädigung', 'Grundbuchberichtigung', 'Vergesellschaftungsbehörde', 'Wertgutachten', 'Abschlag'],
    },
  ],
  'StAnzO.|2026|51': [
    {
      slug: 'ho-bewirtschaftungserlass',
      shortTitle: 'HO-Bewirtschaftungserlass',
      shortTitleSource: 'official',
      type: 'verwaltungsvorschrift',
      pageCount: 8,
      pdfFileName: 'StAnzO. 2026 Nr. 51.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatsrat für Überfluss',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft',
      subjects: ['Gewerbe- und Berufsrecht', 'Haushaltwesen, Rechnungshof'],
      summary: 'Regelt bis Ende 2027, wie der Freistaat die ab 1. Januar 2027 übergehenden Grundstücke und Betriebsmittel der Systemgastronomie sichert, der Handelsorganisation Ost GmbH zur Bewirtschaftung überlässt und den Betrieb unter Wahrung von Rechten Dritter und der Beschäftigten fortführt. Enthält Muster für die Bewirtschaftungsvereinbarung, das Übergabeprotokoll und das Angebot zur Weiterbeschäftigung.',
      effectiveOverride: '2026-12-16',
      expiryDate: '2027-12-31',
      relatedNorms: ['systemgastronomie-vergesellschaftungsgesetz', 'gemeinvermoegensschutzgesetz', 'handelsorganisationsgesetz', 'vwv-sysgastvergg', 'bekanntmachung-gruendung-ho-gastronomie', 'bekanntmachung-mitteilungen-systemgastronomie', 'klarstellung-gruendungsauftrag-ho-gastronomie'],
      dateNote: 'Am 16. Dezember 2026 verkündet und nach Abschnitt V mit der Bekanntgabe am selben Tag in Kraft getreten. Der Erlass tritt mit Ablauf des 31. Dezember 2027 außer Kraft; bis zum 30. September 2027 ist für jeden noch vorläufig verwalteten Bestand eine Anschlussregelung vorzulegen. Nach dem Vereinbarungsmuster in Anlage 1 gilt eine Bewirtschaftungsvereinbarung frühestens ab 1. Januar 2027 und endet spätestens am 31. Dezember 2027.',
      sourceNotes: [{ label: 'Klarstellung vom 22. Dezember 2026 (StAnzO. Nr. 94 S. 2)', text: 'Registergericht, Registernummer und Geschäftsanschrift in den Mustern sind Ausfüllbeispiele. Sie belegen weder eine Eintragung noch die Vertretungsverhältnisse.' }],
      keywords: ['Betriebsfortführung', 'Weiterbeschäftigung', 'Fortsetzungsangebot', 'Standortblatt', 'Gemeineigentum'],
    },
  ],
  'StAnzO.|2026|52': [
    {
      slug: 'bekanntmachung-vollzug-ho-versorgungsverordnung',
      shortTitle: 'Vollzug der HO-Versorgungsverordnung',
      shortTitleSource: 'official',
      type: 'bekanntmachung',
      pageCount: 8,
      pdfFileName: 'StAnzO. 2026 Nr. 52.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatsrat für Überfluss',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft',
      subjects: ['Gewerbe- und Berufsrecht', 'Allgemeines zum Sozialwesen'],
      summary: 'Macht die Muster bekannt, mit denen Bezirke, Landkreise und Gemeinden zu einer Versorgungslücke angehört, ein besonderer Versorgungsbedarf festgestellt und die Handelsorganisation Ost GmbH mit bezahlbaren Mahlzeiten, mobiler Versorgung oder der Sicherung des Einzelhandels betraut wird. Nennt außerdem die Stelle, an die Hinweise auf Versorgungslücken gerichtet werden können.',
      effectiveOverride: '2026-12-17',
      relatedNorms: ['ho-versorgungsverordnung', 'handelsorganisationsgesetz', 'ho-preisleitlinie', 'wirtschaftsplanungs-und-gemeinwirtschaftsgesetz'],
      dateNote: 'Am 16. Dezember 2026 verkündet. Die Muster sind nach dem Einleitungssatz ab dem Inkrafttreten der HO-Versorgungsverordnung am 17. Dezember 2026 verwendbar. Die Bekanntmachung ist nicht befristet.',
      keywords: ['Nahversorgung', 'Betrauungsakt', 'Rechenblatt', 'Mahlzeiten', 'Versorgungslücke'],
    },
  ],
  'StAnzO.|2026|53': [
    {
      slug: 'ho-preisleitlinie',
      shortTitle: 'HO-Preisleitlinie',
      shortTitleSource: 'official',
      type: 'bekanntmachung',
      pageCount: 5,
      pdfFileName: 'StAnzO. 2026 Nr. 53.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatsrat für Überfluss',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft',
      subjects: ['Gewerbe- und Berufsrecht'],
      summary: 'Legt das preisgünstige Grundangebot der Handelsorganisation Ost und der HO Gastronomie in eigenen Verkaufsstellen und selbst betriebenen Fresswürfel-Restaurants fest und bestimmt, wie Zielpreise aus regionalen Vergleichspreisen und Selbstkosten gebildet, überprüft und veröffentlicht werden. Selbstständige Franchisenehmende bestimmen ihre Preise weiterhin selbst.',
      effectiveOverride: '2027-01-01',
      relatedNorms: ['handelsorganisationsgesetz', 'systemgastronomie-vergesellschaftungsgesetz', 'ausbau-oeffentliche-gastronomie', 'ho-versorgungsverordnung', 'bekanntmachung-vollzug-ho-versorgungsverordnung', 'bekanntmachung-gruendung-ho-gastronomie', 'ho-bewirtschaftungserlass', 'frl-ho-gastronomie', 'franchiseordnung-fresswuerfel'],
      dateNote: 'Am 16. Dezember 2026 verkündet. Eine eigene Inkrafttretensregelung enthält die Bekanntmachung nicht; nach Ziffer VI ist die Leitlinie den zuständigen Gesellschaftsorganen zur Anwendung ab dem 1. Januar 2027 vorzulegen, bei späterer Einführung gilt sie ab der jeweiligen Beschlussfassung. Die erste Überprüfung erfolgt sechs Monate nach Aufnahme des jeweiligen Geschäftsbetriebs. Die Leitlinie dient der Umsetzung der §§ 2, 4 und 8a des Handelsorganisationsgesetzes und des § 9 des Systemgastronomie-Vergesellschaftungsgesetzes.',
      keywords: ['Fresswürfel', 'Grundversorgungssortiment', 'Warenkorb', 'Zielpreis', 'Vergleichspreis'],
    },
  ],
  'StAnzO.|2026|54': [
    {
      slug: 'frl-ho-gastronomie',
      shortTitle: 'FRL HO-Gastronomie',
      shortTitleSource: 'official',
      type: 'foerderrichtlinie',
      pageCount: 9,
      pdfFileName: 'StAnzO. 2026 Nr. 54.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatsrat für Überfluss',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft',
      subjects: ['Förderrichtlinien', 'Gewerbe- und Berufsrecht'],
      fundingArea: '552',
      summary: 'Regelt, wie die HO Gastronomie Investitionen in allgemein zugängliche, preisgünstige gastronomische Angebote mit Zuschüssen von bis zu 30 Prozent und höchstens 75 000 Euro je Betriebsstätte sowie mit ermäßigten Franchisegebühren fördert. Bestimmt Antragsberechtigte, Auswahlpunkte, eine dreijährige Zweckbindung, Nachweise und Rückforderung.',
      effectiveOverride: '2027-01-01',
      expiryDate: '2028-12-31',
      relatedNorms: ['handelsorganisationsgesetz', 'ausbau-oeffentliche-gastronomie', 'franchiseordnung-fresswuerfel', 'ho-preisleitlinie', 'bekanntmachung-gruendung-ho-gastronomie', 'klarstellung-gruendungsauftrag-ho-gastronomie'],
      dateNote: 'Am 16. Dezember 2026 verkündet. Nach Ziffer X gilt die Richtlinie nach ihrer Einführung durch die zuständigen Organe der HO Gastronomie GmbH frühestens vom 1. Januar 2027 bis zum 31. Dezember 2028 für neue Verträge; Nachweis-, Bindungs- und Rückzahlungspflichten aus geschlossenen Verträgen bestehen bis zur Erfüllung fort. Grundlage ist § 8a Absatz 7 des Handelsorganisationsgesetzes.',
      sourceNotes: [{ label: 'Klarstellung vom 22. Dezember 2026 (StAnzO. Nr. 94 S. 2)', text: 'Registergericht, Registernummer und Geschäftsanschrift in den Mustern sind Ausfüllbeispiele. Sie belegen weder eine Eintragung noch die Vertretungsverhältnisse.' }],
      keywords: ['Investitionszuschuss', 'Gebührenermäßigung', 'Fresswürfel', 'Existenzgründung', 'Franchise'],
    },
  ],
  'StAnzO.|2026|55': [
    {
      slug: 'franchiseordnung-fresswuerfel',
      shortTitle: 'Franchiseordnung Fresswürfel',
      shortTitleSource: 'official',
      type: 'bekanntmachung',
      pageCount: 12,
      pdfFileName: 'StAnzO. 2026 Nr. 55.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatsrat für Überfluss',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft',
      subjects: ['Gewerbe- und Berufsrecht', 'Zivilrecht, Handelsrecht, Urheberrecht, gewerblicher Rechtsschutz'],
      summary: 'Regelt, wie die HO Gastronomie selbstständige Partner:innen für das System Fresswürfel öffentlich auswählt, vor Vertragsschluss aufklärt und vertraglich bindet. Der Mustervertrag sieht fünf Jahre Laufzeit, eine Franchisegebühr von 3 Prozent des Nettoumsatzes ohne Eintrittsgebühr, freie Preisgestaltung und den Schutz überlassenen öffentlichen Vermögens vor.',
      effectiveOverride: '2026-12-16',
      relatedNorms: ['handelsorganisationsgesetz', 'gemeinvermoegensschutzgesetz', 'systemgastronomie-vergesellschaftungsgesetz', 'frl-ho-gastronomie', 'ho-preisleitlinie', 'bekanntmachung-gruendung-ho-gastronomie', 'ho-bewirtschaftungserlass', 'klarstellung-gruendungsauftrag-ho-gastronomie'],
      dateNote: 'Am 16. Dezember 2026 verkündet. Einen kalendermäßigen Geltungsbeginn bestimmt die Bekanntmachung nicht: Nach Ziffer VII wird die Ordnung nach Zustimmung des Aufsichtsrats durch die Geschäftsführung der HO Gastronomie GmbH eingeführt und ist vor dem ersten Bewerbungsaufruf mit den Anlagen allgemein zugänglich zu machen. Sie setzt § 8a Absatz 4 bis 8 des Handelsorganisationsgesetzes um.',
      sourceNotes: [{ label: 'Klarstellung vom 22. Dezember 2026 (StAnzO. Nr. 94 S. 2)', text: 'Registergericht, Registernummer und Geschäftsanschrift in den Mustern sind Ausfüllbeispiele. Sie belegen weder eine Eintragung noch die Vertretungsverhältnisse.' }],
      keywords: ['Franchise', 'Franchisevertrag', 'Franchisegebühr', 'Franchisenehmende', 'Schnellrestaurant'],
    },
  ],
  'StAnzO.|2026|56': [
    {
      slug: 'vwv-mittelstandsvergabe',
      shortTitle: 'VwV Mittelstandsvergabe',
      shortTitleSource: 'official',
      type: 'verwaltungsvorschrift',
      pageCount: 9,
      pdfFileName: 'StAnzO. 2026 Nr. 56.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatsrätin für Liebe und Staatsräte für Überfluss, Frieden und Wahrheit',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft',
      subjects: ['Öffentliches Auftragswesen', 'Gewerbe- und Berufsrecht'],
      summary: 'Regelt für die staatlichen Vergabestellen, wie Aufträge in Lose geteilt, Eignungsnachweise für kleine und junge Unternehmen vereinfacht und Rechnungen innerhalb der gesetzlichen Fristen bezahlt werden. Bestimmt außerdem, wie die Staatssekretariate den zweijährlichen Vergabebericht an die Volkskammer vorbereiten, und enthält Muster für Vergabevermerk, Eigenerklärung, Zahlungsklauseln und Erhebungsbogen.',
      effectiveOverride: '2026-12-17',
      relatedNorms: ['ostdeutsches-vergabegesetz', 'ostdeutsches-tariftreueund-vergabegesetz', 'mittelstand-und-selbstaendigkeit', 'bekanntmachung-muster-tariftreueerklaerungen'],
      dateNote: 'Am 16. Dezember 2026 verkündet; tritt nach Ziffer VIII am Tag nach der Veröffentlichung, also am 17. Dezember 2026, in Kraft. Ziffer I Nummer 3 wirkt erst ab dem Inkrafttreten des § 8a Absatz 3 des Ostdeutschen Tariftreue- und Vergabegesetzes am 1. Februar 2027. Für den nächsten Vergabebericht über die Haushaltsjahre 2025 und 2026 übermitteln die Staatssekretariate ihre Angaben bis zum 31. März 2027; der Entwurf geht bis zum 31. Mai 2027 an den Staatsrat, die Berichterstattung an die Volkskammer erfolgt bis zum 30. Juni 2027. Erlassen aufgrund von Artikel 75 Absatz 3 der Verfassung.',
      keywords: ['Losvergabe', 'Eigenerklärung', 'Präqualifikation', 'Zahlungsfristen', 'Abschlagszahlungen', 'KMU'],
    },
  ],
  'StAnzO.|2026|57': [
    {
      slug: 'bekanntmachung-muster-tariftreueerklaerungen',
      shortTitle: 'Muster für Tariftreueerklärungen',
      type: 'bekanntmachung',
      pageCount: 7,
      pdfFileName: 'StAnzO. 2026 Nr. 57.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft',
      subjects: ['Öffentliches Auftragswesen', 'Verkehr'],
      summary: 'Stellt einheitliche Muster für Tariftreueerklärungen bei Bau-, Liefer- und Dienstleistungen, im öffentlichen Personenverkehr sowie für Nach- und Verleihunternehmen bereit. Ergänzt sie um Vertragsbedingungen zu Vertragsstrafe und Kündigung und um einen Prüfvermerk für Auftraggeber:innen.',
      effectiveOverride: '2026-12-16',
      relatedNorms: ['ostdeutsches-tariftreueund-vergabegesetz', 'mittelstand-und-selbstaendigkeit', 'ostdeutsches-vergabegesetz', 'gesetz-zur-einfuhrung-eines-tariftreueund-vergabegesetzes', 'vwv-mittelstandsvergabe'],
      dateNote: 'Am 16. Dezember 2026 verkündet; die Muster werden mit der Bekanntmachung bereitgestellt und sind vor dem 1. Februar 2027 auch als einzeln verwendbare Texte zugänglich zu machen. Zu verwenden sind sie, sobald und soweit § 8a Absatz 1 des Ostdeutschen Tariftreue- und Vergabegesetzes in der ab 1. Februar 2027 geltenden Fassung auf ein Verfahren anzuwenden ist. Für Vergabeverfahren, die vor dem 1. Februar 2027 eingeleitet wurden, gilt nach Artikel 5 des Gesetzes vom 14. Dezember 2026 das bisherige Recht weiter.',
      keywords: ['Tariftreue', 'OstTVgGe', 'Nachunternehmen', 'Verleihunternehmen', 'Vertragsstrafe'],
    },
  ],
  'StAnzO.|2026|58': [
    {
      slug: 'foerderrichtlinie-gruendung-und-kleininvestitionen',
      shortTitle: 'Förderrichtlinie Gründung und Kleininvestitionen',
      shortTitleSource: 'official',
      type: 'foerderrichtlinie',
      pageCount: 11,
      pdfFileName: 'StAnzO. 2026 Nr. 58.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatsrat für Überfluss',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft',
      subjects: ['Förderrichtlinien', 'Gewerbe- und Berufsrecht'],
      fundingArea: '552',
      summary: 'Fördert Gründungen im Haupterwerb, Betriebsübernahmen und kleine Investitionen kleiner Unternehmen mit nicht rückzahlbaren Zuschüssen von bis zu 20 000 Euro. Die Ostdeutsche Aufbaubank bewilligt Gründungs-, Meistergründungs- und Nachfolgeprämie sowie den Kleininvestitionszuschuss.',
      effectiveOverride: '2027-02-01',
      relatedNorms: ['saechsische-haushaltsordnung', 'gesetz-zur-errichtung-der-ostdeutschen-aufbaubank-foerderbank', 'foerderrichtlinie-innostartbonus', 'foerderrichtlinie-darlehen-fuer-den-mittelstand', 'foerderrichtlinie-meisterkredit', 'bekanntmachung-foerderauftrag-aufbaubank', 'bekanntmachung-verfahren-mittelstandsfoerderung'],
      dateNote: 'Am 16. Dezember 2026 verkündet; tritt nach Ziffer X am 1. Februar 2027 in Kraft. Die Richtlinie ist nicht befristet und löst keine Vorschrift ab. Drei Jahre nach Inkrafttreten ist nach Ziffer IX erstmals eine vertiefte Auswertung vorgesehen.',
      keywords: ['Existenzgründung', 'Gründungsprämie', 'Meistergründungsprämie', 'Nachfolgeprämie', 'Kleininvestitionszuschuss', 'Betriebsübernahme'],
    },
  ],
  'StAnzO.|2026|59': [
    {
      slug: 'aenderung-foerderrichtlinie-innostartbonus',
      shortTitle: 'Änderung der Förderrichtlinie InnoStartBonus',
      type: 'aenderungsvorschrift',
      pageCount: 3,
      pdfFileName: 'StAnzO. 2026 Nr. 59.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatsrat für Überfluss',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft',
      subjects: ['Förderrichtlinien', 'Gewerbe- und Berufsrecht'],
      summary: 'Erhöht den InnoStartBonus für innovative Gründer:innen ab 1. Februar 2027 auf 1 500 Euro monatlich und je unterhaltsberechtigtem Kind um 200 Euro. Die Förderung beruht danach nur noch auf dem Landeshaushaltsrecht; Zuständigkeiten und Verweise werden angepasst, Übergangsregeln für laufende Förderungen kommen hinzu.',
      affectedNorms: ['foerderrichtlinie-innostartbonus'],
      effectiveOverride: '2027-02-01',
      relatedNorms: ['foerderrichtlinie-innostartbonus', 'foerderrichtlinie-gruendung-und-kleininvestitionen', 'bekanntmachung-foerderauftrag-aufbaubank', 'bekanntmachung-verfahren-mittelstandsfoerderung', 'saechsische-haushaltsordnung'],
      dateNote: 'Am 16. Dezember 2026 verkündet; tritt nach Ziffer II am 1. Februar 2027 in Kraft und ändert die Förderrichtlinie InnoStartBonus vom 3. Februar 2022 mit Wirkung von diesem Tag. Vor dem 1. Februar 2027 bewilligte Förderungen richten sich weiter nach der bisherigen Fassung; die erhöhten Monatsbeträge gelten aber für alle ab dem 1. Februar 2027 beginnenden Fördermonate. Über offene Anträge wird nach der neuen Fassung entschieden (neue Ziffer VIII).',
      keywords: ['Zuschuss zum Lebensunterhalt', 'innovative Existenzgründung', 'Gründungsförderung'],
    },
  ],
  'StAnzO.|2026|60': [
    {
      slug: 'aenderung-foerderrichtlinie-darlehen-fuer-den-mittelstand',
      shortTitle: 'Änderung der Förderrichtlinie Darlehen für den Mittelstand',
      type: 'aenderungsvorschrift',
      pageCount: 9,
      pdfFileName: 'StAnzO. 2026 Nr. 60.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatsrat für Überfluss',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft',
      subjects: ['Förderrichtlinien', 'Gewerbe- und Berufsrecht'],
      summary: 'Hebt das Mikrodarlehen für Gründungen und junge Unternehmen ab 1. Februar 2027 auf höchstens 50 000 Euro an und führt ein Nachfolgedarlehen mit 1 Prozent Zins von bis zu 500 000 Euro für Betriebsübernahmen ein, auch durch Beschäftigte und Genossenschaften. Beide Darlehen vergibt die Ostdeutsche Aufbaubank ausschließlich aus Landesmitteln.',
      affectedNorms: ['foerderrichtlinie-darlehen-fuer-den-mittelstand'],
      effectiveOverride: '2027-02-01',
      relatedNorms: ['foerderrichtlinie-darlehen-fuer-den-mittelstand', 'foerderrichtlinie-gruendung-und-kleininvestitionen', 'bekanntmachung-foerderauftrag-aufbaubank', 'bekanntmachung-verfahren-mittelstandsfoerderung', 'saechsische-haushaltsordnung', 'gesetz-zur-errichtung-der-ostdeutschen-aufbaubank-foerderbank'],
      dateNote: 'Am 16. Dezember 2026 verkündet; tritt nach Ziffer II am 1. Februar 2027 in Kraft und ändert die Förderrichtlinie Darlehen für den Mittelstand vom 7. Juli 2023 mit Wirkung von diesem Tag. Vor dem 1. Februar 2027 bewilligte Darlehen werden nach der bisherigen Fassung abgewickelt und nicht nachträglich erhöht; über offene Anträge wird nach der neuen Fassung entschieden (neue Nummer 3 in Teil C).',
      keywords: ['Mikrodarlehen', 'Nachfolgedarlehen', 'Unternehmensnachfolge', 'Belegschaftsübernahme', 'FRL DFM'],
    },
  ],
  'StAnzO.|2026|61': [
    {
      slug: 'foerderrichtlinie-meisterkredit',
      shortTitle: 'Förderrichtlinie Meisterkredit',
      shortTitleSource: 'official',
      type: 'foerderrichtlinie',
      pageCount: 7,
      pdfFileName: 'StAnzO. 2026 Nr. 61.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatsräte für Überfluss und Wahrheit',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft',
      subjects: ['Förderrichtlinien', 'Gewerbe- und Berufsrecht', 'Bildungswesen'],
      fundingArea: '552',
      summary: 'Fördert den erstmaligen Erwerb des Meistertitels im Handwerk mit einem zinsfreien Darlehen für Lehrgangs- und Prüfungskosten. Bei bestandener Meisterprüfung wird das Darlehen vollständig erlassen, bei endgültigem Nichtbestehen oder Abbruch sind 65 Prozent in Monatsraten zurückzuzahlen.',
      affectedNorms: ['forderrichtlinie-zur-vergabe-zum-meisterkredit'],
      effectiveOverride: '2027-02-01',
      predecessor: 'Förderrichtlinie zur Vergabe zum Meisterkredit vom 25. September 2025',
      relatedNorms: ['forderrichtlinie-zur-vergabe-zum-meisterkredit', 'saechsische-haushaltsordnung', 'foerderrichtlinie-gruendung-und-kleininvestitionen', 'bekanntmachung-foerderauftrag-aufbaubank', 'bekanntmachung-verfahren-mittelstandsfoerderung', 'gesetz-zur-errichtung-der-ostdeutschen-aufbaubank-foerderbank'],
      dateNote: 'Am 16. Dezember 2026 verkündet; tritt nach Ziffer IX am 1. Februar 2027 in Kraft. Gleichzeitig tritt die Förderrichtlinie zur Vergabe zum Meisterkredit vom 25. September 2025 außer Kraft; sie gilt nur noch für vorher abgelehnte Anträge. Bereits bewilligte Darlehen werden nach den bisherigen Bescheiden und Verträgen abgewickelt, die günstigeren Regeln zum Erlass bei Prüfungserfolg gelten auch für sie (Ziffer VIII).',
      keywords: ['Meisterprüfung', 'Meisterschule', 'Aufstiegsfortbildung', 'Darlehenserlass', 'Handwerksmeister'],
    },
  ],
  'StAnzO.|2026|62': [
    {
      slug: 'foerderrichtlinie-gewerbehoefe',
      shortTitle: 'Förderrichtlinie Gewerbehöfe',
      shortTitleSource: 'official',
      type: 'foerderrichtlinie',
      pageCount: 10,
      pdfFileName: 'StAnzO. 2026 Nr. 62.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatsrat für Überfluss',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft',
      subjects: ['Förderrichtlinien', 'Gewerbe- und Berufsrecht', 'Städtebau, Dorferneuerung'],
      fundingArea: '552',
      summary: 'Fördert Kommunen, kommunale Gesellschaften und Genossenschaften beim Erwerb, Umbau und Bau von Handwerks- und Gewerbehöfen mit Zuschüssen von 80 Prozent der förderfähigen Ausgaben, höchstens 5 Millionen Euro je Vorhaben. Mindestens drei Viertel der Gewerbeflächen bleiben 20 Jahre lang kleinen Betrieben zu Kostenmieten vorbehalten.',
      effectiveOverride: '2027-02-01',
      relatedNorms: ['richtlinie-grw-infra', 'saechsische-haushaltsordnung', 'gemeinvermoegensschutzgesetz', 'gesetz-zur-errichtung-der-ostdeutschen-aufbaubank-foerderbank', 'foerderaufruf-gewerbehoefe-2027', 'bekanntmachung-verfahren-mittelstandsfoerderung', 'bekanntmachung-foerderauftrag-aufbaubank', 'foerderrichtlinie-gruendung-und-kleininvestitionen'],
      dateNote: 'Am 16. Dezember 2026 verkündet; tritt nach Ziffer IX Nummer 2 am 1. Februar 2027 in Kraft. Die Richtlinie ist nicht befristet und löst keine Vorschrift ab; die Förderung nach der Richtlinie GRW Infra geht vor, soweit sie ein Vorhaben in gleicher Weise erfasst. Ein erster Bericht ist drei Jahre nach Inkrafttreten vorgesehen.',
      keywords: ['Gewerbehof', 'Handwerkerhof', 'Kostenmiete', 'Betriebsräume', 'Werkstattflächen'],
    },
  ],
  'StAnzO.|2026|63': [
    {
      slug: 'bekanntmachung-foerderauftrag-aufbaubank',
      shortTitle: 'Förderauftrag an die Aufbaubank',
      type: 'bekanntmachung',
      pageCount: 7,
      pdfFileName: 'StAnzO. 2026 Nr. 63.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatsrätin für Liebe und Staatsräte für Überfluss und Wahrheit',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft',
      subjects: ['Geld- und Kreditwesen, Versicherungen', 'Förderrichtlinien', 'Haushaltwesen, Rechnungshof'],
      summary: 'Beauftragt die Ostdeutsche Aufbaubank mit der Durchführung der Förderprogramme für Gründung und Kleininvestitionen, Meisterkredit, Gewerbehöfe, InnoStartBonus und Mittelstandsdarlehen. Legt außerdem fest, wie der Freistaat die Fördermittel bereitstellt, die Verwaltungskosten der Bank erstattet und die Hilfen für Selbständige abrechnet.',
      effectiveOverride: '2026-12-16',
      relatedNorms: ['gesetz-zur-errichtung-der-ostdeutschen-aufbaubank-foerderbank', 'selbstaendigenhilfegesetz', 'mittelstand-und-selbstaendigkeit', 'foerderrichtlinie-gruendung-und-kleininvestitionen', 'aenderung-foerderrichtlinie-innostartbonus', 'aenderung-foerderrichtlinie-darlehen-fuer-den-mittelstand', 'foerderrichtlinie-meisterkredit', 'foerderrichtlinie-gewerbehoefe', 'foerderrichtlinie-innostartbonus', 'foerderrichtlinie-darlehen-fuer-den-mittelstand', 'vwv-selbstaendigenhilfe', 'bekanntmachung-verfahren-mittelstandsfoerderung'],
      dateNote: 'Am 16. Dezember 2026 verkündet; eine eigene Inkrafttretensregel enthält die Bekanntmachung nicht. Der abgedruckte Förderauftrag wird nach Ziffer VI Nummer 1 der Anlage erst mit der Unterzeichnung der gesonderten Ausfertigung durch alle für den jeweiligen Auftragsteil Beteiligten wirksam; die Veröffentlichung ersetzt die Unterzeichnung nicht. Die Durchführung beginnt frühestens mit dem Inkrafttreten der jeweiligen Grundlage, für die Förderrichtlinien am 1. Februar 2027 und für das Selbständigenhilfegesetz am 1. März 2027. Der Auftrag beruht auf § 2 Absatz 3 des Gesetzes zur Errichtung der Ostdeutschen Aufbaubank – Förderbank – und gilt bis zu seiner einvernehmlichen schriftlichen Beendigung.',
      keywords: ['Förderbank', 'Mittelstandsförderung', 'Verwaltungskosten', 'Mikrodarlehen', 'Selbständigenhilfe'],
    },
  ],
  'StAnzO.|2026|64': [
    {
      slug: 'vwv-selbstaendigenhilfe',
      shortTitle: 'VwV Selbständigenhilfe',
      shortTitleSource: 'official',
      type: 'verwaltungsvorschrift',
      pageCount: 12,
      pdfFileName: 'StAnzO. 2026 Nr. 64.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatsrätin für Liebe und Staatsrat für Überfluss',
      responsibleMinistry: 'Staatssekretariat für Gesundheits- und Sozialwesen',
      subjects: ['Allgemeines zum Sozialwesen', 'Gewerbe- und Berufsrecht', 'Familie, Kinder'],
      summary: 'Legt fest, wie die Ostdeutsche Aufbaubank Anträge auf persönliche Sicherungshilfe und Betriebshilfe bei Mutterschaft oder Krankheit prüft, berechnet und bescheidet. Enthält Regeln zu Vorschüssen, Teilmonaten, Fristen und zum Schutz von Gesundheitsnachweisen sowie ein Berechnungsblatt und Mustertexte für Bescheide.',
      effectiveOverride: '2026-12-17',
      relatedNorms: ['selbstaendigenhilfegesetz', 'mittelstand-und-selbstaendigkeit', 'bekanntmachung-antragsverfahren-selbstaendigenhilfe', 'bekanntmachung-foerderauftrag-aufbaubank', 'gesetz-zur-errichtung-der-ostdeutschen-aufbaubank-foerderbank'],
      dateNote: 'Am 16. Dezember 2026 verkündet; nach Ziffer XI gilt die dort geregelte Vorbereitung der Verfahren seit dem 17. Dezember 2026, im Übrigen tritt die Verwaltungsvorschrift zusammen mit dem Selbständigenhilfegesetz am 1. März 2027 in Kraft. Für Leistungsfälle, die vor dem 1. März 2027 begonnen haben, verweist Ziffer II Nummer 2 auf die Übergangsvorschrift in Artikel 2 des Gesetzes vom 14. Dezember 2026, die am 1. Februar 2027 in Kraft tritt. Grundlage ist Artikel 75 Absatz 3 der Verfassung.',
      keywords: ['Betriebshilfe', 'Sicherungshilfe', 'Mutterschaft', 'Arbeitsunfähigkeit', 'Vorschuss', 'Gesundheitsnachweise'],
    },
  ],
  'StAnzO.|2026|65': [
    {
      slug: 'bekanntmachung-antragsverfahren-selbstaendigenhilfe',
      shortTitle: 'Antrags- und Nachweisverfahren Selbständigenhilfe',
      type: 'bekanntmachung',
      pageCount: 8,
      pdfFileName: 'StAnzO. 2026 Nr. 65.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Ostdeutsche Aufbaubank – Förderbank –',
      responsibleMinistry: 'Staatssekretariat für Gesundheits- und Sozialwesen',
      subjects: ['Allgemeines zum Sozialwesen', 'Gewerbe- und Berufsrecht', 'Familie, Kinder'],
      summary: 'Enthält die Antragsvordrucke der Ostdeutschen Aufbaubank für die persönliche Sicherungshilfe und die Betriebshilfe für Selbständige bei Mutterschaft oder Krankheit. Erklärt, wie Anträge gestellt, Nachweise nachgereicht und ärztliche Bescheinigungen vertraulich übermittelt werden.',
      effectiveOverride: '2026-12-16',
      relatedNorms: ['selbstaendigenhilfegesetz', 'vwv-selbstaendigenhilfe', 'bekanntmachung-foerderauftrag-aufbaubank', 'mittelstand-und-selbstaendigkeit'],
      dateNote: 'Am 16. Dezember 2026 verkündet; eine eigene Inkrafttretensregel enthält die Bekanntmachung nicht. Leistungen nach dem Selbständigenhilfegesetz kommen nach Ziffer I Nummer 2 frühestens für die Zeit ab dem 1. März 2027 in Betracht und können bis zu drei Monate vor den Monat des Antragseingangs zurückreichen; ein Antrag ist auch vor Beginn des erwarteten Leistungszeitraums möglich.',
      keywords: ['Antragsformular', 'Vordrucke', 'Betriebshilfe', 'Sicherungshilfe', 'Gesundheitsnachweis'],
    },
  ],
  'StAnzO.|2026|66': [
    {
      slug: 'bekanntmachung-verfahren-mittelstandsfoerderung',
      shortTitle: 'Verfahren und Muster der Mittelstandsförderung',
      type: 'bekanntmachung',
      pageCount: 10,
      pdfFileName: 'StAnzO. 2026 Nr. 66.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Ostdeutsche Aufbaubank – Förderbank –',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft',
      subjects: ['Förderrichtlinien', 'Gewerbe- und Berufsrecht', 'Geld- und Kreditwesen, Versicherungen'],
      summary: 'Erläutert die Antragswege für Gründungsprämien, Kleininvestitionszuschüsse, InnoStartBonus, Mikro- und Nachfolgedarlehen, Meisterkredit sowie Handwerks- und Gewerbehöfe. Enthält die Antragsblätter, ein Muster für den Darlehensvertrag und den Vordruck für Auszahlung und Verwendungsnachweis.',
      effectiveOverride: '2027-02-01',
      relatedNorms: ['foerderrichtlinie-gruendung-und-kleininvestitionen', 'aenderung-foerderrichtlinie-innostartbonus', 'aenderung-foerderrichtlinie-darlehen-fuer-den-mittelstand', 'foerderrichtlinie-meisterkredit', 'foerderrichtlinie-gewerbehoefe', 'foerderaufruf-gewerbehoefe-2027', 'bekanntmachung-foerderauftrag-aufbaubank', 'foerderrichtlinie-innostartbonus', 'foerderrichtlinie-darlehen-fuer-den-mittelstand', 'gesetz-zur-errichtung-der-ostdeutschen-aufbaubank-foerderbank'],
      dateNote: 'Am 16. Dezember 2026 verkündet; eine eigene Inkrafttretensregel enthält die Bekanntmachung nicht. Sie gilt nach ihrem Eingangssatz für die ab dem 1. Februar 2027 durchzuführenden Förderverfahren nach den Richtlinien vom 16. Dezember 2026 (StAnzO. 2026 Nr. 58 bis 62); die Ergänzung zum Programmmerkblatt Mikrodarlehen in Anlage 4 gilt ebenfalls ab dem 1. Februar 2027.',
      keywords: ['Antragsformulare', 'Darlehensvertrag', 'Mikrodarlehen', 'Nachfolgedarlehen', 'Meisterkredit', 'Verwendungsnachweis'],
    },
  ],
  'StAnzO.|2026|67': [
    {
      slug: 'foerderaufruf-gewerbehoefe-2027',
      shortTitle: 'Förderaufruf Gewerbehöfe 2027',
      shortTitleSource: 'official',
      type: 'bekanntmachung',
      pageCount: 6,
      pdfFileName: 'StAnzO. 2026 Nr. 67.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Ostdeutsche Aufbaubank – Förderbank –',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft',
      subjects: ['Förderrichtlinien', 'Gewerbe- und Berufsrecht'],
      summary: 'Legt Antragsfrist, Antragsunterlagen und Bewertungsmaßstäbe für die Förderung von Handwerks- und Gewerbehöfen im Jahr 2027 fest. Anträge sind grundsätzlich bis zum 31. Mai 2027 bei der Ostdeutschen Aufbaubank einzureichen; reichen die Mittel nicht, entscheidet eine Bewertung mit höchstens 100 Punkten.',
      effectiveOverride: '2027-02-01',
      relatedNorms: ['foerderrichtlinie-gewerbehoefe', 'bekanntmachung-verfahren-mittelstandsfoerderung', 'richtlinie-grw-infra', 'bekanntmachung-foerderauftrag-aufbaubank', 'gesetz-zur-errichtung-der-ostdeutschen-aufbaubank-foerderbank'],
      dateNote: 'Am 16. Dezember 2026 bekannt gemacht; die Bekanntmachung nennt keinen eigenen Geltungsbeginn und wird mit dem Inkrafttreten der Förderrichtlinie Gewerbehöfe am 1. Februar 2027 anwendbar. Die Antragsrunde 2027 wird erst mit der Veröffentlichung der verfügbaren Mittel im Förderportal der Aufbaubank eröffnet, frühestens am 1. Februar 2027. Antragsstichtag ist der 31. Mai 2027; liegen zwischen Mittelveröffentlichung und Stichtag weniger als acht Wochen, endet die Frist acht Wochen nach der Veröffentlichung, bei Fristende an einem Sonnabend, Sonntag oder Feiertag am nächsten Werktag. Maßgeblich ist der Eingang bei der Bank.',
      keywords: ['Antragsstichtag', 'Bewertungskriterien', 'Punktebewertung', 'Gewerbehof'],
    },
  ],
  'StAnzO.|2026|68': [
    {
      slug: 'satzung-landesenergiewerke-ost',
      shortTitle: 'Satzung der Landesenergiewerke Ost',
      type: 'bekanntmachung',
      pageCount: 9,
      pdfFileName: 'StAnzO. 2026 Nr. 68.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Vorstand der Landesenergiewerke Ost',
      responsibleMinistry: 'Landesenergiewerke Ost AöR',
      subjects: ['Bergbau, Energiewirtschaft, Wasserwirtschaft', 'Behördenaufbau, Organisation, Geschäftsverteilung, Zuständigkeiten'],
      summary: 'Regelt Organisation und Arbeitsweise der Landesenergiewerke Ost: Bestellung des Vorstands, Zusammensetzung und Verfahren des Verwaltungsrates mit fünf gewählten Beschäftigtenvertreter:innen sowie den Energie- und Wärmebeirat. Legt außerdem Zustimmungsvorbehalte, Regeln für die Verwertung von Vermögen und die Neubildung der Gremien innerhalb von drei Monaten fest.',
      effectiveOverride: '2026-12-17',
      relatedNorms: ['landesenergiewerke-gesetz', 'windenergie-und-energiegesellschaft', 'leitlinie-windenergieausbau-landesenergiewerke', 'energie-und-waermevergesellschaftungs-paketgesetz', 'energie-und-waermevergesellschaftungsgesetz', 'gemeinvermoegensschutzgesetz'],
      dateNote: 'Am 16. Dezember 2026 verkündet; die Satzung tritt nach ihrem § 12 am 17. Dezember 2026 in Kraft. Sie beruht auf § 9 des Landesenergiewerke-Gesetzes. Nach § 11 Absatz 2 sind Verwaltungsrat und Energie- und Wärmebeirat innerhalb von drei Monaten nach Inkrafttreten neu zu bilden; bis dahin führen die bisherigen Mitglieder ihre Aufgaben fort.',
      sourceNotes: [{ label: 'Beschluss und Genehmigung', text: 'Die Bekanntmachung nennt weder das Organ und den Tag des Satzungsbeschlusses noch die nach § 9 Absatz 2 des Landesenergiewerke-Gesetzes erforderliche Genehmigung des für Energie zuständigen Staatssekretariats im Einvernehmen mit dem für Finanzen zuständigen Staatssekretariat.' }],
      keywords: ['Verwaltungsrat', 'Vorstand', 'Energie- und Wärmebeirat', 'Landeswärmebüro', 'Beschäftigtenvertretung', 'Mitbestimmung'],
    },
  ],
  'StAnzO.|2026|69': [
    {
      slug: 'leitlinie-windenergieausbau-landesenergiewerke',
      shortTitle: 'Leitlinie zum Ausbau der öffentlichen Windenergieerzeugung',
      type: 'bekanntmachung',
      pageCount: 13,
      pdfFileName: 'StAnzO. 2026 Nr. 69.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Verwaltungsrat der Landesenergiewerke Ost',
      responsibleMinistry: 'Landesenergiewerke Ost AöR',
      subjects: ['Bergbau, Energiewirtschaft, Wasserwirtschaft', 'Umweltschutz, Abfallwirtschaft'],
      summary: 'Legt fest, wie die Landesenergiewerke Ost und die Ostdeutsche Energiegesellschaft die öffentlich beherrschte Windenergie bis 2035 ausbauen: um 3 500 Megawatt an Land, 1 500 Megawatt auf See und mindestens 500 Megawatt Speicherleistung. Regelt Finanzierungsrahmen, Zustimmungsvorbehalte, Beteiligung von Kommunen und Energiegenossenschaften sowie jährliche öffentliche Berichte.',
      effectiveOverride: '2026-12-17',
      relatedNorms: ['landesenergiewerke-gesetz', 'windenergie-und-energiegesellschaft', 'satzung-landesenergiewerke-ost', 'energie-und-waermefinanzierungsgesetz', 'bekanntmachung-gemeinwirtschaftliche-strompreisleitlinie', 'wirtschaftsplanungs-und-gemeinwirtschaftsgesetz', 'gemeinvermoegensschutzgesetz'],
      dateNote: 'Am 16. Dezember 2026 verkündet; die Leitlinie tritt nach Nummer 13 am 17. Dezember 2026 in Kraft. Der Verwaltungsrat hat sie nach Anhörung des Energie- und Wärmebeirats auf Grund des § 3c Absatz 1 des Landesenergiewerke-Gesetzes erlassen; der Vorstand macht sie nach § 3c Absatz 3 bekannt. Die Ausbauziele reichen bis 31. Dezember 2035; der Verwaltungsrat überprüft Ziele und Finanzierung spätestens bis 31. Dezember 2030 und danach alle zwei Jahre.',
      keywords: ['Ausbauleitlinie', 'Windkraft', 'Windenergie auf See', 'Ostdeutsche Energiegesellschaft', 'Stromspeicher', 'Energiegenossenschaften'],
    },
  ],
  'StAnzO.|2026|70': [
    {
      slug: 'hinweise-dienstrechtsneuordnung',
      shortTitle: 'Hinweise zur Dienstrechtsneuordnung',
      shortTitleSource: 'official',
      type: 'bekanntmachung',
      pageCount: 6,
      pdfFileName: 'StAnzO. 2026 Nr. 70.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatsrat für Frieden',
      responsibleMinistry: 'Staatssekretariat des Innern und für Staats- und Grenzsicherheit',
      subjects: ['Recht der im öffentlichen Dienst stehenden Personen', 'Behördenaufbau, Organisation, Geschäftsverteilung, Zuständigkeiten'],
      summary: 'Erläutert für Dienstbehörden die Prüfung aller Beamtenfunktionen bis 31. März 2027 und die neuen Regeln für Ernennungen ab 1. Januar 2027. Enthält unverbindliche Muster für ein Prüfblatt je Funktion, den Ergebnisbericht an den Staatsrat und die Niederschrift über Diensteid oder Gelöbnis.',
      effectiveOverride: '2026-12-16',
      relatedNorms: ['dienstrechtsneuordnungsgesetz', 'landesbeamtengesetz', 'staatsverfassung-des-freistaates-ostdeutschland', 'ostdeutsches-besoldungsgesetz', 'beihilfehinweise-2027', 'bezuegehinweise-2027'],
      dateNote: 'Am 16. Dezember 2026 verkündet; die Bekanntmachung enthält keine eigene Inkrafttretensregel und gilt ab ihrer Verkündung. Sie bereitet das Gesetz zur Neuordnung des öffentlichen Dienstrechts vor, das am 1. Januar 2027 in Kraft tritt. Die Prüfung der Beamtenfunktionen ist nach Artikel 8 Absatz 3 dieses Gesetzes bis 31. März 2027 abzuschließen.',
      keywords: ['Verbeamtung', 'Beamtenverhältnis', 'Amtseid', 'Gelöbnis', 'Prüfblatt', 'Besoldungsordnung O'],
    },
  ],
  'StAnzO.|2026|71': [
    {
      slug: 'beihilfehinweise-2027',
      shortTitle: 'Beihilfehinweise 2027',
      shortTitleSource: 'official',
      type: 'bekanntmachung',
      pageCount: 6,
      pdfFileName: 'StAnzO. 2026 Nr. 71.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatsrat für Überfluss',
      responsibleMinistry: 'Staatssekretariat der Finanzen',
      subjects: ['Recht der im öffentlichen Dienst stehenden Personen', 'Krankenkassen, Unfallfürsorge'],
      summary: 'Informiert Beamt:innen und Versorgungsempfänger:innen über die ab Januar 2027 wählbare pauschale Beihilfe für gesetzlich Versicherte und die neue Eigenbeteiligung von 20 Prozent mit jährlicher Belastungsgrenze. Enthält freiwillige Muster für Antrag, Änderungsanzeige und Angaben zur Jahresabrechnung.',
      effectiveOverride: '2026-12-16',
      relatedNorms: ['landesbeamtengesetz', 'dienstrechtsneuordnungsgesetz', 'ostdeutsche-beihilfeverordnung', 'hinweise-dienstrechtsneuordnung', 'bezuegehinweise-2027', 'klarstellung-beihilfe-besoldungsstufe'],
      dateNote: 'Am 16. Dezember 2026 verkündet; die Bekanntmachung enthält keine eigene Inkrafttretensregel und gilt ab ihrer Verkündung. Sie erläutert § 80 Absatz 10 bis 12 des Ostdeutschen Beamtengesetzes und Artikel 9 Absatz 6 des Gesetzes zur Neuordnung des öffentlichen Dienstrechts, die am 1. Januar 2027 in Kraft treten. Die pauschale Beihilfe kann frühestens ab 1. Februar 2027 gezahlt werden.',
      sourceNotes: [{ label: 'Klarstellung vom 22. Dezember 2026 (StAnzO. Nr. 95 S. 2)', text: 'Ab 1. Januar 2027 liegt die jährliche Belastungsgrenze für beihilfeberechtigte Versorgungsempfänger:innen einschließlich Hinterbliebener mit Versorgungsbezügen bei 1,5 Prozent der Bruttoversorgungsbezüge. Für aktive Beamt:innen gilt eine Grenze von 2 Prozent der jährlichen Bruttodienstbezüge.' }],
      keywords: ['Pauschalbeihilfe', 'Belastungsgrenze', 'Selbstbehalt', 'gesetzliche Krankenversicherung', 'Krankheitskosten'],
    },
  ],
  'StAnzO.|2026|72': [
    {
      slug: 'bezuegehinweise-2027',
      shortTitle: 'Bezügehinweise 2027',
      shortTitleSource: 'official',
      type: 'bekanntmachung',
      pageCount: 5,
      pdfFileName: 'StAnzO. 2026 Nr. 72.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatsrat für Überfluss',
      responsibleMinistry: 'Staatssekretariat der Finanzen',
      subjects: ['Recht der im öffentlichen Dienst stehenden Personen'],
      summary: 'Erläutert die Umstellung von Besoldung und Versorgung zum 1. Januar 2027: feste Grundgehälter der Besoldungsordnung O, endgültige Stufen in der Besoldungsordnung A, die Neufestsetzung aller Ruhegehälter mit höchstens 60 Prozent und das Altersgeld beim Ausscheiden. Enthält Muster für Mitteilungen an die Bezügestelle und den Antrag auf Zahlung von Altersgeld.',
      effectiveOverride: '2026-12-16',
      relatedNorms: ['dienstrechtsneuordnungsgesetz', 'ostdeutsches-besoldungsgesetz', 'ostdeutsches-beamtenversorgungsgesetz', 'landesbeamtengesetz', 'hinweise-dienstrechtsneuordnung', 'beihilfehinweise-2027', 'klarstellung-beihilfe-besoldungsstufe'],
      dateNote: 'Am 16. Dezember 2026 verkündet; die Bekanntmachung enthält keine eigene Inkrafttretensregel und gilt ab ihrer Verkündung. Sie dient dem Vollzug der Artikel 3, 4 und 8 des Gesetzes zur Neuordnung des öffentlichen Dienstrechts, die am 1. Januar 2027 in Kraft treten; die Ruhegehälter werden ab diesem Tag von Amts wegen neu festgesetzt.',
      sourceNotes: [{ label: 'Klarstellung vom 22. Dezember 2026 (StAnzO. Nr. 95 S. 2)', text: 'In der Besoldungsordnung A zählt die am 31. Dezember 2026 rechtmäßig erreichte Stufe. Vom 1. Januar 2027 an entfallen alle weiteren zeitabhängigen Aufstiege, auch die erst für spätere Monate und Jahre vorgesehenen.' }],
      keywords: ['Besoldungsordnung O', 'Grundgehalt', 'Erfahrungsstufen', 'Ruhegehalt', 'Altersgeld', 'Pension'],
    },
  ],
  'StAnzO.|2026|73': [
    {
      slug: 'anlagerichtlinien-versorgungsfonds-ost',
      shortTitle: 'Anlagerichtlinien Versorgungsfonds Ost',
      shortTitleSource: 'official',
      type: 'verwaltungsvorschrift',
      pageCount: 4,
      pdfFileName: 'StAnzO. 2026 Nr. 73.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatssekretariat der Finanzen',
      responsibleMinistry: 'Staatssekretariat der Finanzen',
      subjects: ['Haushaltwesen, Rechnungshof', 'Geld- und Kreditwesen, Versicherungen', 'Recht der im öffentlichen Dienst stehenden Personen'],
      summary: 'Richtet den Versorgungsfonds Ost organisatorisch ein und regelt, wie die Bezügestellen die monatlichen Zuführungen ermitteln und melden. Legt fest, wie die Landesbank an der Elbe das Fondsvermögen anlegt, Risiken begrenzt und darüber berichtet.',
      effectiveOverride: '2026-12-17',
      relatedNorms: ['versorgungsfondsgesetz-ost', 'versorgungspauschalenverordnung', 'rohstoffwirtschafts-neuordnungsgesetz', 'anlageauftrag-generationenfonds-ost', 'ostdeutsches-landesbankgesetz'],
      dateNote: 'Am 16. Dezember 2026 verkündet; nach Nummer 5 tritt der Erlass am Tag nach seiner Veröffentlichung, also am 17. Dezember 2026, in Kraft. Die Regeln über die Zuführungen in Nummer 2 sind ab dem 1. Januar 2027 anzuwenden. Der Erlass beruht auf § 5 Absatz 1 und 6 des Versorgungsfondsgesetzes Ost und dient zugleich der Durchführung der Versorgungspauschalenverordnung.',
      keywords: ['Vermögensanlage', 'Beamtenversorgung', 'Pensionsvorsorge', 'Landesbank an der Elbe'],
    },
  ],
  'StAnzO.|2026|74': [
    {
      slug: 'bekanntmachung-kostenfreiheit-kita-und-schule',
      shortTitle: 'Hinweise zur Kostenfreiheit in Kita, Schule und Mensa',
      type: 'bekanntmachung',
      pageCount: 4,
      pdfFileName: 'StAnzO. 2026 Nr. 74.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatsrat für Wahrheit',
      responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft',
      subjects: ['Bildungswesen', 'Familie, Kinder'],
      summary: 'Gibt Kita- und Schulträgern Hinweise zur Umstellung auf beitrags- und entgeltfreie Betreuung und Verpflegung ab 1. Januar 2027. Macht Abrechnungsblätter für Verpflegung, Schulveranstaltungen, Hygieneartikel und das Mensa-Grundgericht der Studentenwerke bekannt.',
      effectiveOverride: '2026-12-16',
      relatedNorms: ['verpflegungserstattungsverordnung', 'kostenfreie-kindheit-und-soziale-teilhabe', 'kindertagesbetreuungsgesetz', 'ostdeutsches-schulgesetz', 'ostdeutsches-hochschulgesetz'],
      dateNote: 'Am 16. Dezember 2026 verkündet. Die Bekanntmachung enthält keine eigene Inkrafttretensregel; sie gilt für Leistungen ab dem 1. Januar 2027, die Hinweise zur Umstellung der Zahlungspläne sind bereits vor dem ersten Beitragseinzug des Jahres 2027 zu beachten. Die erste Monatsmeldung für Januar 2027 soll bis zum 15. Februar 2027 vorliegen, die erste Jahresabrechnung der Verpflegung bis zum 31. März 2028.',
      keywords: ['Kita-Beiträge', 'Schulessen', 'Grundgericht', 'Klassenfahrten', 'Hygieneartikel', 'Studentenwerk'],
    },
  ],
  'StAnzO.|2026|75': [
    {
      slug: 'bekanntmachung-beflaggung-2027',
      shortTitle: 'Beflaggung 2027 und Hoheitszeichenmuster',
      type: 'bekanntmachung',
      pageCount: 3,
      pdfFileName: 'StAnzO. 2026 Nr. 75.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatsrat für Frieden',
      responsibleMinistry: 'Staatssekretariat des Innern und für Staats- und Grenzsicherheit',
      subjects: ['Staatliche Organisation'],
      summary: 'Nennt die Beflaggungstage des Jahres 2027 einschließlich der Tage mit Trauerbeflaggung und zusätzlichen Flaggen, wiederholt die verbindlichen Farbwerte der Landesfarben und legt fest, wie die siegelführenden Stellen ihre Siegelbestände bis zum 30. Juni 2027 erstmals mit dem Siegelverzeichnis abgleichen.',
      effectiveOverride: '2026-12-16',
      relatedNorms: ['ostdeutsche-hoheitszeichenverordnung', 'ostdeutsches-hoheitszeichengesetz', 'besonderes-gesetz-zur-neuregelung-des-hoheitszeichenrechts', 'wahltagsverordnung-erste-bezirkstagswahl'],
      dateNote: 'Am 16. Dezember 2026 verkündet. Die Bekanntmachung enthält keine eigene Inkrafttretensregel; sie erläutert die Anwendung der Ostdeutschen Hoheitszeichenverordnung ab 1. Januar 2027 und bezieht sich mit dem Beflaggungskalender auf das Kalenderjahr 2027. Die erstmalige Prüfung der Siegelbestände ist bis zum 30. Juni 2027 abzuschließen.',
      keywords: ['Flaggentage', 'Volkstrauertag', 'Europaflagge', 'Staatssiegel', 'Siegelverzeichnis', 'Farbwerte'],
    },
  ],
  'StAnzO.|2026|76': [
    {
      slug: 'vwv-ausstattung-volkspolizei',
      shortTitle: 'VwV Ausstattung Volkspolizei',
      shortTitleSource: 'official',
      type: 'verwaltungsvorschrift',
      pageCount: 5,
      pdfFileName: 'StAnzO. 2026 Nr. 76.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatsrat für Frieden',
      responsibleMinistry: 'Staatsrat für Frieden',
      subjects: ['Sicherheitsrecht und Polizeirecht'],
      summary: 'Legt Mindeststandards für persönliche Schutzausrüstung, Dienstfahrzeuge und die Ausstattung der Polizeidienststellen sowie Fristen für deren Ersatz fest und regelt, wie die Bezirkspolizeidirektionen Kontaktpersonen vor Ort bestellen und deren Erreichbarkeit nach einem einheitlichen Muster veröffentlichen.',
      effectiveOverride: '2026-12-17',
      relatedNorms: ['volkspolizeiorganisationsgesetz', 'aenderung-volkspolizeiorganisationsgesetz', 'volkspolizei-erreichbarkeitsverordnung'],
      dateNote: 'Am 16. Dezember 2026 verkündet; tritt nach Abschnitt V am 17. Dezember 2026 in Kraft. Die zeitlichen Mindeststandards der Volkspolizei-Erreichbarkeitsverordnung gelten ab 1. Januar 2027. Kontaktpersonen und ihre Vertretungen sind bis zum 31. Dezember 2026 zu bestellen; der Ausstattungsbestand wird jährlich bis zum 31. März abgeglichen, der Bericht der Direktionen ist jährlich bis zum 30. April vorzulegen.',
      keywords: ['Schutzausrüstung', 'Dienstfahrzeuge', 'Kontaktbereichsbeamt:innen', 'Polizeiposten', 'Sprechzeiten'],
    },
  ],
  'StAnzO.|2026|77': [
    {
      slug: 'bekanntmachung-teilhabepass-ost',
      shortTitle: 'Ausgabe des Teilhabepasses Ost',
      type: 'bekanntmachung',
      pageCount: 4,
      pdfFileName: 'StAnzO. 2026 Nr. 77.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatsrätin für Liebe',
      responsibleMinistry: 'Staatssekretariat für Gesundheits- und Sozialwesen',
      subjects: ['Allgemeines zum Sozialwesen', 'Jugendhilfe', 'Sport', 'Kultur'],
      summary: 'Erläutert, wie der Teilhabepass Ost ab 1. Januar 2027 ohne Antrag bereitgestellt wird, wie ein kostenloser analoger Nachweis auch persönlich oder telefonisch verlangt werden kann und wie Kultur- und Sportangebote einbezogen werden. Macht Muster für Nachweise und für die Abrechnung der Kommunen und teilnehmenden Einrichtungen bekannt.',
      effectiveOverride: '2027-01-01',
      relatedNorms: ['teilhabepassverordnung', 'ostdeutsches-teilhabegesetz', 'kostenfreie-kindheit-und-soziale-teilhabe', 'ostdeutsches-sportfoerdergesetz', 'ostdeutsches-kulturpassgesetz'],
      dateNote: 'Am 16. Dezember 2026 verkündet. Die Hinweise und Muster gelten nach dem Einleitungssatz für die Anwendung des Ostdeutschen Teilhabegesetzes und der Teilhabepassverordnung ab dem 1. Januar 2027. Vor dem 1. Januar 2027 ausgestellte Nachweise und alte Sportpässe gelten bis zum Ende ihrer Gültigkeit fort. Familienservicestellen sind spätestens ab dem 1. Juli 2027, Jugendorte spätestens ab dem 1. Januar 2028 bereitzustellen; die Jugendhilfeplanung ist bis zum 30. Juni 2027 anzupassen. Die Änderung der Nummern 3 und 4 vom 22. Dezember 2026 gilt bereits ab dem ersten Anwendungstag.',
      keywords: ['Teilhabepass', 'Sozialpass Ost', 'Landessportpass Ost', 'Kulturpass', 'analoger Nachweis'],
    },
  ],
  'StAnzO.|2026|78': [
    {
      slug: 'bekanntmachung-abrechnungsmuster-verkehrsverbund',
      shortTitle: 'Abrechnungsmuster des Ostdeutschen Verkehrsverbundes',
      type: 'bekanntmachung',
      pageCount: 4,
      pdfFileName: 'StAnzO. 2026 Nr. 78.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatssekretariat für Mobilität und regionale Entwicklung',
      responsibleMinistry: 'Staatssekretariat für Mobilität und regionale Entwicklung',
      subjects: ['Verkehr', 'Finanzverwaltung, Finanzausgleich'],
      summary: 'Macht die Muster bekannt, mit denen der Ostdeutsche Verkehrsverbund ab 2027 Tarifunterdeckung, monatliche Abschläge, Grundumlage und Schlussabrechnung gegenüber dem Freistaat nachweist. Legt die ersten Abgabetermine für Januar 2027 und für die Jahresabrechnung 2027 fest.',
      effectiveOverride: '2027-01-01',
      relatedNorms: ['ostticket-ausgleichsverordnung', 'ostdeutsches-personennahverkehrsgesetz', 'bekanntmachung-ovv-tarif-und-anschlusssicherung'],
      dateNote: 'Am 16. Dezember 2026 verkündet. Die Muster dienen der Anwendung der Ostticket-Ausgleichsverordnung, die am 1. Januar 2027 in Kraft tritt; Leistungen vor dem 1. Januar 2027 sind abzugrenzen. Die Mengen- und Deckungsrechnung für Januar 2027 ist bis zum 15. Februar 2027, die vollständige Abrechnung für 2027 bis zum 30. Juni 2028 vorzulegen. Die Bekanntmachung ergeht im Einvernehmen mit dem Staatssekretariat der Finanzen. Ab 1. Januar 2027 sind nach der Änderung vom 22. Dezember 2026 keine zusätzlichen Jahresnachweise der Verkehrsunternehmen erforderlich.',
      keywords: ['Ost-Ticket', 'Grundumlage', 'OVV', 'Tarifausgleich', 'Abschläge'],
    },
  ],
  'StAnzO.|2026|79': [
    {
      slug: 'vwv-einsatzstatistik',
      shortTitle: 'VwV Einsatzstatistik',
      shortTitleSource: 'official',
      type: 'verwaltungsvorschrift',
      pageCount: 4,
      pdfFileName: 'StAnzO. 2026 Nr. 79.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatsrat für Frieden',
      responsibleMinistry: 'Staatsrat für Frieden',
      subjects: ['Sicherheitsrecht und Polizeirecht', 'Archivwesen, Statistik'],
      summary: 'Regelt, wie die oberste Polizeibehörde und die Kasernierte Grenzpolizei Einsätze, Zwangsanwendungen, Festnahmen, Verletzungen, Bodycam-Aktivierungen sowie Ausnahmen von Bodycam- und Kennzeichnungspflicht jährlich einheitlich zählen und der unabhängigen Polizei-Beschwerde- und Ermittlungsstelle bis zum 31. Januar ohne Personenbezug übermitteln.',
      effectiveOverride: '2026-12-17',
      relatedNorms: ['polizeibeschwerdestellengesetz', 'einfuehrung-polizeibeschwerdestellengesetz', 'ostdeutsches-polizeivollzugsdienstgesetz', 'volkspolizeiorganisationsgesetz', 'kasernierte-grenzpolizei-gesetz', 'go-beschwerdestelle'],
      dateNote: 'Am 16. Dezember 2026 verkündet; tritt nach Abschnitt V am 17. Dezember 2026 in Kraft. Der erste Bericht erfasst nur den Zeitraum vom 1. bis 31. Dezember 2026 und ist bis zum 31. Januar 2027 zu übermitteln; das entspricht Artikel 3 Absatz 4 des Einführungsgesetzes, nach dem die Statistikpflicht des § 18 Polizeibeschwerdestellengesetz erst für Zeiträume ab 1. Dezember 2026 gilt.',
      keywords: ['unmittelbarer Zwang', 'Schusswaffengebrauch', 'Bodycam', 'Festnahmen', 'Jahresbericht'],
    },
  ],
  'StAnzO.|2026|80': [
    {
      slug: 'anlageauftrag-generationenfonds-ost',
      shortTitle: 'Öffentlicher Anlageauftrag Generationenfonds Ost',
      type: 'verwaltungsvorschrift',
      pageCount: 5,
      pdfFileName: 'StAnzO. 2026 Nr. 80.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatssekretariat der Finanzen',
      responsibleMinistry: 'Staatssekretariat der Finanzen',
      subjects: ['Haushaltwesen, Rechnungshof', 'Geld- und Kreditwesen, Versicherungen'],
      summary: 'Beauftragt die Landesbank an der Elbe mit der Anlage des Zukunfts- und Generationenfonds Ost und legt Vergleichsmaßstab, Risikogrenzen, Prüfpflichten und Berichte fest. Veröffentlicht zugleich die Ausschlusskriterien, nach denen unter anderem Kohle-, Öl-, Gas- und Waffenunternehmen sowie Wertpapiere aus den Vereinigten Staaten ausgeschlossen sind.',
      effectiveOverride: '2026-12-17',
      relatedNorms: ['generationenfondsgesetz-ost', 'rohstoffwirtschafts-neuordnungsgesetz', 'anlagerichtlinien-versorgungsfonds-ost', 'ostdeutsches-rohstoffwerkegesetz', 'altersdividendengesetz-ost', 'ostdeutsches-landesbankgesetz', 'wirtschaftsplanungs-und-gemeinwirtschaftsgesetz'],
      dateNote: 'Am 16. Dezember 2026 verkündet; nach Abschnitt VI tritt der Anlageauftrag am Tag nach seiner Veröffentlichung, also am 17. Dezember 2026, in Kraft. Er beruht auf § 7 Absatz 1 und 2 des Generationenfondsgesetzes Ost; die Ausschlusskriterien und die Ausschlussliste in der Anlage werden nach § 6 Absatz 8 veröffentlicht und bei jeder Änderung fortgeschrieben.',
      keywords: ['Ausschlussliste', 'Vermögensanlage', 'Staatsfonds', 'Landesbank an der Elbe', 'Vergleichsindex'],
    },
  ],
  'StAnzO.|2026|81': [
    {
      slug: 'go-beschwerdestelle',
      shortTitle: 'GO Beschwerdestelle',
      shortTitleSource: 'official',
      type: 'verwaltungsvorschrift',
      pageCount: 4,
      pdfFileName: 'StAnzO. 2026 Nr. 81.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Leitung der unabhängigen Polizei-Beschwerde- und Ermittlungsstelle',
      responsibleMinistry: 'Staatsrat für Frieden',
      subjects: ['Sicherheitsrecht und Polizeirecht', 'Behördenaufbau, Organisation, Geschäftsverteilung, Zuständigkeiten'],
      summary: 'Regelt das Verfahren der unabhängigen Polizei-Beschwerde- und Ermittlungsstelle von der Eingangsbestätigung über Vorprüfung, Untersuchung und Abschluss bis zu Vertraulichkeit, Löschfristen und Jahresbericht. Beschwerden und Hinweise sind persönlich, schriftlich, telefonisch oder elektronisch und auch ohne Namensangabe möglich.',
      effectiveOverride: '2026-12-17',
      predecessor: 'Bisherige Geschäftsordnung der unabhängigen Polizei-Beschwerde- und Ermittlungsstelle, nach Artikel 3 Absatz 3 des Gesetzes zur Einführung der unabhängigen Polizei-Beschwerde- und Ermittlungsstelle vom 13. November 2026 (OGVBl. 2026 Nr. 88) übergangsweise fortgeltend',
      relatedNorms: ['polizeibeschwerdestellengesetz', 'einfuehrung-polizeibeschwerdestellengesetz', 'gesetz-uber-die-unabhangige-polizei-beschwerdeund-ermittlung-1e9bzwo', 'vwv-einsatzstatistik', 'beschwerdestellen-ermittlungspersonenverordnung', 'weisung-ermittlungspersonen'],
      dateNote: 'Am 16. Dezember 2026 verkündet; tritt nach § 8 am 17. Dezember 2026 in Kraft. Gleichzeitig tritt die bisherige, nach Artikel 3 Absatz 3 des Einführungsgesetzes übergangsweise fortgeltende Geschäftsordnung außer Kraft; damit ist die Geschäftsordnung vor Ablauf der Sechsmonatsfrist (1. Juni 2027) an das Polizeibeschwerdestellengesetz angepasst.',
      sourceNotes: [{ label: 'Bisherige Geschäftsordnung', text: 'Die mit dieser Geschäftsordnung außer Kraft gesetzte bisherige Geschäftsordnung der Beschwerdestelle wird ohne Datum und Fundstelle bezeichnet; eine veröffentlichte Fassung liegt nicht vor.' }],
      keywords: ['anonyme Hinweise', 'Eingangsbestätigung', 'Löschfristen', 'Jahresbericht', 'Fehlverhalten'],
    },
  ],
  'StAnzO.|2026|82': [
    {
      slug: 'weisung-ermittlungspersonen',
      shortTitle: 'Weisung Ermittlungspersonen',
      shortTitleSource: 'official',
      type: 'verwaltungsvorschrift',
      pageCount: 3,
      pdfFileName: 'StAnzO. 2026 Nr. 82.pdf',
      verifiedAt: '2026-12-16',
      enactingBody: 'Staatsrätin für Liebe',
      responsibleMinistry: 'Staatssekretariat für Rechtsstaatlichkeit und Justiz',
      subjects: ['Gerichtsverfassung und Berufsrecht', 'Sicherheitsrecht und Polizeirecht'],
      summary: 'Weist die Staatsanwaltschaften an, Ermittlungsaufträge in Verfahren gegen Bedienstete von Volkspolizei und Kasernierter Grenzpolizei nach Todesfällen, schweren Verletzungen, Schusswaffengebrauch gegen Personen oder Straftaten im Dienst gegen Leben, Gesundheit, Freiheit oder sexuelle Selbstbestimmung vorrangig an die Ermittlungspersonen der unabhängigen Polizei-Beschwerde- und Ermittlungsstelle zu richten. Sie regelt Prüfung, Zuweisung, begründete Ausnahmen und die Trennung strafprozessualer Aufträge von der Beschwerdeprüfung.',
      effectiveOverride: '2026-12-17',
      relatedNorms: ['polizeibeschwerdestellengesetz', 'beschwerdestellen-ermittlungspersonenverordnung', 'go-beschwerdestelle', 'organisationserlass-09-2026', 'vwv-organisationsstatut-der-staatsanwaltschaften'],
      dateNote: 'Am 16. Dezember 2026 verkündet; tritt nach Nummer 5 am 17. Dezember 2026 in Kraft und gilt für die ab diesem Tag erteilten Ermittlungsaufträge. Sie setzt § 13 Absatz 2 des Polizeibeschwerdestellengesetzes um und knüpft an die zugleich in Kraft tretende Beschwerdestellen-Ermittlungspersonenverordnung an.',
      keywords: ['Staatsanwaltschaft', 'Ermittlungsaufträge', 'Ermittlungsverfahren gegen Bedienstete', '§ 147 GVG'],
    },
  ],

  'StAnzO.|2026|83': [
    {
      slug: 'wahlerlass-2027',
      shortTitle: 'Wahlerlass 2027',
      shortTitleSource: 'official',
      type: 'verwaltungsvorschrift',
      pageCount: 4,
      verifiedAt: '2026-12-17',
      enactingBody: 'Staatsrat für Frieden',
      responsibleMinistry: 'Staatssekretariat des Innern und für Staats- und Grenzsicherheit',
      subjects: ['Kommunalrecht'],
      summary: 'Regelt die Vorbereitung der ersten Bezirkstagswahlen und der verbundenen Kommunalwahlen. Die örtlichen Stellen müssen die Wahlen bis zum 21. Dezember 2026 öffentlich bekannt machen. Die Anlage enthält ein Muster dafür. Wahlvorschläge müssen bis zum 14. Januar 2027 um 18 Uhr eingehen.',
      effectiveOverride: '2026-12-17',
      relatedNorms: ['wahltagsverordnung-erste-bezirkstagswahl', 'kommunalwahlgesetz', 'ostdeutsche-kommunalwahlordnung', 'ostdeutsches-kreis-und-bezirksneuordnungsgesetz', 'ostdeutsche-bezirksordnung'],
      keywords: ['Wahlvorschläge', 'Wahlbekanntmachung', 'Wahlkreise', 'Kreistagswahl', 'Stadtratswahl'],
    },
  ],
  'StAnzO.|2026|84': [
    {
      slug: 'bekanntmachung-kritis-erstbestimmung',
      shortTitle: 'KRITIS-Erstbestimmung und Registrierung',
      type: 'bekanntmachung',
      pageCount: 4,
      verifiedAt: '2026-12-17',
      enactingBody: 'Staatsrat für Frieden',
      responsibleMinistry: 'Staatsrat für Frieden',
      subjects: ['Sicherheitsrecht und Polizeirecht', 'Rettungsdienst, Katastrophenschutz, Brandschutz, Feuerwehr'],
      summary: 'Erläutert die erstmalige Bestimmung kritischer Infrastrukturen, das nicht öffentliche Register und die Meldewege bei erheblichen Störungen. Die Anlage nennt die Angaben für die Registrierung.',
      effectiveOverride: '2026-12-17',
      relatedNorms: ['ostdeutsche-kritis-verordnung', 'ostdeutsches-kritis-gesetz', 'einfuehrung-ostdeutsches-kritis-gesetz'],
      dateNote: 'Die Erstbestimmung erfolgte am 17. Dezember 2026. Das Register wird ab 1. Januar 2027 geführt. Erst dann gelten die §§ 4 bis 14 des KRITIS-Gesetzes. Für die Erstbestimmung sind die Registrierungsangaben bis zum 17. März 2027 zu übermitteln. Die erste regelmäßige Neubewertung erfolgt am 1. April 2027. Für bis Ende 2026 durch Verordnung bestimmte Infrastrukturen sind Risikoanalyse und Resilienzplan bis zum 30. Juni 2027 zu erstellen.',
      keywords: ['Risikoanalyse', 'Resilienzplan', 'Schwellenwerte', 'Störungsmeldung'],
    },
  ],
  'StAnzO.|2026|85': [
    {
      slug: 'bekanntmachung-erstwahl-rohstoffwerke',
      shortTitle: 'Wahlausschreiben der Ostdeutschen Rohstoffwerke',
      type: 'bekanntmachung',
      pageCount: 4,
      verifiedAt: '2026-12-17',
      enactingBody: 'Wahlleitung für die Erstwahl der Ostdeutschen Rohstoffwerke',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft',
      subjects: ['Bergbau, Energiewirtschaft, Wasserwirtschaft', 'Behördenaufbau, Organisation, Geschäftsverteilung, Zuständigkeiten'],
      summary: 'Die Beschäftigten wählen vier Mitglieder des Verwaltungsrats, die betroffenen Gebietskörperschaften ein gemeinsames Mitglied. Die Wahlleitung lädt die Gemeinden, Landkreise und Bezirke zur Wahlversammlung in Dresden ein.',
      effectiveOverride: '2026-12-17',
      relatedNorms: ['rohstoffwerke-erstwahlverordnung', 'ostdeutsches-rohstoffwerkegesetz', 'rohstoffwirtschafts-neuordnungsgesetz'],
      dateNote: 'Am 17. Dezember 2026 bekannt gemacht. Einsicht vom 23. bis 27. Dezember, Einsprüche bis 27. Dezember, Entscheidungen darüber bis 28. Dezember um 12 Uhr. Wahlvorschläge bis 29. Dezember, Berichtigungen bis 30. Dezember und Bekanntgabe der zugelassenen Vorschläge bis 31. Dezember 2026. Vorzeitige persönliche Stimmabgabe für Beschäftigte am 2. Januar 2027. Beide Wahlen finden am 4. Januar 2027 statt.',
      keywords: ['Erstwahl ORW', 'Briefwahl', 'Wahlvorschläge', 'Mitbestimmung'],
    },
  ],
  'StAnzO.|2026|86': [
    {
      slug: 'bekanntmachung-eintragung-energiegesellschaft',
      shortTitle: 'Eintragung und Gesellschaftsvertrag der Ostdeutschen Energiegesellschaft mbH',
      type: 'bekanntmachung',
      pageCount: 16,
      verifiedAt: '2026-12-17',
      enactingBody: 'Vorstand der Landesenergiewerke Ost',
      responsibleMinistry: 'Landesenergiewerke Ost AöR',
      subjects: ['Bergbau, Energiewirtschaft, Wasserwirtschaft', 'Behördenaufbau, Organisation, Geschäftsverteilung, Zuständigkeiten'],
      summary: 'Das Amtsgericht Leipzig hat die Ostdeutsche Energiegesellschaft mbH unter HRB 90270 eingetragen. Die Landesenergiewerke Ost halten den einzigen Geschäftsanteil von 1.000.000 Euro. Der Gesellschaftsvertrag in der Anlage regelt den öffentlichen Auftrag, die Vermögensbindung, die Organe und die Beteiligung an Windenergieprojekten.',
      effectiveOverride: '2026-12-17',
      relatedNorms: ['landesenergiewerke-gesetz', 'windenergie-und-energiegesellschaft', 'satzung-landesenergiewerke-ost', 'leitlinie-windenergieausbau-landesenergiewerke', 'gemeinvermoegensschutzgesetz'],
      dateNote: 'Die notarielle Beurkundung des Gesellschaftsvertrags, die Eintragung und die Bekanntmachung nach § 3a Absatz 5 des Landesenergiewerke-Gesetzes erfolgten am 17. Dezember 2026. Der Vertrag ist ab Seite 3 als Anlage abgedruckt.',
      keywords: ['HRB 90270', 'Handelsregister', 'Stammkapital', 'Windenergie', 'Aufsichtsrat'],
    },
  ],
  'StAnzO.|2026|87': [
    {
      slug: 'erlass-koordinierungsstelle-nachbarschaft',
      shortTitle: 'Erlass zur Koordinierungsstelle Nachbarschaft',
      type: 'verwaltungsvorschrift',
      pageCount: 4,
      verifiedAt: '2026-12-17',
      enactingBody: 'Staatsrat für Frieden',
      responsibleMinistry: 'Staatssekretariat für Völkerfreundschaft und Nachbarschaftspolitik',
      subjects: ['Staatsverträge, Abkommen, Durchführung völkerrechtlicher und zwischenstaatlicher Vereinbarungen, Auslandsbeziehungen', 'Kommunalrecht', 'Rettungsdienst, Katastrophenschutz, Brandschutz, Feuerwehr'],
      summary: 'Bestimmt die Aufgaben der Koordinierungsstelle nach § 5 des Nachbarschaftsgesetzes. Sie vermittelt Kontakte zu polnischen und tschechischen Behörden und führt das Verzeichnis der Verwaltungsvereinbarungen. Die Anlage enthält den Erfassungsbogen.',
      effectiveOverride: '2027-01-01',
      relatedNorms: ['nachbarschaftsgesetz', 'einfuehrung-nachbarschaftsgesetz', 'staatsverfassung-des-freistaates-ostdeutschland'],
      dateNote: 'Am 17. Dezember 2026 verkündet. Der Erlass tritt nach Nummer 6 am 1. Januar 2027 in Kraft. An diesem Tag wird die Koordinierungsstelle nach Nummer 1 eingerichtet. Der erste Abgleich der laufenden Vereinbarungen soll bis zum 31. März 2027 abgeschlossen sein.',
      keywords: ['Verwaltungsvereinbarungen', 'Erfassungsbogen', 'Notrufe', 'Grenzlandkreise'],
    },
  ],

  'OGVBl.|2026|100': [
    {
      slug: 'dienstrechtsneuordnungsgesetz',
      shortTitle: 'Dienstrechtsneuordnungsgesetz',
      type: 'aenderungsvorschrift',
      pageCount: 31,
      pdfFileName: 'OGVBl. 2026 Nr. 100.pdf',
      verifiedAt: '2026-12-14',
      enactingBody: 'Volkskammer des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat des Innern und für Staats- und Grenzsicherheit',
      subjects: ['Recht der im öffentlichen Dienst stehenden Personen', 'Verfassungsrecht', 'Bildungswesen', 'Haushaltwesen, Rechnungshof'],
      summary: 'Ändert den Diensteid, begrenzt neue Beamtenverhältnisse und führt die Besoldungsordnung O ein. Regelt auch die Versorgung, die Beschäftigung an Hochschulen und die Amtsbezüge der Rechnungshofleitung und der Staatssekretär:innen.',
      affectedNorms: ['staatsverfassung-des-freistaates-ostdeutschland', 'landesbeamtengesetz', 'ostdeutsches-besoldungsgesetz', 'ostdeutsches-beamtenversorgungsgesetz', 'ostdeutsches-hochschulgesetz', 'rechnungshofgesetz-2026'],
      sourceNotes: [{ label: 'Anlagen zur Besoldung', text: 'Nach OGVBl. 2026 Nr. 120 Ziffer 9 beziehen sich Anhang 1 und 2 auf Artikel 3 Nummer 9 und 10.' }],
      keywords: ['Diensteid', 'Besoldungsordnung O', 'Ruhegehalt'],
    },
    {
      slug: 'staatssekretaersgesetz',
      shortTitle: 'Staatssekretärsgesetz',
      abbr: 'StSG',
      type: 'gesetz',
      pages: '22–23',
      pageCount: 31,
      pdfFileName: 'OGVBl. 2026 Nr. 100.pdf',
      verifiedAt: '2026-12-14',
      enactingBody: 'Volkskammer des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat des Innern und für Staats- und Grenzsicherheit',
      subjects: ['Recht der im öffentlichen Dienst stehenden Personen', 'Staatliche Organisation'],
      summary: 'Regelt die Beiordnung, die Amtsdauer und die Vergütung von Staatssekretär:innen sowie den Übergang für bereits berufene Beamt:innen.',
      relatedNorms: ['dienstrechtsneuordnungsgesetz', 'ostdeutsches-besoldungsgesetz'],
    },
  ],
  'OGVBl.|2026|101': [
    {
      slug: 'windenergie-und-energiegesellschaft',
      shortTitle: 'Gesetz zur öffentlichen Windenergieerzeugung',
      type: 'aenderungsvorschrift',
      pageCount: 10,
      pdfFileName: 'OGVBl. 2026 Nr. 101.pdf',
      verifiedAt: '2026-12-14',
      enactingBody: 'Volkskammer des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat für Nachhaltigkeit, Energie und Land-, Forst- und Küstenwirtschaft',
      subjects: ['Bergbau, Energiewirtschaft, Wasserwirtschaft', 'Haushaltwesen, Rechnungshof'],
      summary: 'Beauftragt die Landesenergiewerke Ost mit der Gründung der Ostdeutschen Energiegesellschaft. Regelt Beteiligungen an Windenergieprojekten, die Ausbauleitlinie und die Finanzierung über das Sondervermögen.',
      affectedNorms: ['landesenergiewerke-gesetz', 'energie-und-waermefinanzierungsgesetz'],
      keywords: ['Windkraft', 'Projektgesellschaften'],
    },
  ],
  'OGVBl.|2026|102': [
    {
      slug: 'mittelstand-und-selbstaendigkeit',
      shortTitle: 'Mittelstands- und Selbständigenhilfegesetz',
      type: 'aenderungsvorschrift',
      pageCount: 24,
      pdfFileName: 'OGVBl. 2026 Nr. 102.pdf',
      verifiedAt: '2026-12-14',
      enactingBody: 'Volkskammer des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft',
      subjects: ['Öffentliches Auftragswesen', 'Gewerbe- und Berufsrecht', 'Allgemeines zum Sozialwesen', 'Geld- und Kreditwesen, Versicherungen'],
      summary: 'Führt Hilfen für Selbständige ein, erleichtert den Zugang zu öffentlichen Aufträgen und passt Nachweise, Zahlungsfristen und die Aufgaben der Aufbaubank an.',
      affectedNorms: ['ostdeutsches-vergabegesetz', 'ostdeutsches-tariftreueund-vergabegesetz', 'gesetz-zur-errichtung-der-ostdeutschen-aufbaubank-foerderbank'],
      effectiveOverride: '2026-12-15',
      dateNote: 'Nach Artikel 7 gelten die Artikel 3, 5 und 6 ab 15. Dezember 2026, die Artikel 2 und 4 ab 1. Februar 2027 und Artikel 1 ab 1. März 2027.',
    },
    {
      slug: 'selbstaendigenhilfegesetz',
      shortTitle: 'Selbständigenhilfegesetz',
      abbr: 'SelbHG',
      type: 'gesetz',
      pages: '2–15',
      pageCount: 24,
      pdfFileName: 'OGVBl. 2026 Nr. 102.pdf',
      verifiedAt: '2026-12-14',
      enactingBody: 'Volkskammer des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft',
      subjects: ['Allgemeines zum Sozialwesen', 'Gewerbe- und Berufsrecht', 'Familie, Kinder'],
      summary: 'Regelt die persönliche Sicherungshilfe und die Betriebshilfe bei Mutterschaft und krankheitsbedingter Arbeitsunfähigkeit sowie das Antragsverfahren bei der Ostdeutschen Aufbaubank.',
      relatedNorms: ['mittelstand-und-selbstaendigkeit', 'gesetz-zur-errichtung-der-ostdeutschen-aufbaubank-foerderbank'],
      effectiveOverride: '2027-03-01',
      dateNote: 'Das Gesetz tritt am 1. März 2027 in Kraft. Die Übergangsvorschrift in Artikel 2 des Einführungsgesetzes gilt ab 1. Februar 2027.',
      keywords: ['Betriebshilfe', 'Sicherungshilfe'],
    },
  ],
  'OGVBl.|2026|103': [
    {
      slug: 'aenderung-volkspolizeiorganisationsgesetz',
      shortTitle: 'Änderung des Volkspolizeiorganisationsgesetzes',
      type: 'aenderungsvorschrift',
      pageCount: 3,
      pdfFileName: 'OGVBl. 2026 Nr. 103.pdf',
      verifiedAt: '2026-12-14',
      enactingBody: 'Volkskammer des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatsrat für Frieden',
      subjects: ['Sicherheitsrecht und Polizeirecht'],
      summary: 'Überträgt der Bereitschaftspolizei den staatlichen Ehren- und Musikdienst und regelt, wann die Polizeiorganisationsverordnung fortgilt.',
      affectedNorms: ['volkspolizeiorganisationsgesetz'],
      keywords: ['Ehrenkompanie', 'Staatsmusikkorps'],
    },
  ],
  'OGVBl.|2026|104': [
    {
      slug: 'ausbau-oeffentliche-gastronomie',
      shortTitle: 'Gesetz zum Ausbau der öffentlichen Gastronomie',
      type: 'aenderungsvorschrift',
      pageCount: 16,
      pdfFileName: 'OGVBl. 2026 Nr. 104.pdf',
      verifiedAt: '2026-12-14',
      enactingBody: 'Volkskammer des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft',
      subjects: ['Gewerbe- und Berufsrecht', 'Haushaltwesen, Rechnungshof', 'Verfassungsrecht'],
      summary: 'Erweitert den Versorgungsauftrag der Handelsorganisation Ost, regelt die Gründung der HO Gastronomie GmbH und führt ein Gesetz zur Vergesellschaftung in der Systemgastronomie ein.',
      affectedNorms: ['handelsorganisationsgesetz', 'gemeinvermoegensschutzgesetz', 'vergesellschaftungsrahmengesetz'],
      keywords: ['Fresswürfel', 'Gemeineigentum'],
    },
    {
      slug: 'systemgastronomie-vergesellschaftungsgesetz',
      shortTitle: 'Systemgastronomie-Vergesellschaftungsgesetz',
      abbr: 'SysGastVergG',
      type: 'gesetz',
      pages: '7–16',
      pageCount: 16,
      pdfFileName: 'OGVBl. 2026 Nr. 104.pdf',
      verifiedAt: '2026-12-14',
      enactingBody: 'Volkskammer des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft',
      subjects: ['Gewerbe- und Berufsrecht', 'Verfassungsrecht'],
      summary: 'Bestimmt die betroffenen Betriebe und Vermögensgegenstände, die Überführung in Gemeineigentum, den Weiterbetrieb, die Entschädigung und den Rechtsschutz.',
      relatedNorms: ['ausbau-oeffentliche-gastronomie', 'handelsorganisationsgesetz', 'gemeinvermoegensschutzgesetz', 'vergesellschaftungsrahmengesetz'],
      dateNote: 'Das Gesetz tritt am 15. Dezember 2026 in Kraft. Bestandsstichtag ist der 15. Dezember 2026, Überführungsstichtag der 1. Januar 2027 (§ 4).',
    },
  ],
  'OGVBl.|2026|105': [
    {
      slug: 'einfuehrung-jugendaustauschgesetz',
      shortTitle: 'Einführungsgesetz zum Jugendaustausch',
      type: 'aenderungsvorschrift',
      pageCount: 5,
      pdfFileName: 'OGVBl. 2026 Nr. 105.pdf',
      verifiedAt: '2026-12-14',
      enactingBody: 'Volkskammer des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft',
      subjects: ['Jugendhilfe', 'Bildungswesen', 'Staatsverträge, Abkommen, Durchführung völkerrechtlicher und zwischenstaatlicher Vereinbarungen, Auslandsbeziehungen'],
      summary: 'Führt das Jugendaustauschgesetz ein und bestimmt getrennte Starttermine für das Landesprogramm und die weiteren Maßnahmen.',
      effectiveOverride: '2027-01-01',
      dateNote: 'Nach Artikel 2 tritt § 2 des Jugendaustauschgesetzes am 1. Januar 2027 in Kraft. Die übrigen Vorschriften gelten ab 1. August 2027.',
    },
    {
      slug: 'jugendaustauschgesetz',
      initialProvisionLabels: ['§ 2'],
      fullEffectiveDate: '2027-08-01',
      shortTitle: 'Jugendaustauschgesetz',
      abbr: 'OstJugAustG',
      type: 'gesetz',
      pages: '2–4',
      pageCount: 5,
      pdfFileName: 'OGVBl. 2026 Nr. 105.pdf',
      verifiedAt: '2026-12-14',
      enactingBody: 'Volkskammer des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft',
      subjects: ['Jugendhilfe', 'Bildungswesen', 'Staatsverträge, Abkommen, Durchführung völkerrechtlicher und zwischenstaatlicher Vereinbarungen, Auslandsbeziehungen'],
      summary: 'Regelt das Landesprogramm für internationale Begegnungen, den Austauschfonds, die Beratung an Schulen und die Freistellung für ehrenamtliche Betreuung.',
      relatedNorms: ['einfuehrung-jugendaustauschgesetz'],
      effectiveOverride: '2027-01-01',
      dateNote: 'Nach Artikel 2 tritt § 2 des Jugendaustauschgesetzes am 1. Januar 2027 in Kraft. Die übrigen Vorschriften gelten ab 1. August 2027.',
      keywords: ['Austauschfonds', 'Schulpartnerschaften'],
    },
  ],
  'OGVBl.|2026|106': [
    {
      slug: 'einfuehrung-voelkerfreundschaftsgesetz',
      shortTitle: 'Einführungsgesetz zur Völkerfreundschaft',
      type: 'aenderungsvorschrift',
      pageCount: 5,
      pdfFileName: 'OGVBl. 2026 Nr. 106.pdf',
      verifiedAt: '2026-12-14',
      enactingBody: 'Volkskammer des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat für Völkerfreundschaft und Nachbarschaftspolitik',
      subjects: ['Staatsverträge, Abkommen, Durchführung völkerrechtlicher und zwischenstaatlicher Vereinbarungen, Auslandsbeziehungen', 'Kommunalrecht'],
      summary: 'Führt das Völkerfreundschaftsgesetz ein und bestimmt, wann die Regelungen über internationale Partnerschaften in Kraft treten.',
    },
    {
      slug: 'voelkerfreundschaftsgesetz',
      shortTitle: 'Völkerfreundschaftsgesetz',
      abbr: 'OstVFG',
      type: 'gesetz',
      pages: '2–5',
      pageCount: 5,
      pdfFileName: 'OGVBl. 2026 Nr. 106.pdf',
      verifiedAt: '2026-12-14',
      enactingBody: 'Volkskammer des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat für Völkerfreundschaft und Nachbarschaftspolitik',
      subjects: ['Staatsverträge, Abkommen, Durchführung völkerrechtlicher und zwischenstaatlicher Vereinbarungen, Auslandsbeziehungen', 'Kommunalrecht'],
      summary: 'Regelt regionale, kommunale und zivilgesellschaftliche Partnerschaften, die Bestellung einer beauftragten Person und die Bildung eines Beirats. Der 9. Mai wird Tag der Völkerfreundschaft.',
      relatedNorms: ['einfuehrung-voelkerfreundschaftsgesetz'],
    },
  ],
  'OGVBl.|2026|107': [
    {
      slug: 'einfuehrung-nachbarschaftsgesetz',
      shortTitle: 'Einführungsgesetz zum Nachbarschaftsgesetz',
      type: 'aenderungsvorschrift',
      pageCount: 4,
      pdfFileName: 'OGVBl. 2026 Nr. 107.pdf',
      verifiedAt: '2026-12-14',
      enactingBody: 'Volkskammer des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat für Völkerfreundschaft und Nachbarschaftspolitik',
      subjects: ['Staatsverträge, Abkommen, Durchführung völkerrechtlicher und zwischenstaatlicher Vereinbarungen, Auslandsbeziehungen', 'Kommunalrecht', 'Rettungsdienst, Katastrophenschutz, Brandschutz, Feuerwehr'],
      summary: 'Führt das Nachbarschaftsgesetz für die Zusammenarbeit mit Polen und Tschechien ein und regelt sein Inkrafttreten.',
    },
    {
      slug: 'nachbarschaftsgesetz',
      shortTitle: 'Nachbarschaftsgesetz',
      abbr: 'OstNachbG',
      type: 'gesetz',
      pages: '2–4',
      pageCount: 4,
      pdfFileName: 'OGVBl. 2026 Nr. 107.pdf',
      verifiedAt: '2026-12-14',
      enactingBody: 'Volkskammer des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat für Völkerfreundschaft und Nachbarschaftspolitik',
      subjects: ['Staatsverträge, Abkommen, Durchführung völkerrechtlicher und zwischenstaatlicher Vereinbarungen, Auslandsbeziehungen', 'Kommunalrecht', 'Rettungsdienst, Katastrophenschutz, Brandschutz, Feuerwehr'],
      summary: 'Bestimmt die Nachbarsprachen und Grenzlandkreise und regelt den grenzüberschreitenden Rettungsdienst, gemeinsame Einrichtungen und eine Koordinierungsstelle.',
      relatedNorms: ['einfuehrung-nachbarschaftsgesetz'],
      keywords: ['Polnisch', 'Tschechisch'],
    },
  ],
  'OGVBl.|2026|85': [
  {
    "pageCount": 4,
    "pdfFileName": "OGVBl. 2026 Nr. 85.pdf",
    "verifiedAt": "2026-11-13",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "responsibleMinistry": "Staatsrat für Frieden",
    "subjects": [
      "Sicherheitsrecht und Polizeirecht"
    ],
    "slug": "volkspolizei-bezeichnungsgesetz",
    "shortTitle": "Gesetz über die Bezeichnung der Polizei des Freistaates Ostdeutschland als Volkspolizei",
    "type": "aenderungsvorschrift",
    "summary": "Führt die amtliche Bezeichnung Volkspolizei ein, benennt die Hochschule der Polizei in Hochschule der Volkspolizei (FH) um und regelt die Freigabe besonderer Waffen beim Einsatz der Kasernierten Grenzpolizei.",
    "affectedNorms": [
      "ostdeutsches-polizeivollzugsdienstgesetz",
      "ostdeutsches-polizeifachhochschulgesetz",
      "vo-bezeichnung-hochschulgrade-fh-polizei"
    ]
  }
],
  'OGVBl.|2026|86': [
  {
    "pageCount": 12,
    "pdfFileName": "OGVBl. 2026 Nr. 86.pdf",
    "verifiedAt": "2026-11-13",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "responsibleMinistry": "Staatsrat für Frieden",
    "subjects": [
      "Sicherheitsrecht und Polizeirecht"
    ],
    "slug": "volkspolizei-organisationsreform",
    "shortTitle": "Gesetz über die Organisation der Volkspolizei des Freistaates Ostdeutschland und zur Stärkung der bürgernahen Polizeiarbeit",
    "type": "aenderungsvorschrift",
    "summary": "Ordnet Aufbau und Zuständigkeiten der Volkspolizei neu und stärkt örtliche Erreichbarkeit, Kennzeichnung und parlamentarische Berichte.",
    "affectedNorms": [
      "ostdeutsches-polizeivollzugsdienstgesetz",
      "landesjugendhilfegesetz",
      "ostdeutsches-informationssicherheitsgesetz",
      "ostdeutsches-besoldungsgesetz",
      "kasernierte-grenzpolizei-gesetz"
    ]
  },
  {
    "pageCount": 12,
    "pdfFileName": "OGVBl. 2026 Nr. 86.pdf",
    "verifiedAt": "2026-11-13",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "responsibleMinistry": "Staatsrat für Frieden",
    "subjects": [
      "Sicherheitsrecht und Polizeirecht"
    ],
    "pages": "2–9",
    "slug": "volkspolizeiorganisationsgesetz",
    "shortTitle": "Volkspolizeiorganisationsgesetz",
    "abbr": "VPOG",
    "type": "gesetz",
    "summary": "Ordnet Aufbau und Zuständigkeiten der Volkspolizei neu und stärkt örtliche Erreichbarkeit, Kennzeichnung und parlamentarische Berichte."
  }
],
  'OGVBl.|2026|87': [
  {
    "pageCount": 4,
    "pdfFileName": "OGVBl. 2026 Nr. 87.pdf",
    "verifiedAt": "2026-11-13",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "responsibleMinistry": "Staatsrat für Frieden",
    "subjects": [
      "Sicherheitsrecht und Polizeirecht"
    ],
    "slug": "polizeiausbildungsreformgesetz",
    "shortTitle": "Gesetz zur Reform der Polizeiausbildung",
    "type": "aenderungsvorschrift",
    "summary": "Verankert Pflichtkompetenzen, Fortbildung, Führungsqualifizierung und unabhängige Evaluation in der Polizeiausbildung.",
    "affectedNorms": [
      "ostdeutsches-polizeifachhochschulgesetz"
    ]
  }
],
  'OGVBl.|2026|88': [
  {
    "pageCount": 10,
    "pdfFileName": "OGVBl. 2026 Nr. 88.pdf",
    "verifiedAt": "2026-11-13",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "responsibleMinistry": "Staatsrat für Frieden",
    "subjects": [
      "Sicherheitsrecht und Polizeirecht"
    ],
    "slug": "einfuehrung-polizeibeschwerdestellengesetz",
    "shortTitle": "Gesetz zur Einführung der unabhängigen Polizei-Beschwerde- und Ermittlungsstelle",
    "type": "aenderungsvorschrift",
    "summary": "Regelt die unabhängige Beschwerdestelle und ihre Überleitung sowie die entsprechende Änderung des Polizeivollzugsdienstgesetzes.",
    "affectedNorms": [
      "ostdeutsches-polizeivollzugsdienstgesetz"
    ]
  },
  {
    "pageCount": 10,
    "pdfFileName": "OGVBl. 2026 Nr. 88.pdf",
    "verifiedAt": "2026-11-13",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "responsibleMinistry": "Staatsrat für Frieden",
    "subjects": [
      "Sicherheitsrecht und Polizeirecht"
    ],
    "pages": "2–9",
    "slug": "polizeibeschwerdestellengesetz",
    "shortTitle": "Polizeibeschwerdestellengesetz",
    "abbr": "PolBeschStG",
    "type": "gesetz",
    "summary": "Regelt Rechtsstellung, Unabhängigkeit, Wahl und Abberufung der Leitung der unabhängigen Polizei-Beschwerde- und Ermittlungsstelle bei der Volkskammer sowie Beschwerden, Untersuchungen, Befugnisse, Datenverarbeitung und Berichtspflichten."
  }
],
  'OGVBl.|2026|89': [
  {
    "pageCount": 9,
    "pdfFileName": "OGVBl. 2026 Nr. 89.pdf",
    "verifiedAt": "2026-11-13",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "responsibleMinistry": "Staatsrat für Frieden",
    "subjects": [
      "Sicherheitsrecht und Polizeirecht"
    ],
    "slug": "einfuehrung-polizeidigitalisierungsgesetz",
    "shortTitle": "Gesetz zur Digitalisierung der Volkspolizei des Freistaates Ostdeutschland",
    "type": "aenderungsvorschrift",
    "summary": "Führt Vorgaben zur digitalen Polizeiarbeit mit Datenschutz, Informationssicherheit und gestaffelten Umsetzungsfristen ein."
  },
  {
    "pageCount": 9,
    "pdfFileName": "OGVBl. 2026 Nr. 89.pdf",
    "verifiedAt": "2026-11-13",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "responsibleMinistry": "Staatsrat für Frieden",
    "subjects": [
      "Sicherheitsrecht und Polizeirecht"
    ],
    "pages": "2–8",
    "slug": "polizeidigitalisierungsgesetz",
    "shortTitle": "Polizeidigitalisierungsgesetz",
    "abbr": "PolDigG",
    "type": "gesetz",
    "summary": "Führt Vorgaben zur digitalen Polizeiarbeit mit Datenschutz, Informationssicherheit und gestaffelten Umsetzungsfristen ein."
  }
],
  'OGVBl.|2026|90': [
  {
    "pageCount": 6,
    "pdfFileName": "OGVBl. 2026 Nr. 90.pdf",
    "verifiedAt": "2026-11-13",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "responsibleMinistry": "Staatsrat für Frieden",
    "subjects": [
      "Sicherheitsrecht und Polizeirecht"
    ],
    "slug": "einfuehrung-ostdeutsches-sicherheitsgesetz",
    "shortTitle": "Gesetz über die Einführung eines Ostdeutschen Sicherheitsgesetzes",
    "type": "aenderungsvorschrift",
    "summary": "Schafft den gesetzlichen Rahmen für Sicherheitskabinett, gemeinsames Lagezentrum und die Bewältigung von Sicherheitskrisen."
  },
  {
    "pageCount": 6,
    "pdfFileName": "OGVBl. 2026 Nr. 90.pdf",
    "verifiedAt": "2026-11-13",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "responsibleMinistry": "Staatsrat für Frieden",
    "subjects": [
      "Sicherheitsrecht und Polizeirecht"
    ],
    "pages": "2–6",
    "slug": "ostdeutsches-sicherheitsgesetz",
    "shortTitle": "Ostdeutsches Sicherheitsgesetz",
    "shortTitleSource": "official",
    "type": "gesetz",
    "summary": "Schafft den gesetzlichen Rahmen für Sicherheitskabinett, gemeinsames Lagezentrum und die Bewältigung von Sicherheitskrisen."
  }
],
  'OGVBl.|2026|91': [
  {
    "pageCount": 8,
    "pdfFileName": "OGVBl. 2026 Nr. 91.pdf",
    "verifiedAt": "2026-11-13",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "responsibleMinistry": "Staatsrat für Frieden",
    "subjects": [
      "Sicherheitsrecht und Polizeirecht"
    ],
    "slug": "einfuehrung-staatsschutzamt-errichtungsgesetz",
    "shortTitle": "Gesetz zur Einführung eines Staatsschutzamt-Errichtungsgesetzes",
    "type": "aenderungsvorschrift",
    "summary": "Errichtet das Landesamt für Staatsschutz und regelt Organisation, Aufsicht, Befugnisse und den Übergang des Verfassungsschutzamtes."
  },
  {
    "pageCount": 8,
    "pdfFileName": "OGVBl. 2026 Nr. 91.pdf",
    "verifiedAt": "2026-11-13",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "responsibleMinistry": "Staatsrat für Frieden",
    "subjects": [
      "Sicherheitsrecht und Polizeirecht"
    ],
    "pages": "2–7",
    "slug": "staatsschutzamt-errichtungsgesetz",
    "shortTitle": "Staatsschutzamt-Errichtungsgesetz",
    "abbr": "LfStErrG",
    "type": "gesetz",
    "summary": "Errichtet das Landesamt für Staatsschutz und regelt Organisation, Aufsicht, Befugnisse und den Übergang des Verfassungsschutzamtes."
  }
],
  'OGVBl.|2026|92': [
  {
    "pageCount": 11,
    "pdfFileName": "OGVBl. 2026 Nr. 92.pdf",
    "verifiedAt": "2026-11-13",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "responsibleMinistry": "Staatsrat für Frieden",
    "subjects": [
      "Sicherheitsrecht und Polizeirecht"
    ],
    "slug": "einfuehrung-staatsschutz-nachrichtendienstgesetz",
    "shortTitle": "Gesetz zur Einführung eines Staatsschutz- und Nachrichtendienstgesetzes",
    "type": "aenderungsvorschrift",
    "summary": "Bestimmt Aufgaben und nachrichtendienstliche Befugnisse des Staatsschutzes sowie Grenzen, Datenschutz und Kontrollverfahren."
  },
  {
    "pageCount": 11,
    "pdfFileName": "OGVBl. 2026 Nr. 92.pdf",
    "verifiedAt": "2026-11-13",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "responsibleMinistry": "Staatsrat für Frieden",
    "subjects": [
      "Sicherheitsrecht und Polizeirecht"
    ],
    "pages": "2–10",
    "slug": "staatsschutz-und-nachrichtendienstgesetz",
    "shortTitle": "Staatsschutz- und Nachrichtendienstgesetz",
    "abbr": "OstSNDG",
    "type": "gesetz",
    "summary": "Bestimmt Aufgaben und nachrichtendienstliche Befugnisse des Staatsschutzes sowie Grenzen, Datenschutz und Kontrollverfahren."
  }
],
  'OGVBl.|2026|93': [
  {
    "pageCount": 6,
    "pdfFileName": "OGVBl. 2026 Nr. 93.pdf",
    "verifiedAt": "2026-11-13",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "responsibleMinistry": "Staatsrat für Frieden",
    "subjects": [
      "Sicherheitsrecht und Polizeirecht"
    ],
    "slug": "einfuehrung-staatsschutz-kontrollgesetz",
    "shortTitle": "Gesetz über die Einführung eines Staatsschutz-Kontrollgesetzes",
    "type": "aenderungsvorschrift",
    "summary": "Führt die parlamentarische und unabhängige Kontrolle des Staatsschutzes einschließlich der Staatsschutzkommission ein."
  },
  {
    "pageCount": 6,
    "pdfFileName": "OGVBl. 2026 Nr. 93.pdf",
    "verifiedAt": "2026-11-13",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "responsibleMinistry": "Staatsrat für Frieden",
    "subjects": [
      "Sicherheitsrecht und Polizeirecht"
    ],
    "pages": "2–6",
    "slug": "staatsschutz-kontrollgesetz",
    "shortTitle": "Staatsschutz-Kontrollgesetz",
    "abbr": "OstSKG",
    "type": "gesetz",
    "summary": "Führt die parlamentarische und unabhängige Kontrolle des Staatsschutzes einschließlich der Staatsschutzkommission ein."
  }
],
  'OGVBl.|2026|94': [
  {
    "pageCount": 7,
    "pdfFileName": "OGVBl. 2026 Nr. 94.pdf",
    "verifiedAt": "2026-11-13",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "responsibleMinistry": "Staatsrat für Frieden",
    "subjects": [
      "Sicherheitsrecht und Polizeirecht"
    ],
    "slug": "einfuehrung-ostdeutsches-kritis-gesetz",
    "shortTitle": "Gesetz zur Einführung eines Gesetzes zum Schutz kritischer Infrastrukturen im Freistaat Ostdeutschland",
    "type": "aenderungsvorschrift",
    "summary": "Regelt Bestimmung, Schutz und Widerstandsfähigkeit kritischer Infrastruktur mit Betreiberpflichten und behördlicher Aufsicht.",
    "effectiveOverride": "2026-11-14",
    "dateNote": "Artikel 1 § 3 Absatz 2 tritt am 14. November 2026 in Kraft; im Übrigen gilt das Gesetz ab 1. Januar 2027."
  },
  {
    "pageCount": 7,
    "pdfFileName": "OGVBl. 2026 Nr. 94.pdf",
    "verifiedAt": "2026-11-13",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "responsibleMinistry": "Staatsrat für Frieden",
    "subjects": [
      "Sicherheitsrecht und Polizeirecht"
    ],
    "pages": "2–6",
    "slug": "ostdeutsches-kritis-gesetz",
    "initialProvisionLabels": ["§ 3"],
    "initialSubparagraphLabels": {"§ 3": ["(2)"]},
    "fullEffectiveDate": "2027-01-01",
    "shortTitle": "Ostdeutsches KRITIS-Gesetz",
    "abbr": "OstKRITISG",
    "type": "gesetz",
    "summary": "Regelt Bestimmung, Schutz und Widerstandsfähigkeit kritischer Infrastruktur mit Betreiberpflichten und behördlicher Aufsicht.",
    "effectiveOverride": "2026-11-14",
    "dateNote": "Artikel 1 § 3 Absatz 2 tritt am 14. November 2026 in Kraft; im Übrigen gilt das Gesetz ab 1. Januar 2027."
  }
],
  'OGVBl.|2026|95': [
  {
    "pageCount": 3,
    "pdfFileName": "OGVBl. 2026 Nr. 95.pdf",
    "verifiedAt": "2026-11-13",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "responsibleMinistry": "Staatsrat für Frieden",
    "subjects": [
      "Sicherheitsrecht und Polizeirecht"
    ],
    "slug": "einfuehrung-luftverkehrssicherungsgesetz",
    "shortTitle": "Gesetz zur Einführung eines Luftverkehrssicherungsgesetzes",
    "type": "aenderungsvorschrift",
    "summary": "Regelt Luftsicherheitsbehörde, Zentralstelle Drohnenabwehr und die Zusammenarbeit an Verkehrsflughäfen."
  },
  {
    "pageCount": 3,
    "pdfFileName": "OGVBl. 2026 Nr. 95.pdf",
    "verifiedAt": "2026-11-13",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "responsibleMinistry": "Staatsrat für Frieden",
    "subjects": [
      "Sicherheitsrecht und Polizeirecht"
    ],
    "pages": "2–3",
    "slug": "ostdeutsches-luftverkehrssicherungsgesetz",
    "shortTitle": "Ostdeutsches Luftverkehrssicherungsgesetz",
    "abbr": "OstLVSG",
    "type": "gesetz",
    "summary": "Regelt Luftsicherheitsbehörde, Zentralstelle Drohnenabwehr und die Zusammenarbeit an Verkehrsflughäfen."
  }
],
  'OGVBl.|2026|96': [
  {
    "pageCount": 5,
    "pdfFileName": "OGVBl. 2026 Nr. 96.pdf",
    "verifiedAt": "2026-11-13",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "responsibleMinistry": "Staatsrat für Frieden",
    "subjects": [
      "Sicherheitsrecht und Polizeirecht"
    ],
    "slug": "terrorismusabwehr-polizeivollzugsdienstgesetz",
    "shortTitle": "Gesetz zur Änderung des Ostdeutschen Polizeivollzugsdienstgesetzes zur Stärkung der Terrorismusabwehr",
    "type": "aenderungsvorschrift",
    "summary": "Ergänzt polizeiliche Schutzbereiche, richterlich angeordnete Meldeauflagen und Maßnahmen gegen unbemannte Fluggeräte.",
    "affectedNorms": [
      "ostdeutsches-polizeivollzugsdienstgesetz"
    ]
  }
],
  'OGVBl.|2026|97': [
  {
    "pageCount": 6,
    "pdfFileName": "OGVBl. 2026 Nr. 97.pdf",
    "verifiedAt": "2026-11-13",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "responsibleMinistry": "Staatsrat für Frieden",
    "subjects": [
      "Sicherheitsrecht und Polizeirecht"
    ],
    "slug": "wehrhafte-demokratie-gesetz",
    "shortTitle": "Gesetz zur Stärkung der wehrhaften Demokratie im Freistaat Ostdeutschland",
    "type": "aenderungsvorschrift",
    "summary": "Führt Verfassungstreueprüfungen für besonders sicherheitsrelevante Einstellungen und die Förderung von Demokratie und Extremismusprävention ein."
  },
  {
    "pageCount": 6,
    "pdfFileName": "OGVBl. 2026 Nr. 97.pdf",
    "verifiedAt": "2026-11-13",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "responsibleMinistry": "Staatsrat für Frieden",
    "subjects": [
      "Sicherheitsrecht und Polizeirecht"
    ],
    "pages": "2–4",
    "slug": "verfassungstreuepruefungsgesetz",
    "shortTitle": "Verfassungstreueprüfungsgesetz",
    "abbr": "VTPG",
    "type": "gesetz",
    "summary": "Regelt die Anfrage beim Landesamt für Staatsschutz zur Verfassungstreue vor Einstellungen und anlassbezogen in besonders sicherheitsrelevanten Bereichen mit Anhörung, Datenschutz und Berichtspflicht."
  },
  {
    "pageCount": 6,
    "pdfFileName": "OGVBl. 2026 Nr. 97.pdf",
    "verifiedAt": "2026-11-13",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "responsibleMinistry": "Staatsrat für Frieden",
    "subjects": [
      "Sicherheitsrecht und Polizeirecht"
    ],
    "pages": "4–5",
    "slug": "demokratiefoerderungsgesetz",
    "shortTitle": "Demokratieförderungsgesetz",
    "abbr": "DemFG",
    "type": "gesetz",
    "summary": "Regelt das Landesprogramm „Wehrhafte Demokratie“, die Förderung freier Träger, ein Ausstiegsprogramm sowie Beirat und Berichtspflicht."
  }
],
  'OGVBl.|2026|98': [
  {
    "pageCount": 5,
    "pdfFileName": "OGVBl. 2026 Nr. 98.pdf",
    "verifiedAt": "2026-11-13",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "responsibleMinistry": "Staatsrat für Frieden",
    "subjects": [
      "Sicherheitsrecht und Polizeirecht"
    ],
    "slug": "einfuehrung-sicherheitsbehoerden-zusammenarbeitsgesetz",
    "shortTitle": "Gesetz zur Einführung eines Sicherheitsbehörden-Zusammenarbeitsgesetzes",
    "type": "aenderungsvorschrift",
    "summary": "Regelt Informationsaustausch, gemeinsame Projektdateien und Fallkonferenzen der Sicherheitsbehörden unter verbindlichen Datenschutzanforderungen."
  },
  {
    "pageCount": 5,
    "pdfFileName": "OGVBl. 2026 Nr. 98.pdf",
    "verifiedAt": "2026-11-13",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "responsibleMinistry": "Staatsrat für Frieden",
    "subjects": [
      "Sicherheitsrecht und Polizeirecht"
    ],
    "pages": "2–4",
    "slug": "sicherheitsbehoerden-zusammenarbeitsgesetz",
    "shortTitle": "Sicherheitsbehörden-Zusammenarbeitsgesetz",
    "abbr": "OstSZG",
    "type": "gesetz",
    "summary": "Regelt Informationsaustausch, gemeinsame Projektdateien und Fallkonferenzen der Sicherheitsbehörden unter verbindlichen Datenschutzanforderungen."
  }
],
  'OGVBl.|2026|99': [
  {
    "pageCount": 5,
    "pdfFileName": "OGVBl. 2026 Nr. 99.pdf",
    "verifiedAt": "2026-11-13",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "responsibleMinistry": "Staatsrat für Frieden",
    "subjects": [
      "Sicherheitsrecht und Polizeirecht"
    ],
    "slug": "ost-sicherheitsreform-anpassungsgesetz",
    "shortTitle": "Gesetz zur Einführung der Ost-Sicherheitsreform und zur Anpassung des Landesrechts",
    "type": "aenderungsvorschrift",
    "summary": "Hebt bisheriges Verfassungsschutzrecht auf und regelt Folgeänderungen, Bezeichnungsanpassungen und die Überleitung laufender Maßnahmen.",
    "affectedNorms": [
      "ostdeutsches-verfassungsschutzgesetz",
      "ostdeutsches-artikel-10-gesetz-ausfuehrungsgesetz",
      "ostdeutsches-sicherheitsueberpruefungsgesetz",
      "ostdeutsches-informationssicherheitsgesetz",
      "ostdeutsches-besoldungsgesetz"
    ]
  }
],

  'OGVBl.|2026|80': [
  {
    "pageCount": 42,
    "pdfFileName": "OGVBl. 2026 Nr. 80.pdf",
    "verifiedAt": "2026-10-14",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "effectiveOverride": "2026-10-15",
    "slug": "einfuehrung-wirtschaftsplanungs-und-gemeinwirtschaftsgesetz",
    "shortTitle": "Einführungsgesetz Wirtschaftsplanung und Gemeinwirtschaft",
    "type": "aenderungsvorschrift",
    "responsibleMinistry": "Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft",
    "subjects": [
      "Gewerbe- und Berufsrecht",
      "Haushaltwesen, Rechnungshof"
    ],
    "summary": "Führt die demokratische Gesellschafts- und Wirtschaftsplanung ein, regelt deren erstmaligen Aufbau und stärkt die Beschäftigtenbeteiligung in öffentlichen Unternehmen.",
    "affectedNorms": [
      "ostdeutsches-daseinsvorsorgegesetz",
      "saechsische-haushaltsordnung",
      "ostdeutsches-eisenbahngesetz",
      "interflug-gesetz",
      "gemeingut-wohnen-gesetz",
      "boden-und-naturvermoegensgesetz",
      "gesetz-zur-einfuehrung-eines-boden-und-naturvermoegensgesetzes",
      "sero-verordnung"
    ]
  },
  {
    "pageCount": 42,
    "pdfFileName": "OGVBl. 2026 Nr. 80.pdf",
    "verifiedAt": "2026-10-14",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "effectiveOverride": "2026-10-15",
    "pages": "2–32",
    "slug": "wirtschaftsplanungs-und-gemeinwirtschaftsgesetz",
    "shortTitle": "Wirtschaftsplanungs- und Gemeinwirtschaftsgesetz",
    "abbr": "WPGG",
    "type": "gesetz",
    "responsibleMinistry": "Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft",
    "subjects": [
      "Gewerbe- und Berufsrecht",
      "Haushaltwesen, Rechnungshof",
      "Raumordnung, Landesplanung"
    ],
    "summary": "Regelt Perspektivplan, fünfjährigen Gesellschafts- und Wirtschaftsplan, Beteiligung und Berichterstattung sowie Staatsplankommission, Staatswirtschaftsrat und die Führung öffentlicher Unternehmen."
  }
],
  'OGVBl.|2026|81': [
  {
    "pageCount": 13,
    "pdfFileName": "OGVBl. 2026 Nr. 81.pdf",
    "verifiedAt": "2026-10-14",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "effectiveOverride": "2026-10-15",
    "slug": "errichtung-handelsorganisation-ost",
    "shortTitle": "Errichtungsgesetz Handelsorganisation Ost",
    "type": "aenderungsvorschrift",
    "responsibleMinistry": "Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft",
    "subjects": [
      "Gewerbe- und Berufsrecht"
    ],
    "summary": "Führt das Handelsorganisationsgesetz ein, ordnet den Gründungsvollzug an und ergänzt den Schutz des Gemeinvermögens um die Handelsorganisation Ost.",
    "affectedNorms": [
      "gemeinvermoegensschutzgesetz"
    ]
  },
  {
    "pageCount": 13,
    "pdfFileName": "OGVBl. 2026 Nr. 81.pdf",
    "verifiedAt": "2026-10-14",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "effectiveOverride": "2026-10-15",
    "pages": "2–11",
    "slug": "handelsorganisationsgesetz",
    "shortTitle": "Handelsorganisationsgesetz",
    "abbr": "HOG",
    "type": "gesetz",
    "responsibleMinistry": "Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft",
    "subjects": [
      "Gewerbe- und Berufsrecht"
    ],
    "summary": "Regelt die landeseigene Handelsorganisation Ost GmbH, ihr Grundversorgungssortiment, besondere Versorgungsaufträge, Unternehmensführung und Vermögensbindung."
  }
],
  'OGVBl.|2026|82': [
  {
    "pageCount": 40,
    "pdfFileName": "OGVBl. 2026 Nr. 82.pdf",
    "verifiedAt": "2026-10-14",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "effectiveOverride": "2026-10-15",
    "slug": "rohstoffwirtschafts-neuordnungsgesetz",
    "shortTitle": "Rohstoffwirtschafts-Neuordnungsgesetz",
    "type": "aenderungsvorschrift",
    "responsibleMinistry": "Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft",
    "subjects": [
      "Bergbau, Energiewirtschaft, Wasserwirtschaft",
      "Haushaltwesen, Rechnungshof"
    ],
    "summary": "Führt sechs Gesetze zu Rohstoffwerken, Kupfer- und Kalivergesellschaftung, Generationenfonds, Versorgungsfonds und Altersdividende ein und passt bestehende Wirtschafts- und Haushaltsvorschriften an.",
    "affectedNorms": [
      "vergesellschaftungsrahmengesetz",
      "ostdeutsches-landesbankgesetz",
      "saechsische-haushaltsordnung",
      "zinnwald-vergesellschaftungsgesetz"
    ]
  },
  {
    "pageCount": 40,
    "pdfFileName": "OGVBl. 2026 Nr. 82.pdf",
    "verifiedAt": "2026-10-14",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "effectiveOverride": "2026-10-15",
    "pages": "2–13",
    "slug": "ostdeutsches-rohstoffwerkegesetz",
    "shortTitle": "Ostdeutsches Rohstoffwerkegesetz",
    "abbr": "ORWG",
    "type": "gesetz",
    "responsibleMinistry": "Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft",
    "subjects": [
      "Bergbau, Energiewirtschaft, Wasserwirtschaft"
    ],
    "summary": "Errichtet die Ostdeutschen Rohstoffwerke als Anstalt des öffentlichen Rechts in Freiberg und regelt Organisation, Beteiligungen, Rohstoffprojekte, Bergbaufolgenvorsorge und Überschussverwendung."
  },
  {
    "pageCount": 40,
    "pdfFileName": "OGVBl. 2026 Nr. 82.pdf",
    "verifiedAt": "2026-10-14",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "effectiveOverride": "2026-10-15",
    "pages": "14–18",
    "slug": "lausitzer-kupfervergesellschaftungsgesetz",
    "shortTitle": "Lausitzer Kupfervergesellschaftungsgesetz",
    "abbr": "LKVG",
    "type": "gesetz",
    "responsibleMinistry": "Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft",
    "subjects": [
      "Bergbau, Energiewirtschaft, Wasserwirtschaft"
    ],
    "summary": "Überführt die Geschäftsanteile des Lausitzer Kupfer-Projektunternehmens und nach bergbehördlicher Zustimmung die bezeichneten Bergbauberechtigungen in Gemeineigentum und regelt Entschädigung und Vermögensbindung."
  },
  {
    "pageCount": 40,
    "pdfFileName": "OGVBl. 2026 Nr. 82.pdf",
    "verifiedAt": "2026-10-14",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "effectiveOverride": "2026-10-15",
    "pages": "18–21",
    "slug": "ohmgebirge-vergesellschaftungsgesetz",
    "shortTitle": "Ohmgebirge-Vergesellschaftungsgesetz",
    "abbr": "OhmVG",
    "type": "gesetz",
    "responsibleMinistry": "Staatssekretariat für Wirtschaft, Arbeit und Wohnungswirtschaft",
    "subjects": [
      "Bergbau, Energiewirtschaft, Wasserwirtschaft"
    ],
    "summary": "Überträgt sämtliche Geschäftsanteile des Kali-Projektunternehmens Ohmgebirge auf die Ostdeutschen Rohstoffwerke und regelt Fortbestand, Entschädigung und gemeinwirtschaftliche Bindung."
  },
  {
    "pageCount": 40,
    "pdfFileName": "OGVBl. 2026 Nr. 82.pdf",
    "verifiedAt": "2026-10-14",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "effectiveOverride": "2026-10-15",
    "pages": "21–29",
    "slug": "generationenfondsgesetz-ost",
    "shortTitle": "Generationenfondsgesetz Ost",
    "abbr": "GenFOG",
    "type": "gesetz",
    "responsibleMinistry": "Staatssekretariat der Finanzen",
    "subjects": [
      "Haushaltwesen, Rechnungshof"
    ],
    "summary": "Errichtet den Zukunfts- und Generationenfonds Ost, regelt Zuführungen und unabhängige Vermögensanlage sowie Anlageverbote, Aufbauphase bis 2035 und nachhaltige Entnahmen ab 2036."
  },
  {
    "pageCount": 40,
    "pdfFileName": "OGVBl. 2026 Nr. 82.pdf",
    "verifiedAt": "2026-10-14",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "effectiveOverride": "2026-10-15",
    "pages": "29–33",
    "slug": "versorgungsfondsgesetz-ost",
    "shortTitle": "Versorgungsfondsgesetz Ost",
    "abbr": "VersFOG",
    "type": "gesetz",
    "responsibleMinistry": "Staatssekretariat der Finanzen",
    "subjects": [
      "Haushaltwesen, Rechnungshof",
      "Recht der im öffentlichen Dienst stehenden Personen"
    ],
    "summary": "Errichtet den Versorgungsfonds Ost zur kapitalgedeckten Vorsorge für Versorgungs- und Beihilfeaufwendungen, mit getrenntem Vermögen, versicherungsmathematischer Bewertung und Entnahmen ab 2036."
  },
  {
    "pageCount": 40,
    "pdfFileName": "OGVBl. 2026 Nr. 82.pdf",
    "verifiedAt": "2026-10-14",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "effectiveOverride": "2026-10-15",
    "pages": "33–35",
    "slug": "altersdividendengesetz-ost",
    "shortTitle": "Altersdividendengesetz Ost",
    "abbr": "AltDivG",
    "type": "gesetz",
    "responsibleMinistry": "Staatssekretariat der Finanzen",
    "subjects": [
      "Allgemeines zum Sozialwesen"
    ],
    "summary": "Regelt die jährliche Altersdividende aus Erträgen des Generationenfonds ab 2036, Anspruchsvoraussetzungen, gleichmäßige Verteilung und Feststellung von Amts wegen."
  }
],
  'OGVBl.|2026|83': [
  {
    "pageCount": 20,
    "pdfFileName": "OGVBl. 2026 Nr. 83.pdf",
    "verifiedAt": "2026-10-14",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "effectiveOverride": "2026-10-15",
    "slug": "kostenfreie-kindheit-und-soziale-teilhabe",
    "shortTitle": "Gesetz über kostenfreie Kindheit und soziale Teilhabe",
    "type": "aenderungsvorschrift",
    "responsibleMinistry": "Staatssekretariat für Gesundheits- und Sozialwesen",
    "subjects": [
      "Allgemeines zum Sozialwesen",
      "Bildungswesen"
    ],
    "summary": "Führt Teilhabepass und Sozialpass ein und regelt kostenfreie Kindertagesbetreuung, Verpflegung, Schulveranstaltungen und Hygieneartikel sowie die Verzahnung von Kultur- und Sportpass.",
    "affectedNorms": [
      "kindertagesbetreuungsgesetz",
      "ostdeutsches-schulgesetz",
      "ostdeutsches-hochschulgesetz",
      "ostdeutsches-sportfoerdergesetz",
      "ostdeutsches-kulturpassgesetz"
    ],
    "dateNote": "Artikel 8 Absatz 1 setzt zum 15. Oktober 2026 Artikel 1 §§ 3, 4, 9 und 10 sowie Artikel 7 in Kraft. Artikel 2 Nummer 3 gilt ab diesem Tag nur für die Verordnungsermächtigung in § 16a Absatz 4 Satz 3 des Kindertagesstättenrechts, Artikel 3 Nummer 1 nur für die Verordnungsermächtigung in § 38f Absatz 2 des Ostdeutschen Schulgesetzes. Im Übrigen gilt das Gesetz ab 1. Januar 2027."
  },
  {
    "pageCount": 20,
    "pdfFileName": "OGVBl. 2026 Nr. 83.pdf",
    "verifiedAt": "2026-10-14",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "effectiveOverride": "2026-10-15",
    "pages": "2–10",
    "slug": "ostdeutsches-teilhabegesetz",
    "shortTitle": "Ostdeutsches Teilhabegesetz",
    "abbr": "OstTeilhG",
    "type": "gesetz",
    "responsibleMinistry": "Staatssekretariat für Gesundheits- und Sozialwesen",
    "subjects": [
      "Allgemeines zum Sozialwesen"
    ],
    "summary": "Regelt Teilhabepass und Sozialpass Ost, kostenfreien Zugang zu Kultureinrichtungen, Familienservicestellen und Jugendorte sowie Datenschutz, Finanzierung und Durchführung.",
    "dateNote": "§§ 3, 4, 9 und 10 treten am 15. Oktober 2026 in Kraft; die übrigen Vorschriften am 1. Januar 2027. Familienservicestellen sind spätestens ab 1. Juli 2027, Jugendorte spätestens ab 1. Januar 2028 bereitzustellen.",
    "initialProvisionLabels": [
      "§ 3",
      "§ 4",
      "§ 9",
      "§ 10"
    ],
    "fullEffectiveDate": "2027-01-01"
  }
],
  'OGVBl.|2026|84': [
  {
    "pageCount": 7,
    "pdfFileName": "OGVBl. 2026 Nr. 84.pdf",
    "verifiedAt": "2026-10-14",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "effectiveOverride": "2026-10-15",
    "slug": "neuordnung-rechnungshofwesen",
    "shortTitle": "Rechnungshofneuordnungsgesetz",
    "type": "aenderungsvorschrift",
    "responsibleMinistry": "Staatssekretariat der Finanzen",
    "subjects": [
      "Haushaltwesen, Rechnungshof"
    ],
    "summary": "Führt ein neues Rechnungshofgesetz ein, ordnet die Haushaltsprüfung neu, hebt bisheriges Rechnungshofrecht auf und regelt den Übergang des Personals.",
    "affectedNorms": [
      "saechsische-haushaltsordnung",
      "gesetz-ueber-den-rechnungshof-des-freistaates-ostdeutschland",
      "vo-staatliche-rechnungspruefungsaemter"
    ]
  },
  {
    "pageCount": 7,
    "pdfFileName": "OGVBl. 2026 Nr. 84.pdf",
    "verifiedAt": "2026-10-14",
    "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
    "effectiveOverride": "2026-10-15",
    "pages": "2–3",
    "slug": "rechnungshofgesetz-2026",
    "shortTitle": "Rechnungshofgesetz",
    "abbr": "RHG",
    "type": "gesetz",
    "responsibleMinistry": "Staatssekretariat der Finanzen",
    "subjects": [
      "Haushaltwesen, Rechnungshof"
    ],
    "summary": "Regelt den unabhängigen Rechnungshof mit einer zwölfjährigen, nicht wiederholbaren Amtszeit seiner Leitung, Wahl und Abberufung durch die Volkskammer sowie Prüfungsentscheidungen in eigener Verantwortung.",
    "predecessor": "Rechnungshofgesetz vom 11. Dezember 1991"
  }
],
  'OGVBl.|2026|68': [{
    slug: 'berichtigung-verschiedener-verkuendungen-2026',
    shortTitle: 'Berichtigung verschiedener Verkündungen',
    type: 'berichtigung',
    pageCount: 5,
    pdfFileName: 'OGVBl. 2026 Nr. 68.pdf',
    verifiedAt: '2026-08-27',
    enactingBody: 'Staatsrat des Freistaates Ostdeutschland',
    responsibleMinistry: 'Staatssekretariat für Rechtsstaatlichkeit und kulturelle Emanzipation',
    subjects: ['Kommunalrecht'],
    summary: 'Berichtigt acht frühere Verkündungen, ohne einen neuen materiellen Änderungszeitpunkt für die betroffenen Rechtsvorschriften zu begründen.',
    affectedNorms: [
      'dienstanordnung-momentane-terrorgefahr-2024',
      'organisationserlass-neueinteilung-fachbereiche-2024',
      'ostdeutsches-bezirkseinfuehrungsgesetz',
      'saechsische-landkreisordnung',
      'gesetz-zur-anderung-des-polizeigesetzes-zur-regelung-der-schmerzgriffe',
      'ostdeutsches-polizeivollzugsdienstgesetz',
      'erstes-gesetz-zur-grossen-staatsreform',
      'staatsverfassung-des-freistaates-ostdeutschland',
      'sportneuordnungsgesetz',
      'ostdeutsche-bezirksordnung',
      'verordnung-zur-aenderung-der-schulordnung-foerderschulen-2026',
      'schulordnung-foerderschulen',
      'verordnung-zur-bereinigung-des-allgemeinbildenden-schulordnungsrechts-2026',
      'schulordnung-berufsschule',
      'schulordnung-berufliche-gymnasien',
    ],
    dateNote: 'Am 27. August 2026 verkündet. Die Berichtigung stellt den richtigen Wortlaut früherer Verkündungen fest; sie erzeugt keinen eigenständigen materiellen Fassungswechsel zum Verkündungsdatum.',
  }],
  'OGVBl.|2026|60': [{
    slug: 'schulordnung-polytechnische-oberschulen', shortTitle: 'Schulordnung Polytechnische Oberschulen', abbr: 'SOPOS', type: 'verordnung', pageCount: 20,
    responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft',
    summary: 'Regelt Auftrag, Aufbau, Unterricht, Leistungsbewertung, Versetzung und Abschlüsse der Polytechnischen Oberschule in den Klassenstufen 1 bis 10.',
    effectiveOverride: '2026-09-01', relatedNorms: ['gesetz-zur-neuordnung-des-ostdeutschen-schulsystems', 'verordnung-zur-bereinigung-des-allgemeinbildenden-schulordnungsrechts-2026'],
    dateNote: 'Am 14. August 2026 verkündet; Inkrafttreten am 1. September 2026. Die Ablösung bisheriger allgemeinbildender Schulordnungen wird ergänzend durch OGVBl. 2026 Nr. 67 geregelt.',
  }],
  'OGVBl.|2026|61': [{
    slug: 'schulordnung-erweiterte-oberschulen-und-abiturpruefung', shortTitle: 'Schulordnung Erweiterte Oberschulen und Abiturprüfung', abbr: 'SOEOSA', type: 'verordnung', pageCount: 23,
    responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft',
    summary: 'Regelt Aufnahme, Einführungs- und Qualifikationsphase sowie die Abiturprüfung an Erweiterten Oberschulen.',
    effectiveOverride: '2026-09-01', relatedNorms: ['gesetz-zur-neuordnung-des-ostdeutschen-schulsystems', 'verordnung-zur-bereinigung-des-allgemeinbildenden-schulordnungsrechts-2026'],
    dateNote: 'Am 14. August 2026 verkündet; Inkrafttreten am 1. September 2026. Übergang und Außerkrafttreten alter Gymnasial- und Abiturregelungen bestimmt ergänzend OGVBl. 2026 Nr. 67.',
  }],
  'OGVBl.|2026|62': [{
    slug: 'schulordnung-abendoberschulen', shortTitle: 'Schulordnung Abendoberschulen', abbr: 'SOAbO', type: 'verordnung', pageCount: 8,
    responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft',
    summary: 'Regelt Aufnahme, Ausbildung, Leistungsbewertung und Abschlussprüfungen an Abendoberschulen.',
    effectiveOverride: '2026-09-01', predecessor: 'Schulordnung Ober- und Abendoberschulen', relatedNorms: ['gesetz-zur-neuordnung-des-ostdeutschen-schulsystems', 'verordnung-zur-bereinigung-des-allgemeinbildenden-schulordnungsrechts-2026'],
    dateNote: 'Am 15. August 2026 verkündet; Inkrafttreten am 1. September 2026. Die bisherige Schulordnung Ober- und Abendoberschulen tritt nach OGVBl. 2026 Nr. 67 mit Ablauf des 31. August 2026 außer Kraft.',
  }],
  'OGVBl.|2026|63': [{
    slug: 'abendgymnasien-und-kollegverordnung', shortTitle: 'Abendgymnasien- und Kollegverordnung', abbr: 'AGyKoVO', type: 'verordnung', pageCount: 8,
    responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft',
    summary: 'Regelt Ausbildung, Leistungsbewertung und Abiturprüfung an Abendgymnasien und Kollegs.',
    effectiveOverride: '2026-09-01', predecessor: 'Abendgymnasien- und Kollegverordnung vom 8. September 2008', relatedNorms: ['gesetz-zur-neuordnung-des-ostdeutschen-schulsystems', 'schulordnung-erweiterte-oberschulen-und-abiturpruefung'],
    dateNote: 'Am 15. August 2026 verkündet; Inkrafttreten am 1. September 2026. Die Abendgymnasien- und Kollegverordnung vom 8. September 2008 tritt mit Ablauf des 31. August 2026 außer Kraft.',
  }],
  'OGVBl.|2026|64': [{
    slug: 'verordnung-zur-aenderung-der-schulordnung-foerderschulen-2026', shortTitle: 'Änderungsverordnung Schulordnung Förderschulen 2026', type: 'aenderungsvorschrift', pageCount: 13, verifiedAt: '2026-09-13',
    responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft',
    summary: 'Passt die Schulordnung Förderschulen an das neue Schulrecht, die Polytechnische und Erweiterte Oberschule sowie die neue Abschluss- und Prüfungsstruktur an.',
    effectiveOverride: '2026-09-01',
    dateNote: 'Am 15. August 2026 verkündet; Inkrafttreten am 1. September 2026.',
  }],
  'OGVBl.|2026|65': [{
    slug: 'sorbische-schulverordnung', shortTitle: 'Sorbische Schulverordnung', abbr: 'SorbSchulVO', type: 'verordnung', pageCount: 5,
    responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft',
    summary: 'Regelt sorbische Schulen, Sorbischunterricht, zweisprachige Angebote und Beteiligungsrechte im sorbischen Siedlungsgebiet.',
    effectiveOverride: '2026-09-01', predecessor: 'Verordnung über die Arbeit an sorbischen und anderen Schulen im deutsch-sorbischen Gebiet vom 22. Juni 1992', affectedNorms: ['vo-arbeit-an-sorbischen-schulen-im-deutsch-sorbischen-gebiet'], relatedNorms: ['gesetz-zur-neuordnung-des-ostdeutschen-schulsystems'],
    dateNote: 'Am 15. August 2026 verkündet; Inkrafttreten am 1. September 2026. Die Verordnung vom 22. Juni 1992 tritt mit Ablauf des 31. August 2026 außer Kraft.',
  }],
  'OGVBl.|2026|66': [{
    slug: 'ethik-und-religionsunterrichtverordnung', shortTitle: 'Ethik und Religionsunterrichtverordnung', abbr: 'ERWVO', type: 'verordnung', pageCount: 8,
    responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft',
    summary: 'Regelt Ethik als Pflichtfach sowie freiwilligen Religions- und Weltanschauungsunterricht, Anerkennung, Teilnahme, Aufsicht und Datenschutz.',
    effectiveOverride: '2026-09-01', relatedNorms: ['gesetz-zur-neuordnung-des-ostdeutschen-schulsystems'],
    dateNote: 'Am 15. August 2026 verkündet; Inkrafttreten am 1. September 2026.',
  }],
  'OGVBl.|2026|67': [{
    slug: 'verordnung-zur-bereinigung-des-allgemeinbildenden-schulordnungsrechts-2026', shortTitle: 'Bereinigungsverordnung Schulordnungsrecht 2026', type: 'aenderungsvorschrift', pageCount: 22,
    responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft',
    summary: 'Bereinigt das allgemeinbildende Schulordnungsrecht, passt fortgeltende Schulverordnungen an und regelt Übergang, Außerkrafttreten alter Schulordnungen und den Rechtsstand der früheren Oberstufen- und Abiturprüfungsverordnung.',
    effectiveOverride: '2026-08-31', affectedNorms: [
      'verordnung-des-staatsministerium-fur-bildung-und-sportliche-193i80n',
      'oberstufenund-abiturprufungsverordnung',
      'saechsische-klassenbildungsverordnung',
      'schulnetzplanungsverordnung',
      'freie-trager-schulverordnung',
      'pruefungsverordnung-waldorfschulen',
      'schulordnung-grundschulen',
      'schulordnung-ober-und-abendoberschulen',
      'schulordnung-gemeinschaftsschulen',
      'schulordnung-gymnasien-abiturpruefung',
    ],
    relatedNorms: ['gesetz-zur-neuordnung-des-ostdeutschen-schulsystems', 'schulordnung-polytechnische-oberschulen', 'schulordnung-erweiterte-oberschulen-und-abiturpruefung', 'schulordnung-abendoberschulen'],
    dateNote: 'Am 16. August 2026 verkündet. Artikel 4 tritt am 31. August 2026, die übrige Verordnung am 1. September 2026 in Kraft.',
  }],
  'StAnzO.|2026|16': [{ slug: 'vwv-stundentafel-eos', shortTitle: 'VwV Stundentafel EOS', abbr: 'VwV Stundentafel EOS', type: 'verwaltungsvorschrift', pageCount: 6, responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft', summary: 'Bestimmt Lehrpläne und Stundentafeln für Einführungsphase und Erweiterte Oberschule.', effectiveOverride: '2026-09-01', relatedNorms: ['schulordnung-erweiterte-oberschulen-und-abiturpruefung'], dateNote: 'Am 16. August 2026 verkündet; Inkrafttreten am 1. September 2026.' }],
  'StAnzO.|2026|17': [{ slug: 'vwv-ethik-religion-und-weltanschauung', shortTitle: 'VwV Ethik, Religion und Weltanschauung', abbr: 'VwV Ethik, Religion und Weltanschauung', type: 'verwaltungsvorschrift', pageCount: 6, responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft', summary: 'Konkretisiert den Vollzug von Ethik sowie Religions- und Weltanschauungsunterricht.', effectiveOverride: '2026-09-01', predecessor: 'VwV Religion und Ethik vom 29. September 2004', relatedNorms: ['ethik-und-religionsunterrichtverordnung'], dateNote: 'Am 16. August 2026 verkündet; Inkrafttreten am 1. September 2026, jedoch nicht vor der ERWVO. Die bisherige VwV Religion und Ethik tritt mit Ablauf des 31. August 2026 außer Kraft.' }],
  'StAnzO.|2026|18': [{ slug: 'vwv-klassenarbeiten-pos', shortTitle: 'VwV Klassenarbeiten POS', abbr: 'VwV Klassenarbeiten POS', type: 'verwaltungsvorschrift', pageCount: 4, responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft', summary: 'Regelt Klassenarbeiten, komplexe Leistungen, Belastungssteuerung, Bewertung und Nachteilsausgleich an Polytechnischen Oberschulen.', effectiveOverride: '2026-09-01', predecessor: 'VwV Klassenarbeiten Oberschulen vom 9. Juni 2016', affectedNorms: ['vwv-klassenarbeiten-oberschulen'], relatedNorms: ['schulordnung-polytechnische-oberschulen'], dateNote: 'Am 16. August 2026 verkündet; Inkrafttreten am 1. September 2026. Die VwV Klassenarbeiten Oberschulen tritt mit Ablauf des 31. August 2026 außer Kraft.' }],
  'StAnzO.|2026|19': [{ slug: 'vwv-abschlusspruefungen-pos', shortTitle: 'VwV Abschlussprüfungen POS', abbr: 'VwV Abschlussprüfungen POS', type: 'verwaltungsvorschrift', pageCount: 4, responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft', summary: 'Regelt Planung, Durchführung, Korrektur und Feststellung der POS-Abschlussprüfungen nach den Klassenstufen 9 und 10.', effectiveOverride: '2026-09-01', predecessor: 'VwV Abschlussprüfung Haupt- und Realschulabschluss vom 20. August 2018', affectedNorms: ['vwv-abschlusspruefung-haupt-und-realschulabschluss'], relatedNorms: ['schulordnung-polytechnische-oberschulen', 'schulordnung-abendoberschulen'], dateNote: 'Am 16. August 2026 verkündet; Inkrafttreten am 1. September 2026. Die bisherige VwV Abschlussprüfung tritt mit Ablauf des 31. August 2026 außer Kraft.' }],
  'StAnzO.|2026|20': [{ slug: 'vwv-pruefungsdokumentation-pos', shortTitle: 'VwV Prüfungsdokumentation POS', abbr: 'VwV Prüfungsdokumentation POS', type: 'verwaltungsvorschrift', pageCount: 4, responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft', summary: 'Bestimmt Formblätter, Führung, Berichtigung und Aufbewahrung der Dokumentation für POS-Abschlussprüfungen.', effectiveOverride: '2026-09-01', predecessor: 'VwV Prüfungsdokumentation vom 31. Juli 2023', relatedNorms: ['schulordnung-polytechnische-oberschulen', 'vwv-abschlusspruefungen-pos'], dateNote: 'Am 16. August 2026 verkündet; Inkrafttreten am 1. September 2026. Die VwV Prüfungsdokumentation vom 31. Juli 2023 tritt mit Ablauf des 31. August 2026 außer Kraft.' }],
  'StAnzO.|2026|21': [{ slug: 'vwv-eos-abitur', shortTitle: 'VwV EOS-Abitur', abbr: 'VwV EOS-Abitur', type: 'verwaltungsvorschrift', pageCount: 6, responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft', summary: 'Regelt Qualifikationsphase, Abiturprüfung, Formulare, Korrektur, Ergebnisfeststellung und Übergang an Erweiterten Oberschulen.', effectiveOverride: '2026-09-01', predecessor: 'VwV Durchführung Oberstufe und Abiturprüfung in der am 1. November 2023 übernommenen Fassung', relatedNorms: ['schulordnung-erweiterte-oberschulen-und-abiturpruefung', 'abendgymnasien-und-kollegverordnung'], dateNote: 'Am 16. August 2026 verkündet; Inkrafttreten am 1. September 2026. Für bestimmte Übergangskohorten gelten die bisherigen Formulare und Maßstäbe fort.' }],
  'StAnzO.|2026|22': [{ slug: 'vwv-zeugnismuster', shortTitle: 'VwV Zeugnismuster', abbr: 'VwV Zeugnismuster', type: 'verwaltungsvorschrift', pageCount: 6, responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft', summary: 'Regelt Gestaltung, Muster, Abschlussformeln und besondere Angaben auf Zeugnissen allgemeinbildender Schulen und des zweiten Bildungsweges.', effectiveOverride: '2026-09-01', predecessor: 'VwV Zeugnisformulare/Zeugnismuster in der am 1. November 2023 geltenden Fassung', relatedNorms: ['schulordnung-polytechnische-oberschulen', 'schulordnung-erweiterte-oberschulen-und-abiturpruefung', 'schulordnung-abendoberschulen', 'abendgymnasien-und-kollegverordnung'], dateNote: 'Am 16. August 2026 verkündet; Inkrafttreten am 1. September 2026. Die bisherige VwV Zeugnisformulare/Zeugnismuster tritt mit Ablauf des 31. August 2026 außer Kraft.' }],
  'StAnzO.|2026|23': [{ slug: 'aendvwv-schulformulare-2026', shortTitle: 'ÄndVwV Schulformulare', abbr: 'ÄndVwV Schulformulare', type: 'aenderungsvorschrift', pageCount: 3, responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft', summary: 'Passt die Verwaltungsvorschrift über Schulformulare an Polytechnische und Erweiterte Oberschulen sowie den Ethik-, Religions- und Weltanschauungsunterricht an.', effectiveOverride: '2026-09-01', dateNote: 'Am 16. August 2026 verkündet; Inkrafttreten am 1. September 2026.' }],
  'StAnzO.|2026|24': [{ slug: 'vwv-sonderpaedagogische-formulare', shortTitle: 'VwV Sonderpädagogische Formulare', abbr: 'VwV Sonderpädagogische Formulare', type: 'verwaltungsvorschrift', pageCount: 4, responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft', summary: 'Bestimmt Muster, Formulare und Verfahrensgrundsätze zur Feststellung sonderpädagogischen Förderbedarfs und zur Beratung.', effectiveOverride: '2026-09-01', predecessor: 'VwV Muster sonderpädagogischer Förderbedarf und Beratung vom 13. Juli 2018', relatedNorms: ['verordnung-zur-aenderung-der-schulordnung-foerderschulen-2026'], dateNote: 'Am 16. August 2026 verkündet; Inkrafttreten am 1. September 2026. Die bisherige VwV tritt mit Ablauf des 31. August 2026 außer Kraft.' }],
  'StAnzO.|2026|25': [{ slug: 'vwv-produktives-lernen-pos', shortTitle: 'VwV Produktives Lernen POS', abbr: 'VwV Produktives Lernen POS', type: 'verwaltungsvorschrift', pageCount: 5, responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft', summary: 'Regelt Aufnahme, Organisation, Lernen in der Praxis, Leistungsbewertung und Abschlüsse im Produktiven Lernen an Polytechnischen Oberschulen.', effectiveOverride: '2026-09-01', predecessor: 'VwV Produktives Lernen vom 11. Juli 2018', relatedNorms: ['schulordnung-polytechnische-oberschulen'], dateNote: 'Am 16. August 2026 verkündet; Inkrafttreten am 1. September 2026. Die bisherige VwV Produktives Lernen tritt mit Ablauf des 31. August 2026 außer Kraft.' }],
  'StAnzO.|2026|26': [{ slug: 'vwv-ostdeutsche-sportschulen', shortTitle: 'VwV Ostdeutsche Sportschulen', abbr: 'VwV Ostdeutsche Sportschulen', type: 'verwaltungsvorschrift', pageCount: 4, responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft', summary: 'Regelt Anerkennung, Aufnahme, Unterricht, Training, Schutz und Leistungsbewertung an Ostdeutschen Sportschulen.', effectiveOverride: '2026-09-01', predecessor: 'VwV Sportbetonte Schulen vom 17. August 2022', relatedNorms: ['schulordnung-polytechnische-oberschulen', 'schulordnung-erweiterte-oberschulen-und-abiturpruefung'], dateNote: 'Am 16. August 2026 verkündet; Inkrafttreten am 1. September 2026. Die VwV Sportbetonte Schulen tritt mit Ablauf des 31. August 2026 außer Kraft.' }],
  'StAnzO.|2026|27': [{ slug: 'vwv-lrs-foerderung', shortTitle: 'VwV LRS-Förderung', abbr: 'VwV LRS-Förderung', type: 'verwaltungsvorschrift', pageCount: 3, responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft', summary: 'Regelt Diagnostik, Förderung, Leistungsbewertung und Nachteilsausgleich bei Schwierigkeiten im Lesen und Rechtschreiben.', effectiveOverride: '2026-09-01', predecessor: 'VwV LRS-Förderung vom 29. Juni 2006', relatedNorms: ['schulordnung-polytechnische-oberschulen', 'schulordnung-erweiterte-oberschulen-und-abiturpruefung'], dateNote: 'Am 16. August 2026 verkündet; Inkrafttreten am 1. September 2026. Die bisherige VwV LRS-Förderung tritt mit Ablauf des 31. August 2026 außer Kraft.' }],
  'StAnzO.|2026|28': [{ slug: 'vwv-abschlussbildungsgang-lernen', shortTitle: 'VwV Abschlussbildungsgang Lernen', abbr: 'VwV Abschlussbildungsgang Lernen', type: 'verwaltungsvorschrift', pageCount: 3, responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft', summary: 'Regelt die Empfehlung für einen lernzielgleichen Abschlussbildungsgang bei festgestelltem Förderschwerpunkt Lernen.', effectiveOverride: '2026-09-01', predecessor: 'VwV Bildungsempfehlung und Empfehlung Hauptschulbildungsgang vom 14. Dezember 2018', relatedNorms: ['schulordnung-polytechnische-oberschulen', 'verordnung-zur-aenderung-der-schulordnung-foerderschulen-2026'], dateNote: 'Am 16. August 2026 verkündet; Inkrafttreten am 1. September 2026. Die in der Vorschrift bezeichneten Teile der bisherigen VwV treten teils ersatzlos, im Übrigen mit Ablauf des 31. August 2026 außer Kraft.' }],
  'StAnzO.|2026|29': [{ slug: 'vwv-bedarf-2026-2027', shortTitle: 'VwV Bedarf 2026/2027', abbr: 'VwV Bedarf 2026/2027', type: 'verwaltungsvorschrift', pageCount: 5, responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft', summary: 'Regelt Bedarfsermittlung, Unterrichtsversorgung, Klassen- und Kursbildung sowie Schuljahresablauf für das Schuljahr 2026/2027.', effectiveOverride: '2026-09-01', expiryDate: '2027-07-31', relatedNorms: ['schulordnung-polytechnische-oberschulen', 'schulordnung-erweiterte-oberschulen-und-abiturpruefung'], dateNote: 'Am 16. August 2026 verkündet; Inkrafttreten am 1. September 2026 und Außerkrafttreten mit Ablauf des 31. Juli 2027.' }],
  'StAnzO.|2026|30': [{ slug: 'aendvwv-beratungslehrer-2026', shortTitle: 'ÄndVwV Beratungslehrer', abbr: 'ÄndVwV Beratungslehrer', type: 'aenderungsvorschrift', pageCount: 3, responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft', summary: 'Passt die VwV Beratungslehrer an die neue Schulstruktur und die heutige Schulaufsicht an.', effectiveOverride: '2026-09-01', dateNote: 'Am 16. August 2026 verkündet; Inkrafttreten am 1. September 2026.' }],
  'StAnzO.|2026|31': [{ slug: 'aendvwv-radfahrausbildung-2026', shortTitle: 'ÄndVwV Radfahrausbildung', abbr: 'ÄndVwV Radfahrausbildung', type: 'aenderungsvorschrift', pageCount: 3, responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft', summary: 'Passt die gemeinsame Verwaltungsvorschrift zur Radfahrausbildung an die Primarstufe der Polytechnischen Oberschule und an die neue Schulaufsicht an.', effectiveOverride: '2026-09-01', relatedNorms: ['schulordnung-polytechnische-oberschulen'], dateNote: 'Am 16. August 2026 verkündet; Inkrafttreten am 1. September 2026.' }],
  'StAnzO.|2026|32': [{
    slug: 'erlass-lehrplan-geschichte-2026',
    shortTitle: 'Erlass Lehrpläne Geschichte 2026',
    type: 'verwaltungsvorschrift',
    pageCount: 28,
    pdfFileName: 'StAnzO. 2026 Nr. 32.pdf',
    verifiedAt: '2026-08-20',
    responsibleMinistry: 'Staatssekretariat für Volksbildung und Wissenschaft',
    summary: 'Führt die Lehrpläne Geschichte für die Polytechnische und die Erweiterte Oberschule fort und erweitert sie um Arbeiterbewegung, DDR-Geschichte sowie Friedliche Revolution und ostdeutsche Transformationsgeschichte.',
    effectiveOverride: '2026-09-01',
    relatedNorms: ['verwaltungsvorschrift-des-staatsministeriums-fur-volksbildung-und-wissenschaft-uber-lehrplane-und-stundentafel', 'vwv-stundentafel-eos', 'schulordnung-polytechnische-oberschulen', 'schulordnung-erweiterte-oberschulen-und-abiturpruefung'],
    dateNote: 'Am 19. August 2026 verkündet; Inkrafttreten am 1. September 2026. Der Erlass ist eine curriculare Verwaltungsvorschrift: Die fortgeführten Lehrpläne werden als fachliche Vorgaben dokumentiert, aber nicht als eigenständige Normen oder REVOSax-Stammnormen geführt.',
    sourceNotes: [
      {
        label: 'Ausgangslehrplan Polytechnische Oberschule',
        text: 'Der Erlass führt den Lehrplan Oberschule Geschichte 2004/2009/2019 fort und passt ihn für die Polytechnische Oberschule an. Die zugrunde liegende öffentliche Lehrplanfassung ist in der Lehrplan-Datenbank des sächsischen Schulportals dokumentiert: https://www.schulportal.sachsen.de/lplandb/index.php?lplanid=66&lplansc=gDx5PLSmVdrE0vN7n3G3&token=2f45b705e1df9828dc0200f3b43521a2 (abgerufen am 20. August 2026).',
      },
      {
        label: 'Ausgangslehrplan Erweiterte Oberschule',
        text: 'Der Erlass übernimmt Teile des Lehrplans Gymnasium Geschichte 2004/2007/2009/2011/2019 und führt sie für die Erweiterte Oberschule fort. Die zugrunde liegende öffentliche Lehrplanfassung ist in der Lehrplan-Datenbank des sächsischen Schulportals dokumentiert: https://www.schulportal.sachsen.de/lplandb/index.php?lplanid=65&lplansc=aCaTu4iKflh2vcW3XobR&token=9779f15fb00bd4de5c8df39a8982e3f1 (abgerufen am 20. August 2026).',
      },
      {
        label: 'Rechtsnatur der Lehrplanfassungen',
        text: 'Die beiden Lehrpläne sind fachliche Verwaltungsvorgaben und keine eigenständigen REVOSax-Stammnormen. Veröffentlichungs- und Änderungsnachweis des Portals ist deshalb der verkündete Erlass; konsolidierte Lesefassungen werden nur als nachgeordnete Arbeitsfassungen angekündigt.',
      },
    ],
  }],
  'StAnzO.|2026|33': [{
    slug: 'bekanntmachung-einsatzmedaille-monschau-2026',
    shortTitle: 'Einsatzmedaille „Monschau 2026“',
    type: 'bekanntmachung',
    pageCount: 6,
    pdfFileName: 'StAnzO. 2026 Nr. 33.pdf',
    verifiedAt: '2026-08-22',
    enactingBody: 'Staatspräsident des Freistaates Ostdeutschland',
    responsibleMinistry: 'Büro des Staatspräsidenten',
    subjects: ['Sicherheitsrecht und Polizeirecht'],
    summary: 'Stiftet die Einsatzmedaille „Monschau 2026“ für besondere Verdienste bei der Waldbrandkatastrophe vom 18. bis 20. August 2026 und regelt Voraussetzungen, Gestaltung und Verleihungsverfahren.',
    effectiveOverride: '2026-08-21',
    relatedNorms: ['bekanntmachung-des-ministerprasidenten-uber-die-stiftung-sta-1wxgxqu'],
    dateNote: 'Am 21. August 2026 verkündet und am selben Tag in Kraft getreten.',
    additionalPublicationEntries: [{
      id: 'bekanntmachung-des-ministerprasidenten-uber-die-stiftung-sta-1wxgxqu',
      title: 'Bekanntmachung des Ministerpräsidenten über die Stiftung staatlicher Auszeichnungen des Freistaates Ostdeutschland',
      type: 'bekanntmachung',
      citation: 'Geändert durch Abschnitt I der Bekanntmachung vom 21. August 2026 (StAnzO. 2026 Nr. 33 S. 2)',
      pages: '2',
      documentDate: '2026-08-21',
      normSlug: 'bekanntmachung-des-ministerprasidenten-uber-die-stiftung-sta-1wxgxqu',
      versionId: '2026-08-21',
    }],
  }],
  'StAnzO.|2026|34': [{
    slug: 'bekanntmachung-gemeinwirtschaftliche-strompreisleitlinie',
    shortTitle: 'Gemeinwirtschaftliche Strompreisleitlinie',
    type: 'bekanntmachung',
    pageCount: 5,
    pdfFileName: 'StAnzO. 2026 Nr. 34.pdf',
    verifiedAt: '2026-08-22',
    enactingBody: 'Verwaltungsrat der Landesenergiewerke Ost',
    responsibleMinistry: 'Landesenergiewerke Ost AöR',
    subjects: ['Umweltschutz, Abfallwirtschaft', 'Gewerbe- und Berufsrecht'],
    summary: 'Legt die gemeinwirtschaftliche Strompreisbildung der Landesenergiewerke Ost fest und führt zum 1. September 2026 den Ost-Stromtarif sowie einen vergünstigten Grundbedarfstarif ein.',
    effectiveOverride: '2026-09-01',
    relatedNorms: ['landesenergiewerke-gesetz', 'energie-und-waermevergesellschaftungsgesetz'],
    dateNote: 'Am 22. August 2026 verkündet; Inkrafttreten am 1. September 2026.',
  }],
  'StAnzO.|2026|35': [{
    slug: 'bekanntmachung-gemeinwirtschaftliche-waermepreisleitlinie',
    shortTitle: 'Gemeinwirtschaftliche Wärmepreisleitlinie',
    type: 'bekanntmachung',
    pageCount: 5,
    pdfFileName: 'StAnzO. 2026 Nr. 35.pdf',
    verifiedAt: '2026-08-22',
    enactingBody: 'Verwaltungsrat der Landesenergiewerke Ost',
    responsibleMinistry: 'Landesenergiewerke Ost AöR',
    subjects: ['Umweltschutz, Abfallwirtschaft', 'Gewerbe- und Berufsrecht'],
    summary: 'Legt die gemeinwirtschaftliche Wärmepreisbildung der Landesenergiewerke Ost fest, senkt Haushaltswärmepreise und führt zum 1. September 2026 einen vergünstigten Grundwärmetarif ein.',
    effectiveOverride: '2026-09-01',
    relatedNorms: ['landesenergiewerke-gesetz', 'energie-und-waermevergesellschaftungsgesetz', 'energie-und-waermefinanzierungsgesetz'],
    dateNote: 'Am 22. August 2026 verkündet; Inkrafttreten am 1. September 2026.',
  }],
  'StAnzO.|2026|36': [{
    slug: 'bekanntmachung-ode-betriebsgrundsaetze',
    shortTitle: 'Leitlinie gemeinwirtschaftlicher Eisenbahnbetrieb',
    type: 'bekanntmachung',
    pageCount: 5,
    pdfFileName: 'StAnzO. 2026 Nr. 36.pdf',
    verifiedAt: '2026-08-23',
    enactingBody: 'Verwaltungsrat der Ostdeutschen Eisenbahn',
    responsibleMinistry: 'Ostdeutsche Eisenbahn AöR',
    subjects: ['Verkehr', 'Gewerbe- und Berufsrecht'],
    summary: 'Verankert gemeinwirtschaftliche Betriebsgrundsätze, Betriebs- und Personalreserven, eine Fahrgastgarantie, eine einheitliche Wagenklasse und monatliche Qualitätsberichte der Ostdeutschen Eisenbahn.',
    effectiveOverride: '2026-08-24',
    relatedNorms: [
      'ostdeutsches-eisenbahngesetz',
      'ostdeutsche-eisenbahn-neuordnungsgesetz',
      'bekanntmachung-ovv-tarif-und-anschlusssicherung',
      'bekanntmachung-landesnetz-ost-und-ostdeutschlandtakt',
    ],
    dateNote: 'Am 23. August 2026 verkündet; Inkrafttreten am 24. August 2026.',
  }],
  'StAnzO.|2026|37': [{
    slug: 'bekanntmachung-ovv-tarif-und-anschlusssicherung',
    shortTitle: 'OVV-Tarif und Anschlusssicherung',
    type: 'bekanntmachung',
    pageCount: 5,
    pdfFileName: 'StAnzO. 2026 Nr. 37.pdf',
    verifiedAt: '2026-08-23',
    enactingBody: 'Verbandsversammlung des Ostdeutschen Verkehrsverbundes',
    responsibleMinistry: 'Ostdeutscher Verkehrsverbund',
    subjects: ['Verkehr', 'Allgemeines zum Sozialwesen'],
    summary: 'Setzt das Ost-Ticket auf 15 Euro, führt einen unentgeltlichen Sozialtarif und die grundsätzlich unentgeltliche Fahrradmitnahme ein und bestimmt Standards für Fahrgastinformation und Anschlusssicherung.',
    effectiveOverride: '2026-08-01',
    relatedNorms: [
      'erstes-gesetz-zur-anderung-des-gesetzes-uber-den-offentlichen-personennahverkehr',
      'ostdeutsches-eisenbahngesetz',
      'bekanntmachung-ode-betriebsgrundsaetze',
      'bekanntmachung-landesnetz-ost-und-ostdeutschlandtakt',
    ],
    dateNote: 'Am 23. August 2026 verkündet. Nummer 1 gilt rückwirkend seit 1. August 2026; die Nummern 2, 4, 6 und 7 treten am 1. September 2026 in Kraft. Für die Nummern 3 und 5 bestimmt die Bekanntmachung jeweils einen gesonderten, noch nicht kalendarisch festgelegten Geltungsbeginn.',
  }],
  'StAnzO.|2026|38': [{
    slug: 'bekanntmachung-landesnetz-ost-und-ostdeutschlandtakt',
    shortTitle: 'Landesnetz Ost und Ostdeutschlandtakt',
    type: 'bekanntmachung',
    pageCount: 6,
    pdfFileName: 'StAnzO. 2026 Nr. 38.pdf',
    verifiedAt: '2026-08-23',
    enactingBody: 'Staatssekretariat für Mobilität und regionale Entwicklung',
    responsibleMinistry: 'Staatssekretariat für Mobilität und regionale Entwicklung',
    subjects: ['Verkehr', 'Raumordnung, Landesplanung'],
    summary: 'Bestimmt das Landesnetz Ost und legt Planungsgrundsätze für Ostdeutschlandtakt, Betriebszeiten, Mobilitätsgrundversorgung, Taktknoten, Anschlusssicherung und Angebotsausbau fest.',
    effectiveOverride: '2026-08-24',
    relatedNorms: [
      'erstes-gesetz-zur-anderung-des-gesetzes-uber-den-offentlichen-personennahverkehr',
      'ostdeutsches-eisenbahngesetz',
      'ostdeutsche-eisenbahn-neuordnungsgesetz',
      'bekanntmachung-ode-betriebsgrundsaetze',
      'bekanntmachung-ovv-tarif-und-anschlusssicherung',
    ],
    dateNote: 'Am 23. August 2026 verkündet; Inkrafttreten am 24. August 2026. Takt- und Betriebszeitstandards werden schrittweise zum jeweils nächstmöglichen betrieblich umsetzbaren Fahrplanwechsel verwirklicht.',
  }],
  'StAnzO.|2026|39': [{
    slug: 'bekanntmachung-bestellung-gruendungsvorstand-interflug',
    shortTitle: 'Bestellung des Gründungsvorstandes der Interflug',
    type: 'bekanntmachung',
    pageCount: 2,
    pdfFileName: 'StAnzO. 2026 Nr. 39.pdf',
    verifiedAt: '2026-09-13',
    enactingBody: 'Staatsrat des Freistaates Ostdeutschland',
    responsibleMinistry: 'Staatssekretariat für Wirtschaft und Arbeit',
    subjects: ['Gewerbe- und Berufsrecht', 'Verkehr'],
    keywords: ['Gründungsvorstand', 'Joachim Hunold', 'Ralf Teckentrup', 'Klaus Wowereit'],
    summary: 'Bestellt Joachim Hunold, Ralf Teckentrup und Klaus Wowereit mit Wirkung vom 3. September 2026 zu Mitgliedern des Gründungsvorstandes der Interflug und begrenzt die Bestellung auf die Gründungsphase.',
    effectiveOverride: '2026-09-03',
    relatedNorms: ['interflug-gesetz', 'gesetz-zur-errichtung-der-interflug', 'bekanntmachung-beschaffung-anfangsflotte-interflug'],
    expiryDate: '2027-03-03',
    dateNote: 'Am 3. September 2026 verkündet; die Bestellung wirkt vom 3. September 2026 an und endet mit dem Amtsantritt des ersten vom Verwaltungsrat bestellten Vorstandes, spätestens mit Ablauf des 3. März 2027. Die Verweise auf § 23 Absatz 4 und § 14 Absatz 2 des Interflug-Gesetzes sind amtlich berichtigt.',
  }],
  'StAnzO.|2026|40': [{
    slug: 'bekanntmachung-beschaffung-anfangsflotte-interflug',
    shortTitle: 'Beschaffung der Anfangsflotte der Interflug',
    type: 'bekanntmachung',
    statusOverride: 'one-time-act',
    pageCount: 3,
    pdfFileName: 'StAnzO. 2026 Nr. 40.pdf',
    verifiedAt: '2026-09-04',
    enactingBody: 'Gründungsvorstand der Interflug',
    responsibleMinistry: 'Staatssekretariat für Wirtschaft und Arbeit',
    subjects: ['Gewerbe- und Berufsrecht', 'Verkehr'],
    keywords: ['Löschflugzeuge', 'AT-802F Fire Boss', 'Dash 8-400AT', 'Boeing 737-700 FireLiner', 'Beschaffungsprogramm'],
    summary: 'Macht die nach § 21 des Interflug-Gesetzes beschlossene Beschaffung der Anfangsflotte aus zehn Löschflugzeugen mit einem Beschaffungsvolumen von bis zu 105,5 Millionen Euro bekannt.',
    effectiveOverride: '2026-09-03',
    relatedNorms: ['interflug-gesetz', 'gesetz-zur-errichtung-der-interflug', 'bekanntmachung-bestellung-gruendungsvorstand-interflug'],
    dateNote: 'Am 3. September 2026 verkündet. Die Bekanntmachung dokumentiert einen abgeschlossenen Beschaffungsbeschluss des Gründungsvorstandes nach Zustimmung des Verwaltungsrates; sie begründet keine fortgeltende Regelung.',
  }],
  'StAnzO.|2026|42': [{
    slug: 'bekanntmachung-formation-zweiter-staatsrat',
    shortTitle: 'Formation des zweiten Staatsrates',
    type: 'bekanntmachung',
    statusOverride: 'one-time-act',
    pageCount: 2,
    pdfFileName: 'StAnzO. 2026 Nr. 42.pdf',
    verifiedAt: '2026-09-07',
    enactingBody: 'Präsident der Volkskammer des Freistaates Ostdeutschland',
    responsibleMinistry: 'Staatssekretariat für Rechtsstaatlichkeit und kulturelle Emanzipation',
    subjects: ['Staatliche Organisation', 'Verfassungsrecht'],
    keywords: ['Staatsrat', 'Volkskammer', 'Konstituierende Sitzung', 'Karl Honecker', 'Yannik Schmäle', 'Johanna Schwade', 'Tim Dieter'],
    summary: 'Macht bekannt, dass die achte Volkskammer am 7. September 2026 in ihrer konstituierenden Sitzung vier Mitglieder des zweiten Staatsrates gewählt und ihre Geschäftsbereiche bezeichnet hat; die Gewählten wurden vereidigt und ernannt.',
    effectiveOverride: '2026-09-07',
    relatedNorms: ['staatsverfassung-des-freistaates-ostdeutschland', 'erstes-gesetz-zur-grossen-staatsreform'],
    dateNote: 'Am 7. September 2026 verkündet. Die Bekanntmachung des Präsidenten der Volkskammer dokumentiert die Wahl des Staatsrates als Liste nach Artikel 60 Absatz 1 in Verbindung mit Artikel 60 Absatz 2 Satz 2 der Staatsverfassung; mit dieser Wahl sind die bisherigen Mitglieder des Staatsrates abberufen. Sie begründet keine fortgeltende Regelung.',
  }],
  'StAnzO.|2026|45': [{
    slug: 'sicherheitserlass-kritis-09-2026',
    shortTitle: 'Sicherheitserlass KRITIS 09/2026',
    shortTitleSource: 'official',
    type: 'verwaltungsvorschrift',
    pageCount: 5,
    pdfFileName: 'StAnzO. 2026 Nr. 45.pdf',
    verifiedAt: '2026-09-13',
    enactingBody: 'Staatsrat für Frieden',
    responsibleMinistry: 'Staatsrat für Frieden',
    subjects: ['Sicherheitsrecht und Polizeirecht'],
    keywords: ['Drohnenabwehr', 'Sabotage', 'Objektschutz'],
    summary: 'Regelt vorläufige Schutzmaßnahmen für gefährdete Infrastruktur, besondere Gefährdungsbewertungen für Flughäfen, die Behandlung von Drohnenlagen und ein gemeinsames Lagebild. Polizeiliche Maßnahmen bleiben an bestehende gesetzliche Befugnisse gebunden.',
    effectiveOverride: '2026-09-08',
  }],
  'StAnzO.|2026|43': [{
    slug: 'vwv-ddr-reimport-kleinkraftraeder',
    shortTitle: 'VwV DDR-Reimport-Kleinkrafträder',
    abbr: 'VwV DDR-Reimport-Kleinkrafträder',
    type: 'verwaltungsvorschrift',
    pageCount: 6,
    pdfFileName: 'StAnzO. 2026 Nr. 43.pdf',
    verifiedAt: '2026-09-08',
    enactingBody: 'Staatsrat für Überfluss',
    responsibleMinistry: 'Staatssekretariat für Mobilität und regionale Entwicklung',
    subjects: ['Verkehr'],
    keywords: ['Kleinkraftrad', 'Fahrrad mit Hilfsmotor', 'Betriebserlaubnis', 'Einigungsvertrag', 'Bestandsschutz', 'Landesamt für Straßenbau und Verkehr'],
    summary: 'Regelt, unter welchen Voraussetzungen die zuständigen Behörden für reimportierte Kleinkrafträder und Fahrräder mit Hilfsmotor aus Produktion der Deutschen Demokratischen Republik eine Betriebserlaubnis erteilen, welches Gutachten dafür nötig ist und welche Angaben die Betriebserlaubnis enthalten muss.',
    effectiveOverride: '2026-09-09',
    relatedNorms: ['ostdeutsches-strassenverkehrsrechtsgesetz', 'ostdeutsche-strassenverkehrsrechtsverordnung'],
    dateNote: 'Am 8. September 2026 verkündet; nach Nummer 9 tritt die Verwaltungsvorschrift am Tag nach ihrer Veröffentlichung, also am 9. September 2026, in Kraft.',
  }],
  'OGVBl.|2026|76': [{
    slug: 'fuenftes-gesetz-zur-grossen-staatsreform',
    shortTitle: 'Fünftes Gesetz zur Großen Staatsreform',
    type: 'aenderungsvorschrift',
    pageCount: 21,
    pdfFileName: 'OGVBl. 2026 Nr. 76.pdf',
    verifiedAt: '2026-09-12',
    enactingBody: 'Volkskammer des Freistaates Ostdeutschland',
    responsibleMinistry: 'Staatssekretariat für Rechtsstaatlichkeit und Justiz',
    subjects: ['Verfassungsrecht'],
    keywords: ['Sozialistische Staatsverfassung', 'Volkseigentum', 'Gesellschafts- und Wirtschaftsplan', 'Recht auf Arbeit', 'Privatisierungsschutz', 'Gesetzesvertretende Rechtsverordnung'],
    summary: 'Ändert die Staatsverfassung im Anschluss an die Volksbefragung 2026: erklärt Ostdeutschland zum sozialistischen Freistaat, gliedert soziale und ökonomische Grundlagen als neue Abschnitte ein, verankert Recht auf Arbeit, Volkseigentum, Gesellschafts- und Wirtschaftsplan, Wirtschaftsdemokratie und den Privatisierungsschutz neu und passt das Daseinsvorsorgegesetz, die Haushaltsordnung, das Gemeingut-Wohnen-Gesetz, das Landesantidiskriminierungsgesetz und das Vergesellschaftungsrahmengesetz an.',
    affectedNorms: [
      'staatsverfassung-des-freistaates-ostdeutschland',
      'ostdeutsches-daseinsvorsorgegesetz',
      'saechsische-haushaltsordnung',
      'gemeingut-wohnen-gesetz',
      'ostdeutsches-landesantidiskriminierungsgesetz',
      'vergesellschaftungsrahmengesetz',
    ],
    relatedNorms: ['erstes-gesetz-zur-grossen-staatsreform', 'zweites-gesetz-zur-grossen-staatsreform', 'drittes-gesetz-zur-grossen-staatsreform', 'viertes-gesetz-zur-grossen-staatsreform', 'volksbefragungsverordnung-2026'],
    dateNote: 'Am 12. September 2026 verkündet und nach Artikel 7 am selben Tag in Kraft getreten.',
  }],
  'OGVBl.|2026|77': [
    {
      slug: 'besonderes-gesetz-ueber-wohnen-gesundheit-und-pflege',
      shortTitle: 'Einführungsgesetz Soziale Grundversorgung',
      type: 'aenderungsvorschrift',
      pageCount: 30,
      pdfFileName: 'OGVBl. 2026 Nr. 77.pdf',
      verifiedAt: '2026-09-13',
      enactingBody: 'Volkskammer des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat für Gesundheits- und Sozialwesen',
      subjects: ['Allgemeines zum Sozialwesen', 'Wohnungsbau, Wohnungswesen', 'Öffentlicher Gesundheitsdienst'],
      keywords: ['Soziale Grundversorgung', 'Mindestversorgungsstandards', 'Versorgungssicherung'],
      summary: 'Führt das Soziale Grundversorgungsgesetz ein, trifft Übergangsregeln für die erste Planung und ändert das Gemeingut-Wohnen-Gesetz, das Ostdeutsche Krankenhausgesetz und das Krankenhaussicherungs- und Rekommunalisierungsfondsgesetz.',
      affectedNorms: ['gemeingut-wohnen-gesetz', 'ostdeutsches-krankenhausgesetz', 'ostdeutsches-krankenhaussicherungsund-rekommunalisierungsfondsgesetz'],
      effectiveOverride: '2026-09-12',
      dateNote: 'Am 12. September 2026 verkündet; nach Artikel 6 am Tag der Verkündung in Kraft getreten, weil Artikel 1 des Fünften Gesetzes zur Großen Staatsreform an demselben Tag in Kraft trat.',
    },
    {
      pages: '2–25',
      slug: 'soziale-grundversorgungsgesetz',
      shortTitle: 'Soziale Grundversorgungsgesetz',
      abbr: 'SoGrVG',
      type: 'gesetz',
      pageCount: 30,
      pdfFileName: 'OGVBl. 2026 Nr. 77.pdf',
      verifiedAt: '2026-09-13',
      enactingBody: 'Volkskammer des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat für Gesundheits- und Sozialwesen',
      subjects: ['Allgemeines zum Sozialwesen', 'Wohnungsbau, Wohnungswesen', 'Öffentlicher Gesundheitsdienst', 'Behindertenfürsorge, Kriegsopferfürsorge, Pflege'],
      keywords: ['Mindestversorgungsstandards', 'Versorgungsmonitoring', 'Unterdeckung', 'Wohnraumbedarfsplanung', 'Schutz vor Wohnungslosigkeit', 'Gemeindepflege', 'Pflegenottelefon', 'Grundversorgungskonferenz'],
      summary: 'Konkretisiert die Gewährleistungen der Staatsverfassung für Wohnen, Gesundheit, Pflege und öffentlichen Gesundheitsdienst: Fachteil Soziale Grundversorgung im Landesrahmenplan, regionale Mindestversorgungsstandards, Versorgungsmonitoring, Feststellung von Unterdeckungen und Versorgungssicherungspläne, Wohnraumbedarfsplanung und Schutz vor Wohnungslosigkeit, Sicherung versorgungsnotwendiger Krankenhäuser, Pflegeinfrastrukturplanung, Gemeindepflege, Pflegenottelefon sowie Grundversorgungskonferenzen und Beteiligung.',
      effectiveOverride: '2026-09-12',
      relatedNorms: ['besonderes-gesetz-ueber-wohnen-gesundheit-und-pflege', 'ostdeutsches-daseinsvorsorgegesetz', 'gemeingut-wohnen-gesetz', 'ostdeutsches-krankenhausgesetz', 'ostdeutsches-krankenhaussicherungsund-rekommunalisierungsfondsgesetz'],
      dateNote: 'Am 12. September 2026 verkündet und nach Artikel 6 des Einführungsgesetzes am selben Tag in Kraft getreten.',
    },
  ],
  'OGVBl.|2026|78': [
    {
      slug: 'gesetz-zur-einfuehrung-eines-boden-und-naturvermoegensgesetzes',
      shortTitle: 'Einführungsgesetz Boden- und Naturvermögen',
      type: 'aenderungsvorschrift',
      pageCount: 51,
      pdfFileName: 'OGVBl. 2026 Nr. 78.pdf',
      verifiedAt: '2026-09-12',
      enactingBody: 'Volkskammer des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat der Finanzen',
      subjects: ['Vermessungs- und Katasterwesen, Grundstücksverkehr', 'Landwirtschaft und Ernährungswirtschaft', 'Forstwirtschaft, Jagd, Fischerei, Naturschutz'],
      keywords: ['Bodenfonds', 'Volksacker', 'Bodenpolitik'],
      summary: 'Führt das Boden- und Naturvermögensgesetz ein, regelt den Aufbau des Landesbodenfonds und benennt die Einschränkung des Rechts auf Datenschutz.',
      effectiveOverride: '2026-09-12',
      dateNote: 'Am 12. September 2026 verkündet; nach Artikel 4 am Tag der Verkündung in Kraft getreten, weil das Gemeinvermögensschutzgesetz an demselben Tag in Kraft trat.',
    },
    {
      pages: '2–50',
      slug: 'boden-und-naturvermoegensgesetz',
      shortTitle: 'Boden- und Naturvermögensgesetz',
      abbr: 'BodNatVG',
      type: 'gesetz',
      pageCount: 51,
      pdfFileName: 'OGVBl. 2026 Nr. 78.pdf',
      verifiedAt: '2026-09-12',
      enactingBody: 'Volkskammer des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat der Finanzen',
      subjects: ['Vermessungs- und Katasterwesen, Grundstücksverkehr', 'Landwirtschaft und Ernährungswirtschaft', 'Forstwirtschaft, Jagd, Fischerei, Naturschutz', 'Wohnungsbau, Wohnungswesen'],
      keywords: ['Bodenfonds', 'Volksacker', 'Bodenbevorratungsplan', 'Erbbaurecht', 'Bodenbeirat', 'Boden- und Naturvermögensregister', 'Bodenmarktbeobachtung', 'Öffentlicher Wald', 'Moore'],
      summary: 'Errichtet den Landesbodenfonds Ostdeutschland als Anstalt des öffentlichen Rechts mit Sitz in Magdeburg, bindet öffentlichen Boden und öffentliches Naturvermögen an Gemeinwohl und Volkseigentum, ordnet Erwerb, Bodenbevorratung, Erbbaurecht und Pacht statt Veräußerung, Vergabe nach sozialen, landwirtschaftlichen, ökologischen und gemeinwirtschaftlichen Kriterien, den Volksacker, den Schutz von Wald, Mooren und Gewässern sowie Register, Jahresbericht und Bodenmarktbeobachtung.',
      effectiveOverride: '2026-09-12',
      relatedNorms: ['gesetz-zur-einfuehrung-eines-boden-und-naturvermoegensgesetzes', 'gemeinvermoegensschutzgesetz', 'vergesellschaftungsrahmengesetz', 'gemeingut-wohnen-gesetz'],
      dateNote: 'Am 12. September 2026 verkündet und nach Artikel 4 des Einführungsgesetzes am selben Tag in Kraft getreten.',
    },
  ],
  'OGVBl.|2026|79': [
    {
      slug: 'gesetz-zur-einfuehrung-eines-gemeinvermoegensschutzgesetzes',
      shortTitle: 'Einführungsgesetz Gemeinvermögensschutz',
      type: 'aenderungsvorschrift',
      pageCount: 31,
      pdfFileName: 'OGVBl. 2026 Nr. 79.pdf',
      verifiedAt: '2026-09-12',
      enactingBody: 'Volkskammer des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat der Finanzen',
      subjects: ['Haushaltwesen, Rechnungshof', 'Verfassungsrecht'],
      keywords: ['Gemeinvermögen', 'Volkseigentum', 'Privatisierungsschutz'],
      summary: 'Führt das Gemeinvermögensschutzgesetz ein, ordnet die Ersterhebung des gemeinwirtschaftlichen Vermögens an und passt das Gemeingut-Wohnen-Gesetz, das Energie- und Wärmevergesellschaftungsgesetz, das Landesenergiewerke-Gesetz, das Ostdeutsche-Netze-Gesetz, das Ostdeutsche Eisenbahngesetz, das Krankenhaussicherungs- und Rekommunalisierungsfondsgesetz, die Gemeindeordnung und das Interflug-Gesetz an.',
      affectedNorms: [
        'gemeingut-wohnen-gesetz',
        'energie-und-waermevergesellschaftungsgesetz',
        'landesenergiewerke-gesetz',
        'ostdeutsche-netze-gesetz',
        'ostdeutsches-eisenbahngesetz',
        'ostdeutsches-krankenhaussicherungsund-rekommunalisierungsfondsgesetz',
        'saechsische-gemeindeordnung',
        'interflug-gesetz',
      ],
      effectiveOverride: '2026-09-12',
      dateNote: 'Am 12. September 2026 verkündet; nach Artikel 11 am Tag der Verkündung in Kraft getreten, weil Artikel 1 des Fünften Gesetzes zur Großen Staatsreform an demselben Tag in Kraft trat.',
    },
    {
      pages: '2–25',
      slug: 'gemeinvermoegensschutzgesetz',
      shortTitle: 'Gemeinvermögensschutzgesetz',
      abbr: 'GemVSchG',
      type: 'gesetz',
      pageCount: 31,
      pdfFileName: 'OGVBl. 2026 Nr. 79.pdf',
      verifiedAt: '2026-09-12',
      enactingBody: 'Volkskammer des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat der Finanzen',
      subjects: ['Haushaltwesen, Rechnungshof', 'Verfassungsrecht', 'Kommunales Vermögen'],
      keywords: ['Gemeinwirtschaftliches Vermögen', 'Volkseigentum', 'Gemeinvermögensregister', 'Beherrschender öffentlicher Einfluss', 'Gemeinvermögensprüfung', 'Besonderes Einzelfallgesetz', 'Privatisierung', 'Veräußerungserlöse'],
      summary: 'Bestimmt gemeinwirtschaftliches Vermögen, Volkseigentum und besonders geschütztes öffentliches Vermögen, führt ein öffentliches Gemeinvermögensregister ein, regelt Bewirtschaftung, Kreditaufnahme, Überlassung und das Umgehungsverbot, unterwirft erhebliche Vermögensmaßnahmen einer Gemeinvermögensprüfung mit parlamentarischer Beteiligung und verlangt für Privatisierungen nach Artikel 95a der Staatsverfassung ein besonderes Einzelfallgesetz; Veräußerungserlöse bleiben zweckgebunden.',
      effectiveOverride: '2026-09-12',
      relatedNorms: ['gesetz-zur-einfuehrung-eines-gemeinvermoegensschutzgesetzes', 'boden-und-naturvermoegensgesetz', 'ostdeutsches-daseinsvorsorgegesetz', 'vergesellschaftungsrahmengesetz'],
      dateNote: 'Am 12. September 2026 verkündet und nach Artikel 11 des Einführungsgesetzes am selben Tag in Kraft getreten.',
    },
  ],
  'OGVBl.|2026|75': [{
    slug: 'organisationserlass-09-2026',
    shortTitle: 'Organisationserlass 09/2026',
    shortTitleSource: 'official',
    type: 'verwaltungsvorschrift',
    pageCount: 10,
    pdfFileName: 'OGVBl. 2026 Nr. 75.pdf',
    verifiedAt: '2026-09-07',
    enactingBody: 'Staatsrat des Freistaates Ostdeutschland',
    responsibleMinistry: 'Büro des Staatspräsidenten',
    subjects: ['Staatliche Organisation', 'Allgemeine Verwaltung'],
    keywords: ['Geschäftsbereich', 'Überfluss', 'Frieden', 'Liebe', 'Wahrheit', 'Staatssekretariat', 'Büro des Staatspräsidenten'],
    summary: 'Grenzt die vier Geschäftsbereiche des zweiten Staatsrates ab, ordnet ihnen zehn Staatssekretariate zu, benennt das Innenressort und das Wirtschaftsressort um, führt Nachhaltigkeit und Energie mit Land-, Forst- und Küstenwirtschaft zusammen, teilt das Ressort für Rechtsstaatlichkeit und kulturelle Emanzipation und stellt das Büro des Staatspräsidenten unmittelbar unter den Staatspräsidenten.',
    effectiveOverride: '2026-09-07',
    relatedNorms: ['staatsverfassung-des-freistaates-ostdeutschland', 'bekanntmachung-formation-zweiter-staatsrat'],
    dateNote: 'Am 7. September 2026 verkündet und nach Abschnitt XII mit der Bekanntmachung in Kraft getreten. Mit dem Inkrafttreten treten entgegenstehende Geschäftsverteilungsbeschlüsse, Organisationsanordnungen und Übergangsregelungen des ersten Staatsrates außer Kraft.',
  }],
  'OGVBl.|2026|69': [{
    slug: 'sicherheitsueberpruefungsfeststellungsverordnung',
    shortTitle: 'Sicherheitsüberprüfungsfeststellungsverordnung',
    abbr: 'SÜFV-O',
    type: 'verordnung',
    pageCount: 5,
    pdfFileName: 'OGVBl. 2026 Nr. 69.pdf',
    verifiedAt: '2026-09-02',
    enactingBody: 'Staatsrat des Freistaates Ostdeutschland',
    responsibleMinistry: 'Staatssekretariat für Staats- und Grenzsicherheit',
    subjects: ['Sicherheitsrecht und Polizeirecht'],
    summary: 'Bestimmt die lebens- und verteidigungswichtigen Einrichtungen, für deren Aufgabenwahrnehmung Sicherheitsüberprüfungen erforderlich sind.',
    dateNote: 'Am 31. August 2026 verkündet und am 1. September 2026 in Kraft getreten.',
  }],
  'OGVBl.|2026|70': [
    {
      slug: 'besonderes-gesetz-zur-neuregelung-des-hoheitszeichenrechts',
      shortTitle: 'Besonderes Gesetz zur Neuregelung des Hoheitszeichenrechts',
      type: 'aenderungsvorschrift',
      pageCount: 15,
      pdfFileName: 'OGVBl. 2026 Nr. 70.pdf',
      verifiedAt: '2026-09-02',
      enactingBody: 'Landtag des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat des Innern und für Wohnungswirtschaft',
      subjects: ['Verfassungsrecht'],
      summary: 'Führt ein neues Gesetz über die Hoheitszeichen ein, hebt das bisherige Gesetz über die Hoheitszeichen auf und regelt Übergangsrecht sowie die Fortgeltung der Hoheitszeichenverordnung.',
      affectedNorms: ['gesetz-zur-einfuhrung-eines-hoheitszeichengesetzes', 'hoheitszeichenverordnung'],
      dateNote: 'Am 2. September 2026 verkündet und am selben Tag in Kraft getreten.',
    },
    {
      pages: '2–13, 15',
      slug: 'ostdeutsches-hoheitszeichengesetz',
      shortTitle: 'Ostdeutsches Hoheitszeichengesetz',
      abbr: 'OHzG',
      type: 'gesetz',
      pageCount: 15,
      pdfFileName: 'OGVBl. 2026 Nr. 70.pdf',
      verifiedAt: '2026-09-02',
      enactingBody: 'Landtag des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat des Innern und für Wohnungswirtschaft',
      subjects: ['Verfassungsrecht'],
      summary: 'Bestimmt die Hoheitszeichen des Freistaates Ostdeutschland und ihre Verwendung.',
      predecessor: 'Gesetz über die Hoheitszeichen des Ostdeutschen Freistaates vom 23. März 2026, erlassen durch Artikel 4 des Gesetzes zur Einführung eines Hoheitszeichengesetzes vom 23. März 2026 (OGVBl. 2026 Nr. 17)',
      relatedNorms: ['besonderes-gesetz-zur-neuregelung-des-hoheitszeichenrechts', 'hoheitszeichenverordnung'],
      dateNote: 'Am 2. September 2026 verkündet und am selben Tag in Kraft getreten.',
    },
  ],
  'OGVBl.|2026|71': [
    {
      slug: 'gesetz-zur-einfuehrung-eines-besonderen-gesetzes-ueber-die-oeffentliche-daseinsvorsorge',
      shortTitle: 'Einführungsgesetz Daseinsvorsorge',
      type: 'aenderungsvorschrift',
      pageCount: 15,
      pdfFileName: 'OGVBl. 2026 Nr. 71.pdf',
      verifiedAt: '2026-09-02',
      enactingBody: 'Landtag des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft und Arbeit',
      subjects: ['Gewerbe- und Berufsrecht', 'Verfassungsrecht'],
      summary: 'Führt das Ostdeutsche Daseinsvorsorgegesetz ein und ergänzt die Ostdeutsche Haushaltsordnung um eine Regelung zur Überlassung landeseigener Liegenschaften.',
      affectedNorms: ['saechsische-haushaltsordnung'],
      dateNote: 'Am 2. September 2026 verkündet; Inkrafttreten am 3. September 2026.',
    },
    {
      pages: '2–14',
      slug: 'ostdeutsches-daseinsvorsorgegesetz',
      shortTitle: 'Ostdeutsches Daseinsvorsorgegesetz',
      abbr: 'OstDVG',
      type: 'gesetz',
      pageCount: 15,
      pdfFileName: 'OGVBl. 2026 Nr. 71.pdf',
      verifiedAt: '2026-09-02',
      enactingBody: 'Landtag des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft und Arbeit',
      subjects: ['Gewerbe- und Berufsrecht', 'Verfassungsrecht'],
      summary: 'Bestimmt die öffentliche Daseinsvorsorge als staatliche Aufgabe, ihre Verantwortungsträger und die Grundsätze ihrer Sicherstellung.',
      relatedNorms: ['gesetz-zur-einfuehrung-eines-besonderen-gesetzes-ueber-die-oeffentliche-daseinsvorsorge', 'saechsische-haushaltsordnung'],
      dateNote: 'Am 2. September 2026 verkündet; Inkrafttreten am 3. September 2026.',
    },
  ],
  'OGVBl.|2026|72': [{
    slug: 'gesetz-zur-einfuehrung-von-hinweisgebermeldestellen',
    shortTitle: 'Gesetz zur Einführung von Hinweisgebermeldestellen',
    type: 'aenderungsvorschrift',
    pageCount: 3,
    pdfFileName: 'OGVBl. 2026 Nr. 72.pdf',
    verifiedAt: '2026-09-13',
    enactingBody: 'Landtag des Freistaates Ostdeutschland',
    responsibleMinistry: 'Staatssekretariat des Innern und für Wohnungswirtschaft',
    subjects: ['Kommunalrecht', 'Allgemeine Verwaltung'],
    summary: 'Führt bei Gemeinden, Landkreisen und Bezirken interne Meldestellen für Hinweisgeber:innen ein.',
    affectedNorms: ['saechsische-gemeindeordnung', 'saechsische-landkreisordnung', 'ostdeutsche-bezirksordnung'],
    dateNote: 'Am 2. September 2026 verkündet; Inkrafttreten am 1. Oktober 2026.',
  }],
  'OGVBl.|2026|73': [
    {
      slug: 'gesetz-zur-einfuehrung-eines-zinnwald-vergesellschaftungsgesetzes',
      shortTitle: 'Einführungsgesetz Zinnwald-Vergesellschaftung',
      type: 'aenderungsvorschrift',
      pageCount: 6,
      pdfFileName: 'OGVBl. 2026 Nr. 73.pdf',
      verifiedAt: '2026-09-02',
      enactingBody: 'Landtag des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft und Arbeit',
      subjects: ['Gewerbe- und Berufsrecht'],
      summary: 'Führt das Gesetz zur Vergesellschaftung des Lithiumprojekts Zinnwald ein.',
      dateNote: 'Am 2. September 2026 verkündet und am selben Tag in Kraft getreten.',
    },
    {
      pages: '2–6',
      slug: 'zinnwald-vergesellschaftungsgesetz',
      shortTitle: 'Zinnwald-Vergesellschaftungsgesetz',
      abbr: 'ZinnVG',
      type: 'gesetz',
      pageCount: 6,
      pdfFileName: 'OGVBl. 2026 Nr. 73.pdf',
      verifiedAt: '2026-09-02',
      enactingBody: 'Landtag des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft und Arbeit',
      subjects: ['Gewerbe- und Berufsrecht'],
      summary: 'Regelt die Vergesellschaftung des Lithiumprojekts Zinnwald.',
      relatedNorms: ['gesetz-zur-einfuehrung-eines-zinnwald-vergesellschaftungsgesetzes'],
      dateNote: 'Am 2. September 2026 verkündet und am selben Tag in Kraft getreten.',
    },
  ],
  'OGVBl.|2026|74': [
    {
      slug: 'gesetz-zur-errichtung-der-interflug',
      shortTitle: 'Gesetz zur Errichtung der Interflug',
      type: 'aenderungsvorschrift',
      pageCount: 14,
      pdfFileName: 'OGVBl. 2026 Nr. 74.pdf',
      verifiedAt: '2026-09-02',
      enactingBody: 'Landtag des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft und Arbeit',
      subjects: ['Gewerbe- und Berufsrecht', 'Verkehr'],
      summary: 'Errichtet die Interflug und führt das Gesetz über die Interflug ein.',
      dateNote: 'Am 2. September 2026 verkündet; Inkrafttreten am 3. September 2026.',
    },
    {
      pages: '2–14',
      slug: 'interflug-gesetz',
      shortTitle: 'Interflug-Gesetz',
      abbr: 'InterflugG',
      type: 'gesetz',
      pageCount: 14,
      pdfFileName: 'OGVBl. 2026 Nr. 74.pdf',
      verifiedAt: '2026-09-02',
      enactingBody: 'Landtag des Freistaates Ostdeutschland',
      responsibleMinistry: 'Staatssekretariat für Wirtschaft und Arbeit',
      subjects: ['Gewerbe- und Berufsrecht', 'Verkehr'],
      summary: 'Bestimmt Aufgaben, Organisation und Aufsicht der Interflug.',
      relatedNorms: ['gesetz-zur-errichtung-der-interflug', 'bekanntmachung-bestellung-gruendungsvorstand-interflug', 'bekanntmachung-beschaffung-anfangsflotte-interflug'],
      dateNote: 'Am 2. September 2026 verkündet; Inkrafttreten am 3. September 2026.',
    },
  ],
  'OVertrBl.|2026|4': [{
    slug: 'staatsvertrag-zur-anderung-des-staatsvertrages-uber-den-nord-122dpnt',
    shortTitle: 'Staatsvertrag zur Änderung des Staatsvertrages über den Norddeutschen Rundfunk und zur Überleitung der in Mecklenburg-Vorpommern belegenen NDR-Strukturen auf den Ostdeutschen Fernsehfunk',
    // Der Staatsvertrag wird als Staatsvertrag verkündet, ändert aber eine Stammnorm: seit der
    // Konsolidierung des NDR-Staatsvertrages trägt er den Normtyp der Änderungsvorschrift. Der
    // Verkündungseintrag bleibt davon unberührt (scripts/lib/publication-entry-types.mjs).
    type: 'aenderungsvorschrift',
    affectedNorms: ['ndr-staatsvertrag'],
    pageCount: 9,
    pdfFileName: 'OVertrBl. 2026 Nr. 4.pdf',
    verifiedAt: '2026-09-02',
    enactingBody: null,
    responsibleMinistry: 'Staatskanzlei des Freistaates Ostdeutschland',
    subjects: ['Presse-, Rundfunk-, Filmwesen', 'Staatsverträge, Abkommen, Durchführung völkerrechtlicher und zwischenstaatlicher Vereinbarungen, Auslandsbeziehungen'],
    summary: 'Ändert den NDR-Staatsvertrag, sodass Mecklenburg-Vorpommern als Vertragsland, in Rundfunkrat und Verwaltungsrat sowie bei der Finanzierung entfällt, beendet die Mitträgerschaft Mecklenburg-Vorpommerns am Norddeutschen Rundfunk zum Überleitungsstichtag und regelt die Überleitung von Vermögen, Personal und Verbreitung der dort belegenen NDR-Strukturen auf den Ostdeutschen Fernsehfunk.',
    effectiveOverride: '2026-09-03',
    versionId: '2026-03-08',
    validFrom: '2026-09-03',
    historyDate: '2026-03-08',
    historyTitle: 'Staatsvertrag geschlossen.',
    relatedNorms: ['bekanntmachung-ueber-das-inkrafttreten-des-ndr-aenderungs-und-ueberleitungsstaatsvertrages'],
    dateNote: 'Am 8. März 2026 geschlossen und am 24. März 2026 verkündet. Nach der Bekanntmachung vom 2. September 2026 tritt der Staatsvertrag am 3. September 2026 in Kraft.',
    editorialResolutions: [{
      id: 'ndr-vertragsblatt-4-quellenkorrektur-2026-09-02',
      status: 'resolved-source-conflict',
      decisionDate: '2026-09-02',
      issue: 'Die zuvor versionierte und gesperrte Fassung von OVertrBl. 2026 Nr. 4 enthielt in Anlage 1 einen fehlerhaften unausgefüllten Mustergesetz-Platzhalter anstelle der tatsächlich geänderten Ausgangsnorm.',
      publishedText: 'Der Staatsvertrag über den Norddeutschen Rundfunk (NDR-Staatsvertrag) vom 4./9. März 2021 (GVOBl. M-V S. 797) wird wie folgt geändert:',
      resolvedApplication: 'Für die Erfassung des Änderungsstaatsvertrags ist ausschließlich die korrigierte Fassung von OVertrBl. 2026 Nr. 4 maßgeblich. Der frühere Mustergesetz-Platzhalter wird nicht als eigene Zielnorm ausgewertet.',
      rationale: 'Die frühere Fassung beruhte auf einem Fehler in den Quellen. Die korrigierte strukturtragende HTML-Fassung und die dazugehörige PDF-Fassung bezeichnen übereinstimmend den NDR-Staatsvertrag als Zielnorm und ersetzen die gesperrte fehlerhafte Ausgabe.',
      evidence: [
        'Gesetze/OVertrBl. 2026 Nr. 4.html',
        'Gesetze/OVertrBl. 2026 Nr. 4.pdf',
        'content/verkuendungen/overtrbl-2026-04.json',
        'content/normen/staatsvertrag-zur-anderung-des-staatsvertrages-uber-den-nord-122dpnt/versions/2026-03-08.json',
      ],
    }],
  }],
  'OVertrBl.|2026|5': [{
    slug: 'bekanntmachung-ueber-das-inkrafttreten-des-ndr-aenderungs-und-ueberleitungsstaatsvertrages',
    shortTitle: 'Bekanntmachung zum Inkrafttreten des NDR-Änderungs- und Überleitungsstaatsvertrages',
    type: 'bekanntmachung',
    statusOverride: 'one-time-act',
    pageCount: 2,
    pdfFileName: 'OVertrBl. 2026 Nr. 5.pdf',
    verifiedAt: '2026-09-02',
    enactingBody: 'Staatspräsident des Freistaates Ostdeutschland',
    responsibleMinistry: 'Staatskanzlei des Freistaates Ostdeutschland',
    subjects: ['Presse-, Rundfunk-, Filmwesen', 'Staatsverträge, Abkommen, Durchführung völkerrechtlicher und zwischenstaatlicher Vereinbarungen, Auslandsbeziehungen'],
    summary: 'Macht bekannt, dass der NDR-Änderungs- und Überleitungsstaatsvertrag nach Austausch der Ratifikationsurkunden am 3. September 2026 in Kraft tritt.',
    relatedNorms: ['staatsvertrag-zur-anderung-des-staatsvertrages-uber-den-nord-122dpnt'],
    dateNote: 'Am 2. September 2026 verkündet. Der Staatsvertrag tritt am 3. September 2026 in Kraft.',
  }],
};

function publicationConfigKey(parsed) {
  return publicationIdentityKey(parsed.publication, parsed.year, parsed.issue);
}

// Sonderfälle der Altausgaben gelten nur für das Gesetz- und Verordnungsblatt 2026; gleich
// nummerierte Ausgaben anderer Blätter (etwa StAnzO. 2026 Nr. 59) fallen nicht darunter.
function isOgvbl2026Issue(parsed, issue) {
  return parsed.publication === 'OGVBl.' && parsed.year === 2026 && parsed.issue === issue;
}

function configuredNormsFor(parsed) {
  return NEW_PUBLICATION_CONFIG[publicationConfigKey(parsed)] ??
    (parsed.publication === 'OGVBl.' && parsed.year === 2026 ? ISSUE_CONFIG[parsed.issue] : undefined);
}

function configuredSubjectsFor(parsed) {
  return NEW_PUBLICATION_CONFIG[publicationConfigKey(parsed)]
    ? SCHOOL_LAW_SUBJECTS
    : ISSUE_SUBJECTS[parsed.issue];
}

/**
 * Sachgebiete in der Speicherform: höchstens drei, ohne Wiederholung, das Hauptsachgebiet
 * an erster Stelle (primarySubject ist stets subjects[0]).
 */
function orderedSubjects(subjects, primarySubject) {
  const unique = [...new Set(subjects ?? [])];
  const ordered = primarySubject && unique.includes(primarySubject)
    ? [primarySubject, ...unique.filter((subject) => subject !== primarySubject)]
    : unique;
  return ordered.slice(0, 3);
}

const OGVBL_VOLKSBEFRAGUNG_SOURCE_REFERENCES = [
  {
    kind: 'structured-html-transcription',
    label: 'Vollständige strukturtragende HTML-Fassung der amtlichen Ausgabe',
    availability: 'versioned',
    localSource: 'Gesetze/OGVBl. 2026 Nr. 59.html',
    sha256: 'fe9661c8f84c05e00f1601db47ef390ada23c12e0ab7a2e8eb504f7179b97404',
    mediaType: 'text/html',
    pageRange: '2–7',
    verifiedAt: '2026-08-16',
    sourceRole: 'structure-bearing',
  },
  {
    kind: 'primary-pdf',
    label: 'Amtliche visuelle Veröffentlichungsfassung',
    availability: 'versioned',
    localSource: 'Gesetze/OGVBl. 2026 Nr. 59.pdf',
    sha256: 'd5ce883378a5b35c5641649e51bf0468632ed6c3e85dbebf4bf507adcfe423b1',
    mediaType: 'application/pdf',
    pageCount: 7,
    pageRange: '2–7',
    verifiedAt: '2026-08-09',
    sourceRole: 'visual-control',
    derivedSource: 'Gesetze/OGVBl. 2026 Nr. 59.html',
  },
  {
    kind: 'supplementary-markdown-transcription',
    label: 'Zusätzliche Markdown-Transkription der amtlichen Ausgabe',
    availability: 'versioned',
    localSource: 'Gesetze/OGVBl. 2026 Nr. 59.md',
    sha256: 'b104ff9399357b22509f17dcb45c479ada909c17562c9f73ed80985f6af15a30',
    mediaType: 'text/markdown',
    pageRange: '2–7',
    verifiedAt: '2026-08-09',
    sourceRole: 'supplementary-transcription',
    derivedSource: 'Gesetze/OGVBl. 2026 Nr. 59.html',
  },
];

const GMBL_AGREEMENT_SLUG = 'verwaltungsabkommen-kasernierte-grenzpolizei';
const GMBL_SOURCE_FILE = 'GMBl-14-2026.html';
const GMBL_SOURCE_REFERENCES = [
  {
    kind: 'structured-html-transcription',
    label: 'Vollständige strukturtragende HTML-Fassung der amtlichen Ausgabe',
    availability: 'versioned',
    localSource: 'Gesetze/GMBl-14-2026.html',
    sha256: '439fa5db34e577b60e93bb0beb46b745ae427cd1b124553415986b83537c562f',
    mediaType: 'text/html',
    pageRange: '2–6',
    verifiedAt: '2026-07-29',
    sourceRole: 'structure-bearing',
  },
  {
    kind: 'primary-pdf',
    label: 'Amtliche visuelle Veröffentlichungsfassung',
    availability: 'versioned',
    localSource: 'Gesetze/GMBl-14-2026.pdf',
    sha256: 'e361abb85f2bfdbd7828383b3a010de5335ff6a883d3f07dd744addccfbe69dc',
    mediaType: 'application/pdf',
    pageCount: 6,
    pageRange: '2–6',
    verifiedAt: '2026-07-29',
    sourceRole: 'visual-control',
    derivedSource: 'Gesetze/GMBl-14-2026.html',
  },
  {
    kind: 'supplementary-markdown-transcription',
    label: 'Zusätzliche Markdown-Transkription der amtlichen Ausgabe',
    availability: 'versioned',
    localSource: 'Gesetze/GMBl-14-2026.md',
    sha256: 'b38ce507aa9d8b3487569e718401c21142669b6aa5127ab79c1cfe16e8be452f',
    mediaType: 'text/markdown',
    pageRange: '2–6',
    verifiedAt: '2026-07-29',
    sourceRole: 'supplementary-transcription',
    derivedSource: 'Gesetze/GMBl-14-2026.html',
  },
];

const STANZO_HOUSING_GUIDELINE_SLUG = 'bekanntmachung-gemeingut-wohnen-mietpreisbildung';
const STANZO_HOUSING_SOURCE_REFERENCES = [
  {
    kind: 'structured-html-transcription',
    label: 'Vollständige strukturtragende HTML-Fassung der amtlichen Ausgabe',
    availability: 'versioned',
    localSource: 'Gesetze/StAnzO. 2026 Nr. 15.html',
    sha256: '5eff7d2526fd8b17e458bb8badcc1c9ee7c1ee712562b77e56ad1d8e86226fe7',
    mediaType: 'text/html',
    pageRange: '2–3',
    verifiedAt: '2026-08-08',
    sourceRole: 'structure-bearing',
  },
  {
    kind: 'primary-pdf',
    label: 'Amtliche visuelle Veröffentlichungsfassung',
    availability: 'versioned',
    localSource: 'Gesetze/StAnzO. 2026 Nr. 15.pdf',
    sha256: '13c5e0932e90647e64ff850b0f1c0f84521c77f4343e8bd7f099a0afdfa4ac5c',
    mediaType: 'application/pdf',
    pageCount: 3,
    pageRange: '2–3',
    verifiedAt: '2026-08-08',
    sourceRole: 'visual-control',
    derivedSource: 'Gesetze/StAnzO. 2026 Nr. 15.html',
  },
];

// Nur in Primärquellen belegte Kürzel dürfen als amtliche Suchbegriffe erscheinen; die Liste
// führt scripts/lib/norm-title-rules.mjs gemeinsam mit den übrigen Regeln des Titelmodells.
// Diese redaktionell gebildeten Werte werden beim Zusammenführen mit Bestandsdaten entfernt.

function formatGermanDate(isoDate) {
  return new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${isoDate}T00:00:00Z`));
}

function citationFor(parsed, startPage) {
  const label = /Berichtigung/iu.test(parsed.heading ?? '') || parsed.type === 'berichtigung'
    ? 'Berichtigung'
    : /Allgemeinverfügung/iu.test(parsed.heading ?? '') || parsed.type === 'allgemeinverfuegung'
    ? 'Allgemeinverfügung'
    : parsed.heading === 'Beschluss'
    ? 'Beschluss'
    : /Organisationserlass/iu.test(parsed.heading ?? '')
    ? 'Organisationserlass'
    : /Erlass/iu.test(parsed.heading ?? '')
    ? 'Erlass'
    : /Anordnung/iu.test(parsed.heading ?? '')
    ? 'Anordnung'
    : /Förderrichtlinie/iu.test(parsed.heading ?? '') || parsed.type === 'foerderrichtlinie'
    ? 'Förderrichtlinie'
    : /Richtlinie/iu.test(parsed.heading ?? '')
    ? 'Richtlinie'
    : /Verwaltungsvorschrift/iu.test(parsed.heading ?? '')
    ? 'Verwaltungsvorschrift'
    : /Bekanntmachung/iu.test(parsed.heading ?? '') || parsed.type === 'bekanntmachung'
      ? 'Bekanntmachung'
    : /Verordnung/iu.test(parsed.heading ?? '') || parsed.type === 'verordnung'
      ? 'Verordnung'
      : /Staatsvertrag/iu.test(parsed.heading ?? '') || parsed.type === 'staatsvertrag'
        ? 'Staatsvertrag'
      : /Geschäftsordnung/iu.test(parsed.heading ?? '')
        ? 'Geschäftsordnung'
      : /Weisung/iu.test(parsed.heading ?? '')
        ? 'Weisung'
      : /Anlageauftrag/iu.test(parsed.heading ?? '')
        ? 'Anlageauftrag'
      : 'Gesetz';
  return `${label} vom ${formatGermanDate(parsed.documentDate)} (${parsed.publication} ${parsed.year} Nr. ${parsed.issue}${startPage ? ` S. ${startPage}` : ''})`;
}

function deriveStatus(norm, index) {
  if (index === 0 && ['aenderungsvorschrift', 'berichtigung'].includes(norm.type)) return 'one-time-act';
  if (!norm.effectiveDate) return 'pending-effective';
  return norm.effectiveDate > asOf ? 'future-effective' : 'in-force';
}

function isHtmlSource(fileName) {
  return fileName.toLocaleLowerCase('de').endsWith('.html');
}

function normSourceReferences(fileName) {
  const html = isHtmlSource(fileName);
  return [{
    kind: html ? 'structured-html-transcription' : 'legacy-markdown-transcription',
    label: html ? 'Redaktionell geprüfte HTML-Fassung der Quelle' : 'Historische Markdown-Transkription (Altbestand)',
    availability: 'versioned',
    localSource: `Gesetze/${basename(fileName)}`,
  }];
}

function retainedOfficialSourceReferences(references) {
  return (references ?? []).filter((reference) =>
    reference.kind !== 'primary-pdf' &&
    !['transcription', 'structured-html-transcription', 'legacy-markdown-transcription'].includes(reference.kind) &&
    !(
      reference.kind === 'original' &&
      reference.availability === 'not-versioned' &&
      /(?:Original|PDF)/iu.test(reference.label ?? '')
    )
  );
}

function officialIssueSourceReferences(parsed, config, options = {}) {
  const existingReferences = options.existingReferences ?? [];
  const resolved = resolvePublicationPdf({
    publication: parsed.publication,
    year: parsed.year,
    issue: parsed.issue,
    htmlFileName: isHtmlSource(parsed.fileName) ? basename(parsed.fileName) : null,
    configuredPdfFileName: config.pdfFileName,
    pdfFileNames: availablePdfFileNames,
    sourceReferences: existingReferences,
  });
  if (resolved.strategy === 'ambiguous') {
    throw new Error(`${parsed.fileName}: mehrere PDF-Kandidaten für dieselbe Ausgabe: ${resolved.candidates.join(', ')}`);
  }
  const htmlFileName = isHtmlSource(parsed.fileName) ? basename(parsed.fileName) : null;
  const htmlBytes = htmlFileName ? readFileSync(resolve(sourceDir, htmlFileName)) : null;
  const pdfBytes = resolved.fileName ? readFileSync(resolve(sourceDir, resolved.fileName)) : null;
  const actualPageCount = pdfBytes ? pdfPageCount(pdfBytes) : null;
  if (config.pageCount && actualPageCount && config.pageCount !== actualPageCount) {
    throw new Error(`${parsed.fileName}: konfigurierte Seitenzahl ${config.pageCount} weicht vom PDF (${actualPageCount}) ab`);
  }
  const pageRange = options.pageRange ?? (actualPageCount
    ? `${parsed.startPage ?? 1}${Number(parsed.startPage ?? 1) === actualPageCount ? '' : `–${actualPageCount}`}`
    : undefined);
  const verifiedAt = config.verifiedAt ?? existingReferences.find((reference) =>
    ['structured-html-transcription', 'primary-pdf'].includes(reference.kind) && reference.verifiedAt
  )?.verifiedAt;
  const extras = parsed.publication === 'OGVBl.' && parsed.year === 2026 && parsed.issue === '59'
    ? OGVBL_VOLKSBEFRAGUNG_SOURCE_REFERENCES.filter((reference) => reference.kind === 'supplementary-markdown-transcription')
    : [];
  return [
    ...preserveVerifiedAt(buildPublicationSourceReferences({
      htmlFileName,
      htmlBytes,
      pdfFileName: resolved.fileName,
      pdfBytes,
      pageRange,
      ...(verifiedAt ? { verifiedAt } : {}),
    }), existingReferences),
    ...(!htmlFileName ? normSourceReferences(parsed.fileName) : []),
    ...retainedOfficialSourceReferences(existingReferences),
    ...extras,
  ].filter((reference, index, references) => references.findIndex((candidate) =>
    candidate.kind === reference.kind &&
    candidate.localSource === reference.localSource &&
    candidate.url === reference.url
  ) === index);
}

function publicationIdentityKey(publication, year, issue) {
  return `${publication}|${year}|${String(issue).replace(/^0+(?=\d)/u, '')}`;
}

function publicationIdentityFromLegacyFileName(fileName) {
  const match = fileName.match(/^(OABl|OGVBl|OVertrBl|StAnzO)\.?\s*(\d{4})\s*Nr\.?\s*(\d+)/iu);
  if (!match) return null;
  const publication = {
    oabl: 'OABl.', ogvbl: 'OGVBl.', overtrbl: 'OVertrBl.', stanzo: 'StAnzO.',
  }[match[1].toLocaleLowerCase('de')];
  return publicationIdentityKey(publication, Number(match[2]), match[3]);
}

function legacyTitleScore(left, right) {
  const normalizedLeft = normalizedAuditTitle(left);
  const normalizedRight = normalizedAuditTitle(right);
  if (!normalizedLeft || !normalizedRight) return 0;
  if (normalizedLeft === normalizedRight) return 100;
  if (normalizedLeft.includes(normalizedRight) || normalizedRight.includes(normalizedLeft)) return 80;
  const leftTokens = new Set(normalizedLeft.split(' '));
  const rightTokens = new Set(normalizedRight.split(' '));
  const intersection = [...leftTokens].filter((token) => rightTokens.has(token)).length;
  const union = new Set([...leftTokens, ...rightTokens]).size;
  return union > 0 ? Math.round((intersection / union) * 60) : 0;
}

function relatedNormSlugs(meta) {
  return [meta?.enactedNorm, ...(meta?.enactedNorms ?? [])].filter(Boolean);
}

/**
 * Befristete Verkündungen: Das Außerkrafttreten steht im Titel und im Text der amtlichen
 * Quelle („bis zum 1. Januar 2026, 06:00 Uhr“). Der Import modelliert es deterministisch
 * als expiryDate, validTo der letzten Fassung, Status und Historieneintrag – wie die
 * Befristungsentscheidungen des übernommenen Bestands. Die Angabe steht hier und nicht in
 * NEW_PUBLICATION_CONFIG, weil die Norm ihre übrigen redaktionellen Metadaten
 * (Kurzbezeichnung, Abkürzung, Kurzfassung, Sachgebiete) aus dem Bestand behält.
 * Außerkrafttretensregel (resolveSunsetDates): „tritt am <Datum> außer Kraft“ steht als
 * ceasesOn = Datum mit expiryDate = Vortag, „mit Ablauf des <Datum>“ als expiryDate = Datum; der
 * Historieneintrag steht am ersten Tag ohne Geltung (expiryDate + 1 Tag), basis wird gegen die
 * Regel geprüft.
 */
const PUBLICATION_EXPIRY_CONFIG = {
  'volksbefragungsverordnung-2026': {
    expiryDate: '2026-12-31',
    basis: 'nach § 11 mit Ablauf des 31. Dezember 2026',
    dateNote: 'Die Verordnung trat am Tag der Verkündung, dem 9. August 2026, in Kraft und mit Ablauf des 31. Dezember 2026 außer Kraft (§ 11).',
  },
  'anordnung-sonderbeflaggung-kuba': {
    expiryDate: '2027-01-29',
    basis: 'nach Nummer 3 mit Bekanntgabe bis zum Ablauf des 29. Januar 2027',
    dateNote: 'Nach Nummer 3 ist die Anordnung mit der Bekanntgabe am 28. Dezember 2026 wirksam und tritt mit Ablauf des 29. Januar 2027 außer Kraft. Nummer 1 bestimmt den 29. Dezember 2026 als Beginn der zusätzlichen Beflaggung. Zum Jahreswechsel löst die Ostdeutsche Hoheitszeichenverordnung die bisherige Verordnung ab. Die gesonderte Anordnung bleibt befristet bestehen.',
  },
  'haushaltsdurchfuehrungsgesetz-2027-2028': {
    expiryDate: '2028-12-31',
    basis: 'nach § 6 mit Ablauf des 31. Dezember 2028',
    dateNote: 'Das Gesetz tritt nach § 6 mit Ablauf des 31. Dezember 2028 außer Kraft.',
  },
  'erlass-sammelgnadenerweis-weihnachten-2026': {
    expiryDate: '2027-02-05',
    basis: 'nach Nummer 6 Absatz 2 bis zum Ablauf des 5. Februar 2027',
    dateNote: 'Der Erlass wurde am 21. Dezember 2026 nach dem Beschluss in Nr. 90 bekannt gemacht und damit am selben Tag wirksam. Er beruht auf Nummer 1 Absatz 2 des Beschlusses und tritt mit Ablauf des 5. Februar 2027 außer Kraft. Die Entscheidungsbefugnis endet bereits mit Ablauf des 31. Januar 2027.',
  },
  'wahlerlass-2027': {
    expiryDate: '2027-12-31',
    basis: 'nach Abschnitt V bis zum Ablauf des 31. Dezember 2027',
    dateNote: 'Nach Abschnitt V gilt der Erlass vom Tag seiner Veröffentlichung am 17. Dezember 2026 bis einschließlich 31. Dezember 2027. Die Veröffentlichung ersetzt die örtlichen Wahlbekanntmachungen nicht.',
  },
  'sicherheitserlass-kritis-09-2026': {
    expiryDate: '2026-12-08',
    basis: 'nach Nummer 10 bis zum Ablauf des 8. Dezember 2026, soweit keine frühere Ablösung oder Verlängerung erfolgt',
    dateNote: 'Der Erlass trat am 8. September 2026 in Kraft und mit Ablauf des 8. Dezember 2026 außer Kraft (Nummer 10).',
  },
  'hoheitszeichenverordnung': {
    expiryDate: '2026-12-31',
    basis: 'nach Artikel 2 Absatz 2 des Besonderen Gesetzes zur Neuregelung des Hoheitszeichenrechts vom 2. September 2026 (OGVBl. 2026 Nr. 70) längstens bis zum Ablauf des 31. Dezember 2026; eine neue Durchführungsverordnung kann sie zuvor ablösen',
    citation: 'Besonderes Gesetz vom 2. September 2026 (OGVBl. 2026 Nr. 70), Artikel 2 Absatz 2',
    dateNote: 'Vom 2. September bis 31. Dezember 2026 galt diese Verordnung nur nach den Maßgaben des Artikels 2 Absatz 2 des Besonderen Gesetzes zur Neuregelung des Hoheitszeichenrechts: Verweise auf das kleine Staatswappen bezeichnen das Staatswappen nach § 3 OHzG; Vorschriften über das große Staatswappen finden keine Anwendung mehr. Verweise auf das bisherige Gesetz und bisherige Behördenbezeichnungen richten sich nach den entsprechenden neuen Vorschriften und Zuständigkeiten. Die Verordnung trat mit Ablauf des 31. Dezember 2026 außer Kraft. Seit dem 1. Januar 2027 gilt die Ostdeutsche Hoheitszeichenverordnung (OGVBl. 2026 Nr. 114). Der gespeicherte Wortlaut ist die ursprüngliche Fassung; eine vollständig konsolidierte Fassung liegt nicht vor. Die Verweisung auf § 19 OHzG ist durch OGVBl. 2026 Nr. 120 Ziffer 3 berichtigt. Die Zuordnung der übrigen Verweise ist nicht abschließend geklärt.',
  },
  'allgemeinverfugung-zur-beschrankung-des-gemeingebrauchs-von-hp0whs': {
    expiryDate: '2026-01-01',
    basis: 'vom 31. Dezember 2025, 18:00 Uhr, bis zum 1. Januar 2026, 06:00 Uhr',
    dateNote: 'Die Allgemeinverfügung galt vom 31. Dezember 2025, 18:00 Uhr, bis zum 1. Januar 2026, 06:00 Uhr.',
  },
  'richtlinie-des-staatsministeriums-fur-kapitalakkumulation-des-fiskus-im-einvernehmen-mit-dem-staatsministerium': {
    expiryDate: '2026-03-31',
    basis: 'nach Abschnitt IX vom 10. Januar 2026 bis zum Ablauf des 31. März 2026',
    dateNote: 'Am 9. Januar 2026 bekannt gemacht; nach Abschnitt IX am Tag nach der Bekanntmachung, also am 10. Januar 2026, in Kraft getreten und mit Ablauf des 31. März 2026 außer Kraft getreten. Abrechnungs- und Prüfregelungen bleiben unberührt.',
  },
  'forderrichtlinie-des-staatsministeriums-fur-umwelt-energie-u-mlo1f1': {
    ceasesOn: '2031-01-01',
    expiryDate: '2030-12-31',
    basis: 'nach Abschnitt VIII bis zum Außerkrafttreten am 1. Januar 2031',
    dateNote: 'Am 5. März 2026 veröffentlicht; nach Abschnitt VIII am Tag nach der Veröffentlichung, also am 6. März 2026, in Kraft getreten. Die Förderrichtlinie tritt am 1. Januar 2031 außer Kraft.',
  },
  'forderrichtlinie-des-staatsministeriums-fur-soziale-und-gesu-17lqyb5': {
    ceasesOn: '2031-12-31',
    expiryDate: '2031-12-30',
    basis: 'nach Abschnitt VII bis zum Außerkrafttreten am 31. Dezember 2031',
    dateNote: 'Am 6. März 2026 veröffentlicht; nach Abschnitt VII am Tag nach der Veröffentlichung, also am 7. März 2026, in Kraft getreten. Die Förderrichtlinie tritt am 31. Dezember 2031 außer Kraft.',
  },
  'forderrichtlinie-des-staatsministeriums-des-innern-bau-und-f-1honi23': {
    ceasesOn: '2031-01-01',
    expiryDate: '2030-12-31',
    basis: 'nach Abschnitt VII bis zum Außerkrafttreten am 1. Januar 2031',
    dateNote: 'Am 6. März 2026 veröffentlicht; nach Abschnitt VII am Tag nach der Veröffentlichung, also am 7. März 2026, in Kraft getreten. Die Förderrichtlinie tritt am 1. Januar 2031 außer Kraft.',
  },
  'anordnung-eines-abschiebungsstopp-gem-60a-abs-1-aufenthg-in-den-iran': {
    expiryDate: '2026-06-02',
    basis: 'nach Nummer 1 bis einschließlich 2. Juni 2026',
    dateNote: 'Am 3. März 2026 veröffentlicht und nach Nummer 4 mit der Veröffentlichung in Kraft getreten. Nach Nummer 1 waren Abschiebungen in die Islamische Republik Iran bis einschließlich 2. Juni 2026 auszusetzen.',
  },
  'gemeingut-wohnen-ubergangsverordnung': {
    ceasesOn: '2026-09-01',
    expiryDate: '2026-08-31',
    basis: 'nach § 6 Absatz 2, soweit sie nicht verlängert wird, bis zum Außerkrafttreten am ersten Tag des sechsten Monats nach Inkrafttreten (Inkrafttreten nach § 6 Absatz 1 am 25. März 2026, Außerkrafttreten am 1. September 2026); eine Verlängerung ist nicht verkündet',
    dateNote: 'Am 24. März 2026 verkündet; nach § 6 Absatz 1 am Tag nach der Verkündung, also am 25. März 2026, in Kraft getreten. Nach § 6 Absatz 2 tritt die Verordnung, soweit sie nicht verlängert wird, am ersten Tag des sechsten Monats nach Inkrafttreten außer Kraft, also am 1. September 2026. Eine Verlängerung ist nicht verkündet.',
  },
  'ostdeutsche-kappungsgrenzen-verordnung': {
    expiryDate: '2030-12-31',
    basis: 'nach § 2 bis zum Ablauf des 31. Dezember 2030',
    dateNote: 'Am 30. Dezember 2025 verkündet; nach § 2 am Tag nach der Verkündung, frühestens jedoch am 1. Januar 2026, also am 1. Januar 2026, in Kraft getreten. Die Verordnung tritt mit Ablauf des 31. Dezember 2030 außer Kraft.',
  },
};

function applyPublicationExpiry(record, source) {
  if (record.meta.slug === 'gesetz-zur-einfuhrung-eines-hoheitszeichengesetzes') {
    // Einführungsgesetz mit erledigten Änderungsbefehlen; das durch Artikel 4 eingeführte
    // Hoheitszeichengesetz ist seit 2. September 2026 aufgehoben. Der Mantel bleibt ein
    // einmaliger Rechtsakt und wird nicht als geltend ausgewiesen.
    record = { ...record, meta: { ...record.meta,
      status: 'one-time-act',
      dateNote: 'Das durch Artikel 4 eingeführte Gesetz über die Hoheitszeichen wurde mit Wirkung vom 2. September 2026 durch Artikel 2 Absatz 1 des Besonderen Gesetzes zur Neuregelung des Hoheitszeichenrechts (OGVBl. 2026 Nr. 70) aufgehoben. Die übrigen Bestandteile dieses Einführungsgesetzes werden dadurch nicht insgesamt aufgehoben. Der gespeicherte Text dokumentiert den ursprünglichen Verkündungsakt.',
    } };
  }
  const config = source?.expiryBasis
    ? { expiryDate: source.expiryDate, basis: source.expiryBasis, dateNote: source.dateNote }
    : PUBLICATION_EXPIRY_CONFIG[record.meta.slug];
  if (!config) return record;
  const { expiryDate, historyDate } = resolveSunsetDates(config, `${record.meta.slug}: befristete Verkündung`);
  // Aufgehoben erst, wenn der Stichtag nach dem letzten Geltungstag liegt.
  const repealed = sunsetStatusAt(expiryDate, asOf) === 'repealed';
  const version = record.versions.at(-1);
  const citation = config.citation ?? version?.citation ?? record.meta.initialCitation;
  // Der Befristungseintrag wird bei jedem Lauf neu gebildet. Ein Eintrag am letzten Geltungstag
  // stammt aus der früheren Regel (Historie am genannten Datum) und wird ebenfalls ersetzt.
  const entries = (record.history?.entries ?? []).filter((entry) =>
    !(entry.type === 'repeal' && entry.affectingVersionId === null && [expiryDate, historyDate].includes(entry.date)));
  return {
    ...record,
    meta: {
      ...record.meta,
      status: repealed ? 'repealed' : record.meta.status,
      expiryDate,
      dateNote: config.dateNote,
    },
    history: {
      ...record.history,
      entries: [...entries, {
        date: historyDate,
        type: 'repeal',
        title: repealed ? 'Außer Kraft getreten durch Befristung im Text.' : 'Tritt durch Befristung im Text außer Kraft.',
        citation,
        affectingVersionId: null,
        note: `Befristung nach dem Wortlaut der Verkündung: gilt ${config.basis}.`,
      }],
    },
    versions: [...record.versions.slice(0, -1), { ...version, validTo: expiryDate, isCurrent: !repealed }],
  };
}

function resolveLegacySourceRecords(parsed, existingPublication, existingRecords) {
  if (!existingPublication) {
    return { records: [], publication: null, issues: ['kein vorhandener Verkündungsdatensatz mit identischer interner Publikation, Jahr und Ausgabe'] };
  }
  if (existingPublication.date !== parsed.publicationDate) {
    return {
      records: [],
      publication: null,
      issues: [`internes Ausgabedatum ${parsed.publicationDate} widerspricht dem Verkündungsdatensatz ${existingPublication.date}`],
    };
  }

  const parsedNorms = [parsed, ...parsed.introducedNorms];
  const directSlugs = (existingPublication.entries ?? []).map((entry) => entry.normSlug).filter(Boolean);
  const candidateSlugs = [];
  const queue = [...directSlugs];
  while (queue.length > 0) {
    const slug = queue.shift();
    if (!slug || candidateSlugs.includes(slug)) continue;
    candidateSlugs.push(slug);
    const existing = existingRecords.get(slug);
    if (existing) queue.push(...relatedNormSlugs(existing.meta));
  }
  const candidates = candidateSlugs.flatMap((slug) => {
    const existing = existingRecords.get(slug);
    return existing ? [{ slug, existing }] : [];
  });
  const relationOuter = candidates.filter(({ slug, existing }) => directSlugs.includes(slug) && relatedNormSlugs(existing.meta).length > 0);
  const used = new Set();
  const mappings = [];
  const issues = [];

  for (let index = 0; index < parsedNorms.length; index += 1) {
    const norm = parsedNorms[index];
    let available = candidates.filter(({ slug }) => !used.has(slug));
    if (index === 0 && relationOuter.length === 1) available = [relationOuter[0], ...available.filter(({ slug }) => slug !== relationOuter[0].slug)];
    const ranked = available.map((candidate) => ({
      ...candidate,
      score: legacyTitleScore(norm.title, candidate.existing.meta.title) +
        (index === 0 && relationOuter.some(({ slug }) => slug === candidate.slug) ? 15 : 0),
    })).sort((left, right) => right.score - left.score || candidateSlugs.indexOf(left.slug) - candidateSlugs.indexOf(right.slug));
    const best = ranked[0];
    if (!best || best.score < 35 || (ranked[1] && ranked[1].score === best.score)) {
      issues.push(`${norm.title}: keine eindeutige stabile Slug-Zuordnung (${ranked.slice(0, 3).map((entry) => `${entry.slug}: ${entry.score}`).join(', ') || 'keine Kandidaten'})`);
      continue;
    }
    used.add(best.slug);
    mappings.push({ norm, slug: best.slug, existing: best.existing });
  }
  if (mappings.length !== parsedNorms.length) return { records: [], publication: null, issues };

  const records = mappings.map(({ norm, slug, existing }) => {
    const publicationEntry = (existingPublication.entries ?? []).find((entry) => entry.normSlug === slug);
    const currentVersion = existing.versions.find((entry) => entry.versionId === publicationEntry?.versionId) ??
      existing.versions.find((entry) => entry.isCurrent) ?? existing.versions.at(-1);
    if (!currentVersion) throw new Error(`${parsed.fileName}: ${slug} besitzt keine aktualisierbare Fassung`);
    const sourceNotes = withSourceNotes(currentVersion.sourceNotes, acceptedFindingSourceNotesFor(parsed.fileName, slug));
    return applyPublicationExpiry({
      source: parsed.fileName,
      startPage: publicationEntry?.startPage,
      meta: {
        ...existing.meta,
        sourceReferences: officialIssueSourceReferences(parsed, {}, {
          existingReferences: existing.meta.sourceReferences,
          pageRange: publicationEntry?.pages ?? publicationEntry?.startPage,
        }),
      },
      history: existing.history,
      versions: [{ ...currentVersion, ...(sourceNotes?.length ? { sourceNotes } : {}), body: norm.body }],
    });
  });
  const mappedEntries = mappings.map(({ norm, slug, existing }, index) => {
    const previous = (existingPublication.entries ?? []).find((entry) => entry.normSlug === slug);
    const version = records[index].versions[0];
    const documentDate = legacyEntryDocumentDate(previous, existing.meta.documentDate, norm.documentDate, parsed.documentDate);
    return {
      ...(previous ?? {}),
      id: previous?.id ?? slug,
      title: publicationEntryTitle(version, existing.meta),
      type: publicationEntryTypeForNormType(existing.meta.type, {
        publication: existingPublication.publication,
        initialCitation: existing.meta.initialCitation,
      }),
      citation: legacyEntryCitation(previous, existing.meta, existingPublication, documentDate),
      documentDate,
      normSlug: slug,
      versionId: version.versionId,
    };
  });
  const mappedSlugs = new Set(mappedEntries.map((entry) => entry.normSlug));
  const resolvedPdf = resolvePublicationPdf({
    publication: parsed.publication,
    year: parsed.year,
    issue: parsed.issue,
    htmlFileName: isHtmlSource(parsed.fileName) ? basename(parsed.fileName) : null,
    pdfFileNames: availablePdfFileNames,
    sourceReferences: existingPublication.sourceReferences,
  });
  if (resolvedPdf.strategy === 'ambiguous') {
    throw new Error(`${parsed.fileName}: mehrere PDF-Kandidaten für dieselbe Ausgabe: ${resolvedPdf.candidates.join(', ')}`);
  }
  const publicationEntries = [
    ...mappedEntries,
    ...(existingPublication.entries ?? []).filter((entry) => entry.normSlug && !mappedSlugs.has(entry.normSlug)),
  ];
  const publicationPageRange = resolvedPdf.fileName
    ? pageRangeForPublication(
        { entries: publicationEntries },
        pdfPageCount(readFileSync(resolve(sourceDir, resolvedPdf.fileName))),
      )
    : undefined;
  const publication = {
    ...existingPublication,
    ...(existingPublication.sourceFiles ? { sourceFiles: [`Gesetze/${basename(parsed.fileName)}`] } : {}),
    ...(resolvedPdf.fileName ? { pdf: publicationPdfPublicPath(existingPublication.slug) } : { pdf: undefined }),
    sourceReferences: officialIssueSourceReferences(parsed, {}, {
      existingReferences: existingPublication.sourceReferences,
      ...(publicationPageRange ? { pageRange: publicationPageRange } : {}),
    }),
    entries: publicationEntries,
  };
  return { records, publication, issues };
}

function resolveLegacyConsolidatedRecord(parsed, existingRecords) {
  const ranked = [...existingRecords.entries()].map(([slug, existing]) => ({
    slug,
    existing,
    score: legacyTitleScore(parsed.title, existing.meta.title),
  })).filter((entry) => entry.score >= 35)
    .sort((left, right) => right.score - left.score || left.slug.localeCompare(right.slug));
  const best = ranked[0];
  if (!best || (ranked[1] && ranked[1].score === best.score)) {
    return { record: null, issues: [`keine eindeutige stabile Slug-Zuordnung (${ranked.slice(0, 3).map((entry) => `${entry.slug}: ${entry.score}`).join(', ') || 'keine Kandidaten'})`] };
  }
  const currentVersion = best.existing.versions.find((entry) => entry.isCurrent) ?? best.existing.versions.at(-1);
  if (!currentVersion) return { record: null, issues: [`${best.slug} besitzt keine aktualisierbare Fassung`] };
  return {
    record: {
      source: parsed.fileName,
      meta: {
        ...best.existing.meta,
        sourceReferences: [
          ...(best.existing.meta.sourceReferences ?? []).filter((reference) => !/\.(?:md|html)$/iu.test(String(reference.localSource ?? ''))),
          ...normSourceReferences(parsed.fileName),
        ],
      },
      history: best.existing.history,
      versions: [{ ...currentVersion, body: parsed.body }],
    },
    issues: [],
  };
}

async function buildPublicationRecords(parsed) {
  const records = buildRecords(parsed);
  for (const record of records) {
    const { slug } = record.meta;
    if (!consolidationSources.targets[slug]?.existingVersionSeed?.publicationFile) continue;
    // Dieselbe Berechnung für Quellenvergleich und Reimport. Die HTML-Erstfassung darf
    // eine zum ersten Anwendungstag geänderte Lesefassung nicht wieder überschreiben.
    const { transitioned } = await buildConsolidation(slug, consolidationSources, {}, record.versions[0]);
    record.versions[0] = transitioned.versions[0];
  }
  return records;
}

function buildRecords(parsed) {
  const configs = configuredNormsFor(parsed);
  const parsedNorms = [parsed, ...parsed.introducedNorms];
  if (!configs) throw new Error(`${parsed.fileName}: Für ${parsed.publication} ${parsed.year} Nr. ${parsed.issue} fehlt eine stabile Importkonfiguration.`);
  if (configs.length !== parsedNorms.length) {
    throw new Error(`${parsed.fileName}: ${parsedNorms.length} Normen erkannt, aber ${configs.length} stabile Slug-Zuordnungen hinterlegt.`);
  }
  if ((configs[0].reasonBlocks ?? 0) !== (parsed.reasons?.length ?? 0)
    || (parsed.reasons && parsed.reasons.at(-1).page !== configs[0].pageCount)) {
    throw new Error(parsed.fileName + ': Umfang der amtlichen Begründung stimmt nicht mit der Quelle überein.');
  }
  const outerSlug = configs[0].slug;
  const enactedNorms = configs
    .slice(1)
    .filter((config) => !config.replacesExistingStem)
    .map((config) => config.slug);
  return parsedNorms.map((norm, index) => {
    const config = configs[index];
    const { slug, shortTitle, responsibleMinistry, summary } = config;
    const effectiveDate = config.effectiveOverride ?? norm.effectiveDate;
    const recordType = config.type ?? norm.type;
    const recordNorm = { ...norm, type: recordType, effectiveDate };
    const startPage = index === 0 ? parsed.startPage : config.startPage;
    const citation = citationFor({ ...parsed, type: recordType }, startPage);
    const status = config.statusOverride ?? deriveStatus(recordNorm, index);
    const versionId = config.versionId ?? effectiveDate ?? parsed.publicationDate;
    const validFrom = config.validFrom ?? effectiveDate ?? versionId;
    const enactingBody = Object.hasOwn(config, 'enactingBody')
      ? config.enactingBody
      : (NEW_PUBLICATION_CONFIG[publicationConfigKey(parsed)] || ['58', '59'].includes(parsed.issue)
        ? 'Staatsrat des Freistaates Ostdeutschland'
        : 'Landtag des Freistaates Ostdeutschland');
    const abbr = config.abbr ?? norm.abbr;
    const officialTitleSuffix = abbr ? ` (${abbr})`
      : config.separateShortTitle && shortTitle ? ` (${shortTitle})` : '';
    const officialTitle = NEW_PUBLICATION_CONFIG[publicationConfigKey(parsed)] && officialTitleSuffix && norm.title.endsWith(officialTitleSuffix)
      ? norm.title.slice(0, -officialTitleSuffix.length).trim()
      : norm.title;
    // Ist für eine eingeführte Stammnorm ein Artikelbereich belegt (config.pages), trägt ihre
    // Normquelle diesen Bereich als pageRange; ohne belegtes pages bleibt der Quellbereich der
    // ganzen Ausgabe (officialIssueSourceReferences). Der Verkündungseintrag erhält pages nur aus
    // einem belegten Feld (scripts/lib/publication-entry-fields.mjs).
    const sourceReferences = officialIssueSourceReferences(
      parsed,
      config,
      index > 0 && config.pages ? { pageRange: config.pages } : {},
    );
    // Titelmodell (scripts/lib/norm-title-rules.mjs): Kurzbezeichnung nur, wenn sie sich vom
    // Langtitel unterscheidet; Abkürzung nur, wenn sie die gemeinsame Regel besteht.
    const resultShortTitle = shortTitle && shortTitle !== officialTitle ? shortTitle : undefined;
    const resultAbbr = abbreviationProblem(abbr, { title: officialTitle, shortTitle: resultShortTitle }) === null
      ? abbr
      : undefined;
    const meta = {
      id: slug,
      slug,
      title: officialTitle,
      ...(resultShortTitle ? { shortTitle: resultShortTitle } : {}),
      ...(resultShortTitle
        // Eine ohne Abkürzung im Klammerzusatz des amtlichen Titels vergebene Kurzbezeichnung
        // erkennt der Parser nicht; die Konfiguration weist sie dann ausdrücklich als amtlich aus.
        ? { shortTitleSource: config.shortTitleSource ?? (config.abbr || norm.shortTitle === shortTitle ? 'official' : 'editorial') }
        : {}),
      ...(resultAbbr ? { abbr: resultAbbr } : {}),
      type: recordType,
      ...(enactingBody ? { enactingBody } : {}),
      responsibleMinistry,
      subjects: orderedSubjects(config.subjects ?? configuredSubjectsFor(parsed), config.primarySubject),
      primarySubject: orderedSubjects(config.subjects ?? configuredSubjectsFor(parsed), config.primarySubject)[0],
      // Förderbereich der amtlichen Systematik (nur Förderrichtlinien).
      ...(config.fundingArea ? { fundingArea: config.fundingArea } : {}),
      // Schlagwörter sind Zweitbezeichnungen und redaktionelle Nutzerbegriffe. Titel,
      // Kurzbezeichnung und Abkürzung stehen im Suchindex als eigene Spalten und gehören deshalb
      // nicht zusätzlich hierher; eine vom Titelmodell *nicht* übernommene Abkürzung oder
      // Kurzbezeichnung bleibt hier auffindbar.
      // Aus der Kurzbezeichnung werden keine Titelbestandteile mehr gebildet: „Erstes“, „Grossen“
      // oder „Staatsreform“ ist kein Begriff, unter dem jemand sucht, und der Zugang über diese
      // Wörter besteht ohnehin, weil Titel und Kurzbezeichnung eigene Spalten des Volltextindex
      // sind. Dieselbe Regel steht als `titleWords` in scripts/lib/norm-title-rules.mjs; sie hat
      // den übernommenen Bestand bereinigt (scripts/refine-revosax-derived-metadata.mjs) und den
      // eigenen (scripts/migrate-own-norm-keywords.mjs), und scripts/check-content.mjs weist einen
      // Titelbestandteil ab fünf Zeichen als Schlagwort zurück.
      keywords: [...new Set([abbr, shortTitle, ...(config.keywords ?? [])]
        .filter(Boolean)
        .filter((keyword) => keyword !== officialTitle && keyword !== resultShortTitle && keyword !== resultAbbr))]
        .slice(0, 16),
      initialCitation: citation,
      predecessor: config.predecessor ?? null,
      successor: config.successor ?? null,
      ...(config.affectedNorms ? { affectedNorms: config.affectedNorms } : {}),
      ...(config.relatedNorms ? { relatedNorms: config.relatedNorms } : {}),
      summary,
      status,
      documentDate: parsed.documentDate,
      publicationDate: parsed.publicationDate,
      sourceReferences,
      ...(effectiveDate ? { effectiveDate } : {}),
      ...(config.expiryDate ? { expiryDate: config.expiryDate } : {}),
      ...(config.dateNote ? { dateNote: config.dateNote } : {}),
      ...(config.editorialResolutions ? { editorialResolutions: config.editorialResolutions } : {}),
      ...(isOgvbl2026Issue(parsed, '59') ? {
        primarySubject: 'Verfassungsrecht',
        relatedNorms: [
          'staatsverfassung-des-freistaates-ostdeutschland',
          'erstes-gesetz-zur-grossen-staatsreform',
        ],
        keywords: [
          'VBefrVO 2026',
          '5. September 2026',
          '6. September 2026',
          'Bundeswahlleiter',
          'politische Willensbildung',
          'freiwillig',
          'nicht bindend',
          'Olympische und Paralympische Spiele',
        ],
      } : {}),
      ...(index === 0 && enactedNorms.length === 1 ? { enactedNorm: enactedNorms[0] } : {}),
      ...(index === 0 && enactedNorms.length > 1 ? { enactedNorms } : {}),
      ...(index > 0 ? { enactingNorm: outerSlug } : {}),
      ...(isOgvbl2026Issue(parsed, '46') && index === 1
        ? { dateNote: 'Das Gesetz gilt seit 21. Juli 2026; die wesentlichen Gebietsänderungen sind seit 1. August 2026 wirksam.' }
        : {}),
    };
    const configuredSourceNotes = withSourceNotes(config.sourceNotes, acceptedFindingSourceNotesFor(parsed.fileName, slug));
    const version = {
      versionId,
      validFrom,
      validTo: config.expiryDate ?? null,
      isCurrent: true,
      citation,
      changeNote: index === 0 ? 'Verkündete Fassung.' : 'Eingeführte Stammfassung.',
      ...(configuredSourceNotes?.length ? { sourceNotes: configuredSourceNotes } : {}),
      body: norm.body,
    };
    const history = {
      initialVersionId: versionId,
      entries: [{
        date: config.historyDate ?? parsed.publicationDate,
        type: 'initial',
        title: config.historyTitle ?? (index === 0 ? 'Verkündung.' : 'Stammfassung verkündet.'),
        citation,
        affectingVersionId: versionId,
        ...(index > 0 ? { relatedNorm: outerSlug } : {}),
      }],
    };
    const versions = [version];
    if (config.initialProvisionLabels || config.fullEffectiveDate) {
      if (!Array.isArray(config.initialProvisionLabels) || !config.initialProvisionLabels.length ||
          !config.fullEffectiveDate || config.fullEffectiveDate <= validFrom) {
        throw new Error(`${slug}: unvollständige Konfiguration des gestaffelten Inkrafttretens`);
      }
      const labels = new Set(config.initialProvisionLabels);
      const found = new Set();
      const select = (blocks) => blocks.flatMap((block) => {
        if (block.type === 'paragraph') {
          if (!labels.has(block.label)) return [];
          found.add(block.label);
          const sublabels = config.initialSubparagraphLabels?.[block.label];
          if (sublabels) {
            const children = block.children.filter((child) => sublabels.includes(child.label));
            if (children.length !== sublabels.length) throw new Error(`${slug}: unbekannter früher Absatz`);
            return [{ ...block, children }];
          }
          return [block];
        }
        const children = select(block.children ?? []);
        return children.length ? [{ ...block, children }] : [];
      });
      const initialBody = select(version.body);
      if (found.size !== labels.size) throw new Error(`${slug}: frühe Inkrafttretensregelung nennt unbekannte Paragraphen`);
      const end = new Date(`${config.fullEffectiveDate}T00:00:00Z`);
      end.setUTCDate(end.getUTCDate() - 1);
      versions[0] = { ...version, body: initialBody, validTo: end.toISOString().slice(0, 10), isCurrent: false,
        changeNote: 'Erste Teilfassung nach der Inkrafttretensregelung des Einführungsgesetzes.' };
      versions.push({ ...version, versionId: config.fullEffectiveDate, validFrom: config.fullEffectiveDate,
        changeNote: 'Vollständiges Inkrafttreten nach der Inkrafttretensregelung des Einführungsgesetzes.' });
      history.entries.push({ date: config.fullEffectiveDate, type: 'commencement', title: 'Die übrigen Vorschriften treten in Kraft.',
        citation, affectingVersionId: config.fullEffectiveDate, relatedNorm: outerSlug });
    }
    return applyPublicationExpiry({ meta, history, versions, source: parsed.fileName, issue: parsed.issue, startPage }, config);
  });
}

function buildGmblAgreementRecord(parsed) {
  const citation = 'Verwaltungsabkommen vom 28. Juli 2026 (GMBl. 2026 Nr. 14 S. 2)';
  const versionId = '2026-07-29';
  const meta = {
    id: GMBL_AGREEMENT_SLUG,
    slug: GMBL_AGREEMENT_SLUG,
    title: parsed.title,
    shortTitle: 'Verwaltungsabkommen zur Kasernierten Grenzpolizei',
    shortTitleSource: 'editorial',
    type: 'verwaltungsabkommen',
    enactingBody: 'Bundesministerium des Innern und für Heimat und Ostdeutscher Staatsrat',
    responsibleMinistry: 'Staatssekretariat für Staats- und Grenzsicherheit',
    subjects: [
      'Sicherheitsrecht und Polizeirecht',
      'Staatsverträge, Abkommen, Durchführung völkerrechtlicher und zwischenstaatlicher Vereinbarungen, Auslandsbeziehungen',
    ],
    keywords: [
      'GMBl. 2026 Nr. 14',
      'Bundespolizei',
      'grenzpolizeilicher Einzeldienst',
      'Zollverwaltung',
      'Grenzübergangsstellen',
      'Luft- und Wasserdienst',
    ],
    initialCitation: citation,
    predecessor: null,
    successor: null,
    relatedNorms: [
      'kasernierte-grenzpolizei-errichtungsgesetz',
      'kasernierte-grenzpolizei-gesetz',
    ],
    summary: 'Regelt die Wahrnehmung grenzpolizeilicher Aufgaben durch die Kasernierte Grenzpolizei, die fachliche Steuerung durch den Bund und die Zusammenarbeit mit Bundespolizei und Zoll.',
    status: 'in-force',
    documentDate: '2026-07-28',
    publicationDate: '2026-07-29',
    effectiveDate: '2026-07-29',
    dateNote: 'Am 28. Juli 2026 in Leipzig geschlossen und am 29. Juli 2026 amtlich veröffentlicht. Das Abkommen enthält keinen ausdrücklichen Inkrafttretenssatz; § 7 ist mit „Inkrafttreten“ überschrieben, regelt aber nur die Kündigung. Es wird seit dem Tag der amtlichen Veröffentlichung, dem 29. Juli 2026, als wirksam geführt.',
    agreementDetails: {
      signedOn: '2026-07-28',
      signedAt: 'Leipzig',
      publishedOn: '2026-07-29',
      effectiveOn: '2026-07-29',
      effectivenessNote: 'Kein ausdrücklicher Inkrafttretenssatz in der Quelle; als wirksam geführt seit der amtlichen Veröffentlichung am 29. Juli 2026.',
      parties: [
        {
          name: 'Bundesministerium des Innern und für Heimat',
          institutionId: 'inst-bundesministerium-innern-heimat',
        },
        {
          name: 'Ostdeutscher Staatsrat',
          institutionId: 'inst-staatsrat',
        },
      ],
      signatories: [
        {
          name: 'David König',
          office: 'Bundesminister des Innern und für Heimat',
          representingParty: 'Bundesministerium des Innern und für Heimat',
        },
        {
          name: 'Yannik Schmäle',
          personId: 'person-yannik-schmaele',
          office: 'Staatsrat für Staats- und Grenzsicherheit',
          representingParty: 'Ostdeutscher Staatsrat',
        },
      ],
      legalBases: [
        {
          label: '§§ 2 und 61 BPolG',
          title: 'Bundespolizeigesetz',
          url: 'https://www.gesetze-im-internet.de/bgsg_1994/',
        },
      ],
      responsibleInstitutionId: 'inst-sek-staats-grenzsicherheit',
      projectIds: ['project-grenzpolizei'],
      sourceDiscrepancies: [
        {
          location: 'Präambel',
          originalText: 'Staatsrat für Staats- und Grenzssicherheit',
          canonicalText: 'Staatsrat für Staats- und Grenzsicherheit',
          note: 'Quellentreue Druck- oder Schreibabweichung der Amtsbezeichnung; der Originalwortlaut bleibt unverändert.',
        },
        {
          location: 'Unterschriftszeile',
          originalText: 'Staatsrat für Staats- und Grenzschutz',
          canonicalText: 'Staatsrat für Staats- und Grenzsicherheit',
          note: 'Quellentreue Druck- oder Schreibabweichung der Amtsbezeichnung; Yannik Schmäle ist mit seiner bestehenden Personen- und Amtsentität verknüpft.',
        },
      ],
    },
    sourceReferences: GMBL_SOURCE_REFERENCES,
  };
  return {
    source: parsed.fileName,
    issue: parsed.issue,
    startPage: parsed.startPage,
    meta,
    history: {
      initialVersionId: versionId,
      entries: [
        {
          date: '2026-07-29',
          type: 'initial',
          title: 'Abschluss und amtliche Veröffentlichung.',
          citation,
          note: 'Am 28. Juli 2026 in Leipzig unterzeichnet, am 29. Juli 2026 veröffentlicht und seit diesem Tag wirksam.',
          affectingVersionId: versionId,
        },
      ],
    },
    versions: [
      {
        versionId,
        validFrom: versionId,
        validTo: null,
        isCurrent: true,
        citation,
        changeNote: 'Am 28. Juli 2026 geschlossene und am 29. Juli 2026 amtlich veröffentlichte Fassung.',
        sourceNotes: [
          {
            label: 'Amtsbezeichnungen in der Originalquelle',
            text: 'Die Präambel nennt „Staatsrat für Staats- und Grenzssicherheit“, die Unterschriftszeile „Staatsrat für Staats- und Grenzschutz“. Beide Varianten bleiben im Originalwortlaut unverändert; strukturierte Metadaten verwenden die kanonische Amtsbezeichnung „Staatsrat für Staats- und Grenzsicherheit“.',
          },
          {
            label: 'Inkrafttreten',
            text: '§ 7 trägt die Überschrift „Inkrafttreten“, enthält aber nur eine Kündigungsregel. Einen ausdrücklichen Inkrafttretenssatz enthält das Abkommen nicht; die Wirksamkeit ab dem 29. Juli 2026 folgt dem Tag der amtlichen Veröffentlichung.',
          },
          {
            label: 'Transkriptionshierarchie',
            text: 'Die vollständige HTML-Fassung ist strukturtragend, das PDF dient der amtlichen visuellen Kontrolle und die Markdown-Fassung als zusätzliche Transkription. Bloße typografische Unterschiede werden nicht als eigener Rechtskonflikt geführt.',
          },
        ],
        body: parsed.body,
      },
    ],
  };
}

function buildStAnZOHousingGuidelineRecord(parsed) {
  const citation = 'Bekanntmachung vom 8. August 2026 (StAnzO. 2026 Nr. 15 S. 2)';
  const effectiveDate = '2026-09-01';
  return {
    source: parsed.fileName,
    issue: parsed.issue,
    startPage: parsed.startPage,
    meta: {
      id: STANZO_HOUSING_GUIDELINE_SLUG,
      slug: STANZO_HOUSING_GUIDELINE_SLUG,
      title: parsed.title,
      shortTitle: 'Leitlinie zur gemeinwirtschaftlichen Mietpreisbildung',
      shortTitleSource: 'official',
      type: 'bekanntmachung',
      enactingBody: 'Verwaltungsrat der Gemeingut Wohnen AöR',
      responsibleMinistry: 'Gemeingut Wohnen AöR',
      subjects: ['Wohnungsbau, Wohnungswesen', 'Gewerbe- und Berufsrecht'],
      primarySubject: 'Wohnungsbau, Wohnungswesen',
      keywords: ['Gemeingut Wohnen', 'Kostenmiete', 'Mietsenkung', 'Bestandsmieten', 'Nettokaltmiete', '25 Prozent', '5,50 Euro'],
      initialCitation: citation,
      predecessor: null,
      successor: null,
      relatedNorms: ['gemeingut-wohnen-gesetz'],
      summary: 'Legt die gemeinwirtschaftliche Kostenmiete für Gemeingut Wohnen fest und senkt die am 31. August 2026 geschuldeten Nettokaltmieten zum 1. September 2026 von Amts wegen um 25 Prozent.',
      status: effectiveDate > asOf ? 'future-effective' : 'in-force',
      documentDate: '2026-08-08',
      publicationDate: '2026-08-08',
      effectiveDate,
      dateNote: 'Die Bekanntmachung wurde am 8. August 2026 veröffentlicht; die Leitlinie und die Mietsenkung treten am 1. September 2026 in Kraft.',
      sourceReferences: STANZO_HOUSING_SOURCE_REFERENCES,
    },
    history: {
      initialVersionId: effectiveDate,
      entries: [{
        date: '2026-08-08',
        type: 'initial',
        title: 'Bekanntmachung im Staatsanzeiger.',
        citation,
        affectingVersionId: effectiveDate,
      }],
    },
    versions: [{
      versionId: effectiveDate,
      validFrom: effectiveDate,
      validTo: null,
      isCurrent: true,
      citation,
      changeNote: 'Veröffentlichte Stammfassung; Inkrafttreten am 1. September 2026.',
      body: parsed.body,
    }],
  };
}

function buildConstitutionRecord(parsed) {
  const slug = 'staatsverfassung-des-freistaates-ostdeutschland';
  const versionId = '2026-07-21';
  const citation = 'Verfassung vom 15. Oktober 2024 (OGVBl. 2024 Nr. II S. 5)';
  return {
    source: parsed.fileName,
    meta: {
      id: slug,
      slug,
      title: 'Verfassung des Freistaates Ostdeutschland',
      shortTitle: 'Ostdeutsche Staatsverfassung',
      shortTitleSource: 'official',
      type: 'gesetz',
      responsibleMinistry: 'Staatssekretariat für Rechtsstaatlichkeit und kulturelle Emanzipation',
      subjects: ['Verfassungsrecht'],
      keywords: ['Volkskammer', 'Staatsrat', 'Staatspräsident', 'Grundrechte', 'Staatsziele'],
      initialCitation: citation,
      predecessor: null,
      successor: null,
      summary: 'Bestimmt die staatliche Ordnung, die Grundrechte, die Staatsziele und die Verfassungsorgane des Freistaates Ostdeutschland.',
      status: 'in-force',
      documentDate: '2024-10-15',
      publicationDate: '2024-10-15',
      effectiveDate: '2024-10-15',
      sourceReferences: normSourceReferences(parsed.fileName),
    },
    history: {
      initialVersionId: null,
      entries: [
        { date: '2024-10-15', type: 'initial', title: 'Ursprungsfassung verkündet; der vollständige Wortlaut ist nicht als versionierte HTML-Quelle vorhanden.', citation, note: 'Keine historische Volltextfassung gespeichert.' },
        ['erstes-gesetz-zur-grossen-staatsreform', 'Erstes Gesetz zur Großen Staatsreform', '53'],
        ['zweites-gesetz-zur-grossen-staatsreform', 'Zweites Gesetz zur Großen Staatsreform', '54'],
        ['drittes-gesetz-zur-grossen-staatsreform', 'Drittes Gesetz zur Großen Staatsreform', '55'],
        ['viertes-gesetz-zur-grossen-staatsreform', 'Viertes Gesetz zur Großen Staatsreform', '56'],
      ].map((entry) => Array.isArray(entry) ? ({
        date: '2026-07-21',
        type: 'amendment',
        title: `${entry[1]} berücksichtigt.`,
        citation: `Gesetz vom 20. Juli 2026 (OGVBl. 2026 Nr. ${entry[2]})`,
        affectingVersionId: versionId,
        relatedNorm: entry[0],
      }) : entry),
    },
    versions: [{
      versionId,
      validFrom: versionId,
      validTo: null,
      isCurrent: true,
      citation: 'Verfassung vom 15. Oktober 2024, zuletzt geändert durch Artikel 1 des Gesetzes vom 20. Juli 2026 (OGVBl. 2026 Nr. 56)',
      changeNote: 'Redaktionelle konsolidierte Lesefassung unter Berücksichtigung der vier Gesetze zur Großen Staatsreform.',
      body: parsed.body,
    }],
  };
}

function publicationFrom(parsed, records) {
  const isVolksbefragung = isOgvbl2026Issue(parsed, '59');
  const isNewOfficialIssue = Boolean(NEW_PUBLICATION_CONFIG[publicationConfigKey(parsed)]);
  const configs = configuredNormsFor(parsed) ?? [];
  const config = configs[0] ?? {};
  const resolvedPdf = resolvePublicationPdf({
    publication: parsed.publication,
    year: parsed.year,
    issue: parsed.issue,
    htmlFileName: isHtmlSource(parsed.fileName) ? basename(parsed.fileName) : null,
    configuredPdfFileName: config.pdfFileName,
    pdfFileNames: availablePdfFileNames,
  });
  if (resolvedPdf.strategy === 'ambiguous') {
    throw new Error(`${parsed.fileName}: mehrere PDF-Kandidaten für dieselbe Ausgabe: ${resolvedPdf.candidates.join(', ')}`);
  }
  const pdfFileName = resolvedPdf.fileName;
  const publicationDetails = {
    'StAnzO.': { longName: 'Staatsanzeiger Ostdeutschland', slugPrefix: 'stanzo' },
    'OVertrBl.': { longName: 'Ostdeutsches Vertragsblatt', slugPrefix: 'overtrbl' },
  }[parsed.publication] ?? { longName: 'Ostdeutsches Gesetz- und Verordnungsblatt', slugPrefix: 'ogvbl' };
  const publicationIssue = parsed.publication === 'OVertrBl.'
    ? String(parsed.issue).padStart(2, '0')
    : parsed.issue;
  const pageRange = parsed.startPage && config.pageCount
    ? `${parsed.startPage}${Number(parsed.startPage) === config.pageCount ? '' : `–${config.pageCount}`}`
    : undefined;
  const historicalPageRange = HISTORICAL_PUBLICATION_PAGE_RANGE_MAP[
    publicationIdentityKey(parsed.publication, parsed.year, parsed.issue)
  ];
  const sourceReferences = officialIssueSourceReferences(parsed, config);
  // Ohne konfigurierte Seitenzahl gilt für konfigurierte Ausgaben der am PDF belegte Umfang.
  const issuePageRange = pageRange ?? (!historicalPageRange && configs.length > 0
    ? issuePageRangeFromSources(sourceReferences)
    : undefined);
  const entryPagesAt = (index) => historicalPageRange && records.length === 1
    ? historicalPageRange
    : isVolksbefragung
      ? '2–7'
      : publicationEntryPages(index, { issuePageRange, configuredPages: configs[index]?.pages });
  const publication = {
    slug: `${publicationDetails.slugPrefix}-${parsed.year}-${publicationIssue}`,
    title: `${publicationDetails.longName} ${parsed.year} Nr. ${parsed.issue}`,
    year: parsed.year,
    issue: parsed.issue,
    date: parsed.publicationDate,
    publication: parsed.publication,
    ...(isVolksbefragung || isNewOfficialIssue ? {
      place: 'Dresden',
      publisher: 'Freistaat Ostdeutschland',
    } : {}),
    ...(pdfFileName ? { pdf: publicationPdfPublicPath(`${publicationDetails.slugPrefix}-${parsed.year}-${publicationIssue}`) } : {}),
    sourceReferences,
    entries: [...records.map((record, index) => ({
      id: record.meta.slug,
      ...(index === 0 && parsed.reasons ? { reasons: parsed.reasons } : {}),
      title: record.meta.title,
      type: publicationEntryTypeForNormType(record.meta.type, {
        publication: parsed.publication,
        initialCitation: record.meta.initialCitation,
      }),
      citation: record.meta.initialCitation,
      ...(!entryPagesAt(index) && !historicalPageRange && !isVolksbefragung && !isNewOfficialIssue && record.startPage ? { startPage: record.startPage } : {}),
      ...(entryPagesAt(index) ? { pages: entryPagesAt(index) } : {}),
      documentDate: record.meta.documentDate,
      normSlug: record.meta.slug,
      versionId: record.versions[0].versionId,
    })), ...(config.additionalPublicationEntries ?? [])],
  };
  return correctionBundles.reduce((result, { recipe }) => correctPublicationTitle(result, recipe), publication);
}

function gmblPublicationFrom(record) {
  return {
    slug: 'gmbl-2026-14',
    title: 'Gemeinsames Ministerialblatt 2026 Nr. 14',
    year: 2026,
    issue: '14',
    date: '2026-07-29',
    publication: 'GMBl.',
    place: 'Bonn',
    publisher: 'Bundesministerium des Innern und für Heimat',
    pdf: publicationPdfPublicPath('gmbl-2026-14'),
    sourceReferences: GMBL_SOURCE_REFERENCES,
    entries: [
      {
        id: GMBL_AGREEMENT_SLUG,
        title: record.meta.title,
        type: 'verwaltungsabkommen',
        citation: record.meta.initialCitation,
        pages: '2–6',
        documentDate: '2026-07-28',
        normSlug: GMBL_AGREEMENT_SLUG,
        versionId: '2026-07-29',
      },
    ],
  };
}

function stanzoHousingPublicationFrom(record) {
  return {
    slug: 'stanzo-2026-15',
    title: 'Staatsanzeiger Ostdeutschland 2026 Nr. 15',
    year: 2026,
    issue: '15',
    date: '2026-08-08',
    publication: 'StAnzO.',
    place: 'Dresden',
    publisher: 'Freistaat Ostdeutschland',
    pdf: publicationPdfPublicPath('stanzo-2026-15'),
    sourceReferences: STANZO_HOUSING_SOURCE_REFERENCES,
    entries: [{
      id: STANZO_HOUSING_GUIDELINE_SLUG,
      title: record.meta.title,
      type: 'bekanntmachung',
      citation: record.meta.initialCitation,
      pages: '2–3',
      documentDate: '2026-08-08',
      normSlug: STANZO_HOUSING_GUIDELINE_SLUG,
      versionId: '2026-09-01',
    }],
  };
}

function validateRecord(record) {
  if (!record.meta.slug || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(record.meta.slug)) throw new Error(`${record.source}: instabiler oder ungültiger Slug ${record.meta.slug}`);
  if (!record.versions[0].body.length) throw new Error(`${record.source}: ${record.meta.slug} besitzt einen leeren Normkörper`);
  const text = JSON.stringify(bodyWithoutSignatures(record.versions[0].body));
  if (hasNormContamination(text)) {
    throw new Error(`${record.source}: ${record.meta.slug} enthält Kopf-, Bild- oder Signaturdaten`);
  }
}

/** Unterschriftenblöcke sind gewollter Bestand; alles andere darf keinen gesperrten Satz tragen. */
function bodyWithoutSignatures(blocks) {
  return (blocks ?? [])
    .filter((block) => block.type !== 'signature')
    .map((block) => (block.children ? { ...block, children: bodyWithoutSignatures(block.children) } : block));
}

function hasNormContamination(text) {
  return /data:image|;base64,|Inhaltsverzeichnis|\bDresden,\s+den\s+\d/iu.test(withoutTocPageReferences(text)) ||
    hasSpacedLetters(text);
}

function mergeSourceReferences(existingReferences, incomingReferences) {
  const incoming = incomingReferences ?? [];
  const incomingByKey = new Map(incoming.map((reference) => [[
    reference.kind,
    reference.localSource,
    reference.url,
  ].join('\u0000'), reference]));
  const sourceReferenceKey = (reference) => [
    reference.kind,
    reference.localSource,
    reference.url,
  ].join('\u0000');
  const shouldRefresh = (existing, candidate) => {
    if (!candidate.sha256 || existing.sha256 === candidate.sha256 || typeof existing.localSource !== 'string') return false;
    try {
      const actualHash = createHash('sha256')
        .update(readFileSync(resolve(ROOT, existing.localSource)))
        .digest('hex');
      return existing.sha256 !== actualHash;
    } catch {
      return false;
    }
  };
  const merged = [
    ...(existingReferences ?? []).map((reference) => {
      const candidate = incomingByKey.get(sourceReferenceKey(reference));
      return candidate && shouldRefresh(reference, candidate) ? candidate : reference;
    }),
    ...incoming.filter((reference) => !(existingReferences ?? []).some((candidate) =>
      sourceReferenceKey(candidate) === sourceReferenceKey(reference)
    )),
  ];
  const hasStructuredSource = merged.some((reference) => reference.kind === 'structured-html-transcription');
  if (!hasStructuredSource) return merged;

  return merged.map((reference) => reference.kind === 'legacy-markdown-transcription'
    ? {
      ...reference,
      kind: 'supplementary-markdown-transcription',
      label: 'Zusätzliche Markdown-Transkription der amtlichen Ausgabe',
      sourceRole: 'supplementary-transcription',
      derivedSource: reference.derivedSource ?? merged.find((candidate) =>
        candidate.kind === 'structured-html-transcription'
      )?.localSource,
    }
    : reference);
}

async function readExistingRecord(slug) {
  const directory = join(outputDir, slug);
  try {
    const meta = JSON.parse(await readFile(join(directory, 'meta.json'), 'utf8'));
    const history = JSON.parse(await readFile(join(directory, 'history.json'), 'utf8'));
    return { directory, meta, history };
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

/** Alle gespeicherten Fassungen eines vorhandenen Normordners (leer, wenn es keinen gibt). */
function storedVersions(directory) {
  if (!directory) return [];
  try {
    return readdirSync(join(directory, 'versions'))
      .filter((name) => name.endsWith('.json'))
      .sort()
      .map((name) => JSON.parse(readFileSync(join(directory, 'versions', name), 'utf8')));
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

/**
 * Eine gespeicherte Ausgangsfassung, an die die Konsolidierung eine Folgefassung angeschlossen
 * hat, trägt ihr Gültigkeitsende und ist nicht mehr die geltende Fassung. Die Verkündungsquelle
 * kennt diese Folge nicht; maßgeblich sind die Intervalle der gespeicherten Fassungsfolge. Ein
 * erneuter Import oder Audit derselben Quelle darf sie weder zurücksetzen noch als Abweichung
 * melden.
 */
function reconcileVersionIntervals(record, existing) {
  if (!existing?.directory) return record.versions;
  let storedVersions;
  try {
    const directory = join(existing.directory, 'versions');
    storedVersions = readdirSync(directory)
      .filter((name) => name.endsWith('.json'))
      .map((name) => JSON.parse(readFileSync(join(directory, name), 'utf8')));
  } catch (error) {
    if (error.code === 'ENOENT') return record.versions;
    throw error;
  }
  return record.versions.map((version) => {
    if (version.validTo !== null && version.validTo !== undefined) return version;
    const stored = storedVersions.find((candidate) => candidate.versionId === version.versionId);
    const hasLaterVersion = storedVersions.some((candidate) => candidate.validFrom > version.validFrom);
    if (!stored || !hasLaterVersion || !stored.validTo) return version;
    return { ...version, validTo: stored.validTo, isCurrent: stored.isCurrent };
  });
}

function mergeWithExisting(record, existing) {
  if (!existing) return record;
  const inferredEnactingNorm = [
    existing.meta.enactedNorm,
    record.meta.enactedNorm,
    ...(existing.meta.enactedNorms ?? []),
    ...(record.meta.enactedNorms ?? []),
  ].some(Boolean)
    ? undefined
    : existing.history.entries.find((entry) => entry.type === 'initial')?.relatedNorm;
  const incomingHistoryEntries = record.history.entries.filter((entry) => !(
    entry.type === 'initial' &&
    !entry.affectingVersionId &&
    existing.history.entries.some((candidate) => candidate.type === 'initial' && candidate.affectingVersionId)
  ));
  // Schlagwörter früherer Erzeuger (Slug-Bruchstücke, Themenwörter, Initialenfolgen;
  // scripts/lib/norm-title-rules.mjs) kehren mit einem Reimport eigener Vorschriften nicht zurück.
  // Belegt ist nur, was im Titel oder im Normtext der Vorschrift selbst steht.
  const ownNorm = !(existing.meta.sourceReferences ?? []).some((reference) => typeof reference?.lawId === 'string' && reference.lawId);
  const keywordSourceText = ownNorm
    ? [...record.versions, ...(existing.versions ?? storedVersions(existing.directory))]
      .map((version) => `${version.title ?? ''} ${normBodyText(version.body ?? [])}`).join(' ')
    : '';
  // Eine gepflegte Kurzbeschreibung bleibt erhalten; ersetzt wird nur eine Formel aus Typ und Titel
  // („Regelt <Titel>.“, abgeleitete Formeln, Zitat des eigenen Titels), und nur durch eine
  // Kurzbeschreibung der Importkonfiguration.
  const existingSummaryIsFormula = Boolean(existing.meta.summary)
    && (isFormulaSummary(existing.meta.summary, existing.meta.title) || isOwnTitleQuotingSummary(existing.meta.summary, existing.meta));
  const preservedMeta = {
    ...record.meta,
    subjects: orderedSubjects([...(record.meta.subjects ?? []), ...(existing.meta.subjects ?? [])], record.meta.primarySubject),
    primarySubject: orderedSubjects([...(record.meta.subjects ?? []), ...(existing.meta.subjects ?? [])], record.meta.primarySubject)[0],
    keywords: [...new Set([
      ...(record.meta.keywords ?? []),
      ...(existing.meta.keywords ?? []).filter((keyword) => keyword !== existing.meta.abbr || keyword === record.meta.abbr),
    ])]
      .filter((keyword) => !UNVERIFIED_ABBREVIATIONS.has(keyword))
      .filter((keyword) => keyword !== record.meta.title && keyword !== record.meta.shortTitle && keyword !== record.meta.abbr)
      .filter((keyword) => !ownNorm || generatedKeywordProblem(keyword, record.meta, keywordSourceText) === null),
    // Eine gepflegte Kurzbeschreibung bleibt erhalten; ihre Herkunftskennzeichnung folgt ihr.
    ...(existing.meta.summary && !(existingSummaryIsFormula && record.meta.summary)
      ? { summary: existing.meta.summary, ...(existing.meta.summarySource ? { summarySource: existing.meta.summarySource } : {}) }
      : record.meta.summary
        ? { summary: record.meta.summary }
        : {}),
    ...((existing.meta.enactingNorm ?? record.meta.enactingNorm ?? inferredEnactingNorm)
      ? { enactingNorm: existing.meta.enactingNorm ?? record.meta.enactingNorm ?? inferredEnactingNorm }
      : {}),
    ...((existing.meta.enactedNorm ?? record.meta.enactedNorm)
      ? { enactedNorm: existing.meta.enactedNorm ?? record.meta.enactedNorm }
      : {}),
    ...((existing.meta.enactedNorms ?? record.meta.enactedNorms)
      ? { enactedNorms: existing.meta.enactedNorms ?? record.meta.enactedNorms }
      : {}),
    ...((existing.meta.relatedNorms ?? record.meta.relatedNorms)
      ? { relatedNorms: existing.meta.relatedNorms ?? record.meta.relatedNorms }
      : {}),
    // Redaktionsentscheidungen zu Änderungsbefehlen (data/recht/consolidation-sources.json) gehören
    // zur gespeicherten Fassungsfolge und überleben einen Reimport der Stammquelle.
    ...((existing.meta.editorialResolutions ?? record.meta.editorialResolutions)
      ? { editorialResolutions: existing.meta.editorialResolutions ?? record.meta.editorialResolutions }
      : {}),
    predecessor: existing.meta.predecessor ?? record.meta.predecessor,
    successor: existing.meta.successor ?? record.meta.successor,
    ...((existing.meta.affectedNorms?.length || record.meta.affectedNorms?.length) ? {
      affectedNorms: [...new Set([
        ...(existing.meta.affectedNorms ?? []),
        ...(record.meta.affectedNorms ?? []),
      ])],
    } : {}),
    ...((existing.meta.affectedByNorms || record.meta.affectedByNorms) ? {
      affectedByNorms: existing.meta.affectedByNorms ?? record.meta.affectedByNorms,
    } : {}),
    sourceReferences: mergeSourceReferences(existing.meta.sourceReferences, record.meta.sourceReferences),
  };
  // Eine Berichtigung kann am selben Tag mehrere Fassungen derselben Norm belegen.
  const generatedEntryKeys = new Set(incomingHistoryEntries.map((entry) => JSON.stringify([
    entry.date,
    entry.type,
    entry.relatedNorm ?? null,
    entry.type === 'notice' ? entry.affectingVersionId : null,
  ])));
  const hasConcreteInitialEntry = existing.history.entries.some((entry) =>
    entry.type === 'initial' && entry.affectingVersionId
  );
  const incomingInitialVersionIds = new Set(incomingHistoryEntries
    .filter((entry) => entry.type === 'initial' && entry.affectingVersionId)
    .map((entry) => entry.affectingVersionId));
  // Nur die alte, vom Stufenimport selbst erzeugte Zeile ablösen. Gleichzeitige
  // eigenständige Änderungen bleiben auch bei identischem Wirksamkeitstag erhalten.
  const replacesLegacyStage = (entry) => entry.type === 'amendment' && entry.title === 'Übrige Vorschriften treten in Kraft.'
    && incomingHistoryEntries.some((stage) => stage.type === 'commencement' && stage.date === entry.date
      && stage.affectingVersionId === entry.affectingVersionId && stage.relatedNorm === entry.relatedNorm
      && stage.citation === entry.citation);
  const preservedEntries = (existing.history.entries ?? []).filter((entry) => !replacesLegacyStage(entry) && !generatedEntryKeys.has(JSON.stringify([
    entry.date,
    entry.type,
    entry.relatedNorm ?? null,
    entry.type === 'notice' ? entry.affectingVersionId : null,
  ])) && !(hasConcreteInitialEntry && entry.type === 'initial' && !entry.affectingVersionId) && !(
    entry.type === 'initial' &&
    entry.affectingVersionId &&
    incomingInitialVersionIds.has(entry.affectingVersionId)
  ));
  return {
    ...record,
    meta: preservedMeta,
    versions: reconcileVersionIntervals(record, existing),
    history: {
      initialVersionId:
        existing.history.initialVersionId ??
        record.history.initialVersionId ??
        existing.history.entries.find((entry) => entry.type === 'initial' && entry.affectingVersionId)?.affectingVersionId ??
        null,
      entries: [...preservedEntries, ...incomingHistoryEntries]
        .sort((left, right) => left.date.localeCompare(right.date) ||
          (left.type === 'notice' && right.type === 'notice' && left.relatedNorm === right.relatedNorm
            ? (left.affectingVersionId ?? '').localeCompare(right.affectingVersionId ?? '') : 0)),
    },
  };
}

async function writeJson(path, value) {
  await mkdir(resolve(path, '..'), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function canonicalJson(value) {
  if (Array.isArray(value)) return value.map(canonicalJson);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalJson(value[key])]));
  }
  return value;
}

function jsonEquals(left, right) {
  return JSON.stringify(canonicalJson(left)) === JSON.stringify(canonicalJson(right));
}

async function recordMatchesExisting(record, existing) {
  if (!existing) return false;
  record = applyCorrectionsToRecord(record, correctionBundles).record;
  const merged = mergeWithExisting(record, existing);
  if (!jsonEquals(merged.meta, existing.meta) || !jsonEquals(merged.history, existing.history)) return false;
  for (const version of merged.versions) {
    try {
      const currentVersion = JSON.parse(await readFile(join(existing.directory, 'versions', `${version.versionId}.json`), 'utf8'));
      if (!jsonEquals(version, currentVersion)) return false;
    } catch (error) {
      if (error.code === 'ENOENT') return false;
      throw error;
    }
  }
  return true;
}

function duplicateIdentity(meta) {
  const title = String(meta.title ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('de')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
  return `${title}|${meta.initialCitation ?? ''}|${meta.effectiveDate ?? ''}`;
}

function areExplicitlyRelated(left, right) {
  const leftRelations = new Set([left.enactedNorm, ...(left.enactedNorms ?? []), left.enactingNorm].filter(Boolean));
  const rightRelations = new Set([right.enactedNorm, ...(right.enactedNorms ?? []), right.enactingNorm].filter(Boolean));
  return leftRelations.has(right.slug) || rightRelations.has(left.slug);
}

function normalizedAuditTitle(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('de')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function flattenBody(blocks, output = []) {
  for (const block of blocks ?? []) {
    output.push(block);
    if (block.children) flattenBody(block.children, output);
  }
  return output;
}

function summarizeLegacyMarkdownAudit(parsed) {
  const flat = flattenBody(parsed.body);
  return {
    outerStructure: (parsed.body ?? [])
      .filter((block) => ['part', 'chapter', 'section', 'subsection', 'article', 'paragraph', 'annex'].includes(block.type))
      .map((block) => block.label)
      .filter(Boolean),
    articleCount: flat.filter((block) => block.type === 'article').length,
    paragraphCount: flat.filter((block) => block.type === 'paragraph').length,
    listCount: flat.filter((block) => block.type === 'item' || block.type === 'subitem').length,
    tableCount: flat.filter((block) => block.type === 'table').length,
  };
}

function legacyMarkdownStructureIssues(parsed) {
  const flat = flattenBody(parsed.body);
  const denseNumberingCell = flat.find((block) =>
    ['tableCell', 'tableHeaderCell'].includes(block.type) &&
    (String(block.text ?? '').match(/\b\d+(?:\.\d+){1,}\b/gu) ?? []).length >= 10
  );
  return denseNumberingCell
    ? ['Nummerierung und Normtext sind in einer Layouttabelle getrennt; die Eltern-Kind-Zuordnung ist aus der Markdown-Transkription nicht zuverlässig rekonstruierbar']
    : [];
}

async function loadExistingAuditRecords() {
  const result = new Map();
  for (const entry of await readdir(outputDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    try {
      const meta = JSON.parse(await readFile(join(outputDir, entry.name, 'meta.json'), 'utf8'));
      const history = JSON.parse(await readFile(join(outputDir, entry.name, 'history.json'), 'utf8'));
      const versionFiles = (await readdir(join(outputDir, entry.name, 'versions'))).filter((name) => name.endsWith('.json'));
      const versions = await Promise.all(versionFiles.map(async (name) => JSON.parse(await readFile(join(outputDir, entry.name, 'versions', name), 'utf8'))));
      result.set(entry.name, { meta, history, versions });
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  return result;
}

async function loadExistingPublications() {
  const result = new Map();
  for (const fileName of (await readdir(publicationDir)).filter((name) => name.endsWith('.json'))) {
    const publication = JSON.parse(await readFile(join(publicationDir, fileName), 'utf8'));
    const key = publicationIdentityKey(publication.publication, publication.year, publication.issue);
    const entries = result.get(key) ?? [];
    entries.push({ publication, fileName });
    result.set(key, entries);
  }
  return result;
}

function compareGeneratedRecordToExisting(record, existing) {
  record = applyCorrectionsToRecord(record, correctionBundles).record;
  if (!existing) return { status: 'missing-content-record', issues: ['kein Datensatz unter dem stabilen Slug vorhanden'] };
  const version = existing.versions.find((entry) => entry.versionId === record.versions[0].versionId);
  if (!version) return { status: 'differs', issues: [`Fassung ${record.versions[0].versionId} fehlt`] };
  const issues = [];
  if (existing.meta.title !== record.meta.title) issues.push('Titel weicht von der HTML-Quelle ab');
  // OGVBl. 2026 Nr. 46 enthält eine vollständige Ablösung der bereits 2025
  // eingeführten Bezirksordnung. Dokument- und Veröffentlichungsdatum des
  // Stammnormdatensatzes bleiben daher auf der Ursprungsfassung; die Quelle
  // wird gegen die unveränderliche Ersatzfassung vom 1. August 2026 geprüft.
  const replacementOfExistingStem =
    record.meta.slug === 'ostdeutsche-bezirksordnung' &&
    record.versions[0].versionId === '2026-08-01';
  if (!replacementOfExistingStem && existing.meta.documentDate !== record.meta.documentDate) issues.push('Dokumentdatum weicht ab');
  if (!replacementOfExistingStem && existing.meta.publicationDate !== record.meta.publicationDate) issues.push('Veröffentlichungsdatum weicht ab');
  let storedBodyForSourceComparison = version.body;
  if (replacementOfExistingStem) {
    try {
      storedBodyForSourceComparison = districtReplacementBeforeSportAmendment(version.body);
    } catch (error) {
      issues.push(`kombinierte Bezirksfassung ist nicht nachvollziehbar: ${error.message}`);
    }
  }
  if (JSON.stringify(storedBodyForSourceComparison) !== JSON.stringify(record.versions[0].body)) {
    issues.push('strukturierter Normtext weicht vom aktuellen Parsergebnis ab');
  }
  const storedText = JSON.stringify(bodyWithoutSignatures(version.body));
  if (hasNormContamination(storedText)) issues.push('Vorblatt-, Bild-, Inhaltsverzeichnis- oder Signaturtext im Normkörper');
  return { status: issues.length ? 'differs' : 'matches', issues };
}

function districtReplacementBeforeSportAmendment(body) {
  const sourceBody = JSON.parse(JSON.stringify(body));
  const paragraph13Index = sourceBody.findIndex((block) => block.label === '§ 13');
  const paragraph13aIndex = sourceBody.findIndex((block) => block.label === '§ 13a');
  if (paragraph13Index < 0 || paragraph13aIndex !== paragraph13Index + 1) {
    throw new Error('§ 13 und der unmittelbar folgende § 13a fehlen');
  }
  const paragraph13 = sourceBody[paragraph13Index];
  const items = paragraph13.children.filter((block) => block.type === 'item');
  const sportItem = items.find((block) =>
    block.label === '10.' &&
    block.text === 'bezirkliche Sportentwicklung und Sportkoordination nach Maßgabe des Ostdeutschen Sportfördergesetzes,'
  );
  const renumberedItem = items.find((block) => block.label === '11.');
  if (!sportItem || !renumberedItem) {
    throw new Error('Sportnummer 10 oder die nach Nummer 11 verschobene Schlussnummer fehlt');
  }
  paragraph13.children.splice(paragraph13.children.indexOf(sportItem), 1);
  renumberedItem.label = '10.';
  sourceBody.splice(paragraph13aIndex, 1);
  return sourceBody;
}

function preserveExistingHistoryForAudit(record, existing) {
  if (!existing) return record;
  if (
    record.meta.slug !== 'ostdeutsche-bezirksordnung' &&
    record.meta.slug !== 'bekanntmachung-des-ministerprasidenten-uber-die-stiftung-sta-1wxgxqu'
  ) {
    return record;
  }
  return {
    source: record.source,
    issue: record.issue,
    startPage: record.startPage,
    meta: existing.meta,
    history: existing.history,
    versions: existing.versions,
  };
}

function compareParsedNormToExisting(norm, issue, existingRecords) {
  const normalizedTitle = normalizedAuditTitle(norm.title);
  const candidates = [...existingRecords.entries()].filter(([, existing]) =>
    normalizedAuditTitle(existing.meta.title) === normalizedTitle ||
    String(existing.meta.initialCitation ?? '').includes(`Nr. ${issue}`),
  );
  if (candidates.length === 0) return { status: 'unmatched', matchedSlugs: [], issues: ['kein eindeutiger Bestandsdatensatz gefunden'] };
  const sourceLabels = new Set(flattenBody(norm.body).map((block) => block.label).filter(Boolean));
  const ranked = candidates.map(([slug, existing]) => {
    const version = existing.versions.find((entry) => entry.isCurrent) ?? existing.versions.at(-1);
    const storedBlocks = flattenBody(version?.body ?? []);
    const storedLabels = new Set(storedBlocks.map((block) => block.label).filter(Boolean));
    const missingLabels = [...sourceLabels].filter((label) => !storedLabels.has(label));
    const contamination = hasNormContamination(JSON.stringify(bodyWithoutSignatures(version?.body ?? [])));
    return { slug, missingLabels, contamination, score: missingLabels.length + (contamination ? 1000 : 0) };
  }).sort((left, right) => left.score - right.score || left.slug.localeCompare(right.slug));
  const best = ranked[0];
  const issues = [
    ...(best.missingLabels.length ? [`sichtbare Strukturmarker fehlen: ${best.missingLabels.slice(0, 12).join(', ')}`] : []),
    ...(best.contamination ? ['Vorblatt-, Bild-, Inhaltsverzeichnis- oder Signaturtext im Normkörper'] : []),
    ...(ranked.length > 1 && ranked[1].score === best.score ? ['Zuordnung zu mehreren Bestandsdatensätzen mehrdeutig'] : []),
  ];
  return { status: issues.length ? 'needs-review' : 'matches-structure', matchedSlugs: [best.slug], issues };
}

async function validateWriteSet(candidateRecords) {
  const candidateSlugs = new Set();
  for (const record of candidateRecords) {
    validateRecord(record);
    if (candidateSlugs.has(record.meta.slug)) throw new Error(`${record.source}: doppelter Slug im Importlauf: ${record.meta.slug}`);
    candidateSlugs.add(record.meta.slug);
  }
  const existingMetas = [];
  for (const entry of await readdir(outputDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    try {
      existingMetas.push(JSON.parse(await readFile(join(outputDir, entry.name, 'meta.json'), 'utf8')));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  for (const record of candidateRecords) {
    const collisions = existingMetas.filter((meta) =>
      meta.slug !== record.meta.slug &&
      duplicateIdentity(meta) === duplicateIdentity(record.meta) &&
      !areExplicitlyRelated(meta, record.meta)
    );
    if (collisions.length > 0) {
      throw new Error(`${record.source}: „${record.meta.title}“ würde vorhandene Norm unter anderem Slug duplizieren: ${collisions.map((meta) => meta.slug).join(', ')}`);
    }
  }
}

async function writeRecord(record, changes) {
  // Der Audit vergleicht stets den durch amtliche Berichtigungen
  // deklaratorisch richtiggestellten Datensatz. Der Schreibpfad muss exakt
  // dieselbe Transformation verwenden; andernfalls würde ein gezielter
  // Reimport wieder den fehlerhaften Verkündungswortlaut speichern und der
  // unmittelbar folgende strikte Audit erneut eine Abweichung melden.
  record = applyCorrectionsToRecord(record, correctionBundles).record;
  validateRecord(record);
  const existing = await readExistingRecord(record.meta.slug);
  if (existing) {
    if (existing.meta.title !== record.meta.title) throw new Error(`${record.source}: Slug-Kollision ${record.meta.slug} mit „${existing.meta.title}“`);
    if (!allowExistingUpdate) {
      changes.push({ slug: record.meta.slug, action: 'unchanged-existing', note: 'nur mit --update-existing überschreibbar' });
      return;
    }
  }
  const mergedRecord = mergeWithExisting(record, existing);
  validateRecord(mergedRecord);
  const directory = join(outputDir, record.meta.slug);
  await writeJson(join(directory, 'meta.json'), mergedRecord.meta);
  await writeJson(join(directory, 'history.json'), mergedRecord.history);
  for (const version of mergedRecord.versions) await writeJson(join(directory, 'versions', `${version.versionId}.json`), version);
  changes.push({
    slug: record.meta.slug,
    action: existing ? 'updated' : 'created',
    ...(existing ? { note: 'manuell gepflegte Zusammenfassung, Sachgebiete, Suchbegriffe und Historieneinträge wurden bewahrt' } : {}),
  });
}

await access(sourceDir).catch(() => { throw new Error(`Quellverzeichnis fehlt: ${sourceDir}`); });
const directoryEntries = await readdir(sourceDir, { withFileTypes: true });
const allHtmlFiles = directoryEntries
  .filter((entry) => entry.isFile() && entry.name.toLocaleLowerCase('de').endsWith('.html'))
  .map((entry) => entry.name)
  .sort((left, right) => left.localeCompare(right, 'de'));
const allMarkdownFiles = directoryEntries
  .filter((entry) => entry.isFile() && entry.name.toLocaleLowerCase('de').endsWith('.md'))
  .map((entry) => entry.name)
  .sort((left, right) => left.localeCompare(right, 'de'));
availablePdfFileNames = directoryEntries
  .filter((entry) => entry.isFile() && entry.name.toLocaleLowerCase('de').endsWith('.pdf'))
  .map((entry) => entry.name)
  .sort((left, right) => left.localeCompare(right, 'de'));
const htmlFiles = selectedFiles.size
  ? [...selectedFiles].filter((name) => allHtmlFiles.includes(name))
  : allHtmlFiles;
const markdownFiles = allMarkdownFiles.filter((name) => selectedFiles.size === 0 || selectedFiles.has(name));

if (selectedFiles.size > 0) {
  const unsupportedSelection = [...selectedFiles].filter((name) => !/\.(?:html|md)$/iu.test(name));
  if (unsupportedSelection.length > 0) throw new Error(`Nicht unterstütztes Quellformat: ${unsupportedSelection.join(', ')}`);
  const availableFiles = new Set([...allHtmlFiles, ...allMarkdownFiles]);
  const missing = [...selectedFiles].filter((name) => !availableFiles.has(name));
  if (missing.length) throw new Error(`Ausgewählte Normquelle fehlt: ${missing.join(', ')}`);
}

const htmlPublicationIdentities = new Set();
for (const fileName of allHtmlFiles) {
  try {
    const html = await readFile(join(sourceDir, fileName), 'utf8');
    if (classifyHtmlSource(fileName, html).kind !== 'publication') continue;
    const parsed = parsePublicationHtml(fileName, html, publicationParserOptions(fileName));
    htmlPublicationIdentities.add(publicationIdentityKey(parsed.publication, parsed.year, parsed.issue));
  } catch {
    // Eine fehlerhafte HTML-Datei darf keinen stillen Rückfall auf Markdown auslösen.
  }
}
const htmlStems = new Set(allHtmlFiles.map((name) => name.replace(/\.html$/iu, '').replace(/[ .]/gu, '').toLocaleLowerCase('de')));
const existingAuditRecords = await loadExistingAuditRecords();
const existingPublications = await loadExistingPublications();
const report = {
  asOf,
  mode: shouldWrite ? 'incremental-write' : strictMode ? 'strict-audit' : 'audit-only',
  sourceFormat: 'structured-html-with-explicit-legacy-markdown',
  legacyMarkdownIgnored: [],
  recognized: [], skipped: [], nonNormative: [], unsupported: [], ambiguous: [], sourceAudit: [], changes: [],
};
const records = [];
const publications = [];
const recognizedConfiguredSources = new Map();
for (const fileName of htmlFiles) {
  const sourcePath = join(sourceDir, fileName);
  const html = await readFile(sourcePath, 'utf8');
  const classification = classifyHtmlSource(fileName, html);
  if (classification.kind === 'editorial') {
    report.skipped.push({ file: fileName, reason: classification.reason });
    report.sourceAudit.push({ file: fileName, classification: classification.kind, status: 'skipped-editorial', issues: [classification.reason] });
    continue;
  }
  if (classification.kind === 'unsupported') {
    report.unsupported.push({ file: fileName, reason: classification.reason });
    report.sourceAudit.push({ file: fileName, classification: classification.kind, status: 'unsupported', issues: [classification.reason] });
    continue;
  }
  if (classification.kind === 'ambiguous') {
    report.ambiguous.push({ file: fileName, reason: classification.reason });
    report.sourceAudit.push({ file: fileName, classification: classification.kind, status: 'needs-review', issues: [classification.reason] });
    continue;
  }
  if (classification.kind === 'consolidated') {
    if (fileName === 'Staatsverfassung.html') {
      const parsed = parseConsolidatedHtml(fileName, html, { title: 'Verfassung des Freistaates Ostdeutschland' });
      const parserContractIssues = validateConstitutionParserContract(parsed);
      report.recognized.push({ file: fileName, classification: classification.kind, norms: [{ title: parsed.title, type: 'gesetz' }] });
      // Die Lesefassung ist nichtamtlich; eine als Konsolidierungsausgang geprüfte Fassung
      // behält ihren gespeicherten Normtext (scripts/lib/import-reviewed-versions.mjs).
      const generatedRecord = buildConstitutionRecord(parsed);
      const { record, preserved: reviewedSeedVersions } = preferReviewedSeedBodies(
        generatedRecord,
        existingAuditRecords.get(generatedRecord.meta.slug)?.versions,
        reviewedSeedVersionIds(consolidationSources, generatedRecord.meta.slug),
      );
      records.push(preserveExistingHistoryForAudit(record, existingAuditRecords.get(record.meta.slug)));
      recognizedConfiguredSources.set('constitution', fileName);
      report.sourceAudit.push({
        file: fileName,
        classification: classification.kind,
        detectedIssue: null,
        detectedNorms: [parsed.title],
        documentDate: record.meta.documentDate,
        publicationDate: record.meta.publicationDate,
        startPage: null,
        outerStructure: summarizeParsedSource(parsed)[0].outerArticles,
        articleCount: summarizeParsedSource(parsed)[0].outerArticles.length,
        paragraphCount: summarizeParsedSource(parsed)[0].outerParagraphs.length,
        listCount: summarizeParsedSource(parsed)[0].listCount,
        tableCount: summarizeParsedSource(parsed)[0].tableCount,
        parserContractIssues,
        ...(reviewedSeedVersions.length ? { reviewedSeedVersions } : {}),
        norms: [{ slug: record.meta.slug, title: record.meta.title, ...compareGeneratedRecordToExisting(record, existingAuditRecords.get(record.meta.slug)) }],
      });
    } else {
      report.recognized.push({ file: fileName, classification: classification.kind, norms: [] });
      report.sourceAudit.push({ file: fileName, classification: classification.kind, status: 'recognized-unconfigured', issues: ['keine stabile Slug-Zuordnung hinterlegt; kein Schreibvorgang'] });
    }
    continue;
  }
  // Eine Ausgabe ohne Rechtsvorschrift (zum Beispiel ein Bericht eines Verfassungsorgans) ist
  // ein Verkündungsblatt, aber keine Normimportquelle. Der Verkündungsdatensatz wird
  // redaktionell gepflegt; der Normimporter erkennt die Ausgabe und lässt sie unberührt.
  if (classification.normative === false) {
    report.nonNormative.push({ file: fileName, reason: classification.reason });
    report.sourceAudit.push({
      file: fileName,
      classification: classification.kind,
      status: 'recognized-non-normative',
      issues: [classification.reason],
    });
    continue;
  }
  try {
    const parsed = parsePublicationHtml(fileName, html, publicationParserOptions(fileName));
    const parserContractIssues = validatePublicationParserContract(parsed);
    const summaries = summarizeParsedSource(parsed);
    const auditSummary = summarizeHtmlAudit(parsed);
    report.recognized.push({ file: fileName, classification: classification.kind, norms: summaries });
    if (parsed.publication === 'GMBl.' && parsed.year === 2026 && parsed.issue === '14') {
      const sourceKey = 'gmbl-2026-14';
      if (recognizedConfiguredSources.has(sourceKey)) {
        throw new Error(`${fileName}: GMBl. 2026 Nr. 14 wurde bereits aus ${recognizedConfiguredSources.get(sourceKey)} erkannt; Quelle ist mehrdeutig.`);
      }
      recognizedConfiguredSources.set(sourceKey, fileName);
      const agreementRecord = buildGmblAgreementRecord(parsed);
      validateRecord(agreementRecord);
      records.push(agreementRecord);
      publications.push(gmblPublicationFrom(agreementRecord));
      report.sourceAudit.push({
        file: fileName,
        classification: classification.kind,
        detectedIssue: parsed.issue,
        detectedNorms: summaries.map((summary) => summary.title),
        documentDate: parsed.documentDate,
        publicationDate: parsed.publicationDate,
        startPage: parsed.startPage ?? null,
        outerStructure: auditSummary.outerStructure,
        articleCount: auditSummary.articleCount,
        paragraphCount: auditSummary.paragraphCount,
        listCount: auditSummary.listCount,
        tableCount: auditSummary.tableCount,
        parserContractIssues,
        norms: [{
          slug: agreementRecord.meta.slug,
          title: agreementRecord.meta.title,
          ...compareGeneratedRecordToExisting(agreementRecord, existingAuditRecords.get(agreementRecord.meta.slug)),
        }],
      });
    } else if (parsed.publication === 'StAnzO.' && parsed.year === 2026 && parsed.issue === '15') {
      const sourceKey = 'stanzo-2026-15';
      if (recognizedConfiguredSources.has(sourceKey)) {
        throw new Error(`${fileName}: StAnzO. 2026 Nr. 15 wurde bereits aus ${recognizedConfiguredSources.get(sourceKey)} erkannt; Quelle ist mehrdeutig.`);
      }
      recognizedConfiguredSources.set(sourceKey, fileName);
      const record = buildStAnZOHousingGuidelineRecord(parsed);
      validateRecord(record);
      records.push(record);
      publications.push(stanzoHousingPublicationFrom(record));
      report.sourceAudit.push({
        file: fileName,
        classification: classification.kind,
        detectedIssue: parsed.issue,
        detectedNorms: summaries.map((summary) => summary.title),
        documentDate: parsed.documentDate,
        publicationDate: parsed.publicationDate,
        startPage: parsed.startPage ?? null,
        outerStructure: auditSummary.outerStructure,
        articleCount: auditSummary.articleCount,
        paragraphCount: auditSummary.paragraphCount,
        listCount: auditSummary.listCount,
        tableCount: auditSummary.tableCount,
        parserContractIssues,
        norms: [{
          slug: record.meta.slug,
          title: record.meta.title,
          ...compareGeneratedRecordToExisting(record, existingAuditRecords.get(record.meta.slug)),
        }],
      });
    } else if (configuredNormsFor(parsed)) {
      const sourceKey = NEW_PUBLICATION_CONFIG[publicationConfigKey(parsed)]
        ? publicationConfigKey(parsed)
        : parsed.issue;
      if (recognizedConfiguredSources.has(sourceKey)) {
        throw new Error(`${fileName}: ${parsed.publication} ${parsed.year} Nr. ${parsed.issue} wurde bereits aus ${recognizedConfiguredSources.get(sourceKey)} erkannt; Quelle ist mehrdeutig.`);
      }
      recognizedConfiguredSources.set(sourceKey, fileName);
      const issueRecords = await buildPublicationRecords(parsed);
      issueRecords.forEach(validateRecord);
      records.push(...issueRecords.map((record) =>
        preserveExistingHistoryForAudit(record, existingAuditRecords.get(record.meta.slug))));
      publications.push(publicationFrom(parsed, issueRecords));
      report.sourceAudit.push({
        file: fileName,
        classification: classification.kind,
        detectedIssue: parsed.issue,
        detectedNorms: summaries.map((summary) => summary.title),
        documentDate: parsed.documentDate,
        publicationDate: parsed.publicationDate,
        startPage: parsed.startPage ?? null,
        outerStructure: auditSummary.outerStructure,
        articleCount: auditSummary.articleCount,
        paragraphCount: auditSummary.paragraphCount,
        listCount: auditSummary.listCount,
        tableCount: auditSummary.tableCount,
        parserContractIssues,
        norms: issueRecords.map((record) => ({
          slug: record.meta.slug,
          title: record.meta.title,
          ...compareGeneratedRecordToExisting(record, existingAuditRecords.get(record.meta.slug)),
        })),
      });
    } else {
      const publicationCandidates = existingPublications.get(publicationIdentityKey(parsed.publication, parsed.year, parsed.issue)) ?? [];
      const exactPublicationCandidates = publicationCandidates.filter(({ publication }) => publication.date === parsed.publicationDate);
      const existingPublication = exactPublicationCandidates.length === 1 ? exactPublicationCandidates[0].publication : null;
      const resolved = resolveLegacySourceRecords(parsed, existingPublication, existingAuditRecords);
      if (resolved.records.length > 0 && resolved.publication) {
        resolved.records.forEach(validateRecord);
        records.push(...resolved.records);
        publications.push(resolved.publication);
      }
      report.sourceAudit.push({
        file: fileName,
        classification: classification.kind,
        detectedIssue: parsed.issue,
        detectedNorms: summaries.map((summary) => summary.title),
        documentDate: parsed.documentDate,
        publicationDate: parsed.publicationDate,
        startPage: parsed.startPage ?? null,
        outerStructure: auditSummary.outerStructure,
        articleCount: auditSummary.articleCount,
        paragraphCount: auditSummary.paragraphCount,
        listCount: auditSummary.listCount,
        tableCount: auditSummary.tableCount,
        norms: resolved.records.length > 0
          ? resolved.records.map((record) => ({
              slug: record.meta.slug,
              title: record.meta.title,
              ...compareGeneratedRecordToExisting(record, existingAuditRecords.get(record.meta.slug)),
            }))
          : [parsed, ...parsed.introducedNorms].map((norm) => ({
              title: norm.title,
              ...compareParsedNormToExisting(norm, parsed.issue, existingAuditRecords),
            })),
        issues: [
          ...(exactPublicationCandidates.length > 1 ? ['mehrere Verkündungsdatensätze stimmen in Publikation, Ausgabe und Datum überein'] : []),
          ...(publicationCandidates.length > 0 && exactPublicationCandidates.length === 0
            ? [`internes Ausgabedatum ${parsed.publicationDate} stimmt mit keinem vorhandenen Verkündungsdatensatz überein`]
            : []),
          ...resolved.issues,
        ],
        writeStatus: resolved.records.length > 0
          ? 'stabile Bestandszuordnung; gezielte Aktualisierung mit --write --update-existing möglich'
          : 'keine eindeutige Bestandszuordnung; Altbestand bleibt unverändert',
      });
    }
  } catch (error) {
    report.ambiguous.push({ file: fileName, reason: error.message });
    report.sourceAudit.push({ file: fileName, classification: classification.kind, status: 'parse-error', issues: [error.message] });
    if (selectedFiles.has(fileName)) throw error;
  }
}

for (const fileName of markdownFiles) {
  const stem = fileName.replace(/\.md$/iu, '').replace(/[ .]/gu, '').toLocaleLowerCase('de');
  const filePublicationIdentity = publicationIdentityFromLegacyFileName(fileName);
  if (htmlStems.has(stem) || (filePublicationIdentity && htmlPublicationIdentities.has(filePublicationIdentity))) {
    const reason = filePublicationIdentity
      ? 'HTML-Quelle derselben Ausgabe vorhanden; Markdown-Altbestand wird nicht geöffnet'
      : 'gleichnamige HTML-Quelle vorhanden; Markdown-Altbestand wird nicht geöffnet';
    report.legacyMarkdownIgnored.push({ file: fileName, reason });
    report.sourceAudit.push({ file: fileName, classification: 'legacy-markdown', status: 'superseded-by-html', issues: [reason] });
    if (selectedFiles.has(fileName)) throw new Error(`${fileName}: ${reason}`);
    continue;
  }
  const sourcePath = join(sourceDir, fileName);
  const markdown = await readFile(sourcePath, 'utf8');
  const classification = classifyMarkdownSource(fileName, markdown);
  if (classification.kind === 'editorial') {
    report.skipped.push({ file: fileName, reason: classification.reason });
    report.sourceAudit.push({ file: fileName, classification: 'legacy-markdown-editorial', status: 'skipped-editorial', issues: [classification.reason] });
    continue;
  }
  if (classification.kind === 'ambiguous') {
    report.ambiguous.push({ file: fileName, reason: classification.reason });
    report.sourceAudit.push({ file: fileName, classification: 'legacy-markdown-ambiguous', status: 'needs-review', issues: [classification.reason] });
    if (selectedFiles.has(fileName)) throw new Error(`${fileName}: ${classification.reason}`);
    continue;
  }

  try {
    if (classification.kind === 'consolidated') {
      if (htmlStems.has(stem)) {
        const reason = 'gleichnamige HTML-Quelle vorhanden; Markdown-Altbestand wird nicht geöffnet';
        report.legacyMarkdownIgnored.push({ file: fileName, reason });
        report.sourceAudit.push({ file: fileName, classification: 'legacy-markdown', status: 'superseded-by-html', issues: [reason] });
        if (selectedFiles.has(fileName)) throw new Error(`${fileName}: ${reason}`);
        continue;
      }
      const parsed = parseConsolidatedMarkdown(fileName, markdown);
      const resolved = resolveLegacyConsolidatedRecord(parsed, existingAuditRecords);
      if (resolved.record && consolidationManagedTargetSlugs.has(resolved.record.meta.slug)) {
        const reason = 'durch vollständige, quellengesicherte Fassungsfolge aus REVOSax-Snapshot und Änderungsvorschriften ersetzt';
        report.legacyMarkdownIgnored.push({ file: fileName, reason });
        report.sourceAudit.push({
          file: fileName,
          classification: 'legacy-markdown-consolidated',
          status: 'superseded-by-consolidation',
          detectedNorms: [parsed.title],
          issues: [reason],
        });
        if (selectedFiles.has(fileName)) throw new Error(`${fileName}: ${reason}`);
        continue;
      }
      if (resolved.record) {
        validateRecord(resolved.record);
        records.push(resolved.record);
      }
      const auditSummary = summarizeLegacyMarkdownAudit(parsed);
      report.recognized.push({ file: fileName, classification: 'legacy-markdown-consolidated', norms: [{ title: parsed.title, type: 'gesetz' }] });
      report.sourceAudit.push({
        file: fileName,
        classification: 'legacy-markdown-consolidated',
        detectedIssue: null,
        detectedNorms: [parsed.title],
        documentDate: null,
        publicationDate: null,
        startPage: null,
        ...auditSummary,
        norms: resolved.record
          ? [{ slug: resolved.record.meta.slug, title: resolved.record.meta.title, ...compareGeneratedRecordToExisting(resolved.record, existingAuditRecords.get(resolved.record.meta.slug)) }]
          : [{ title: parsed.title, status: 'unmatched', issues: resolved.issues }],
        issues: resolved.issues,
        writeStatus: resolved.record
          ? 'stabile Bestandszuordnung; gezielte Legacy-Aktualisierung mit --write --update-existing möglich'
          : 'keine eindeutige Bestandszuordnung; Altbestand bleibt unverändert',
      });
      continue;
    }

    const parsed = parsePublicationMarkdown(fileName, markdown);
    const identity = publicationIdentityKey(parsed.publication, parsed.year, parsed.issue);
    if (htmlPublicationIdentities.has(identity)) {
      const reason = 'HTML-Quelle derselben intern erkannten Ausgabe vorhanden; Markdown-Altbestand wird nicht importiert';
      report.legacyMarkdownIgnored.push({ file: fileName, reason });
      report.sourceAudit.push({
        file: fileName,
        classification: 'legacy-markdown-publication',
        detectedIssue: parsed.issue,
        detectedNorms: [parsed.title, ...(parsed.introducedNorms ?? []).map((norm) => norm.title)],
        documentDate: parsed.documentDate,
        publicationDate: parsed.publicationDate,
        status: 'superseded-by-html',
        issues: [reason],
      });
      if (selectedFiles.has(fileName)) throw new Error(`${fileName}: ${reason}`);
      continue;
    }
    const structuralIssues = legacyMarkdownStructureIssues(parsed);
    if (selectedFiles.has(fileName) && structuralIssues.length > 0) {
      throw new Error(`${fileName}: ${structuralIssues.join('; ')}`);
    }
    const publicationCandidates = existingPublications.get(identity) ?? [];
    const exactPublicationCandidates = publicationCandidates.filter(({ publication }) => publication.date === parsed.publicationDate);
    const existingPublication = exactPublicationCandidates.length === 1 ? exactPublicationCandidates[0].publication : null;
    let resolved;
    if (
      structuralIssues.length === 0 &&
      configuredNormsFor(parsed)
    ) {
      if (recognizedConfiguredSources.has(parsed.issue)) {
        throw new Error(`${fileName}: Ausgabe ${parsed.issue} wurde bereits aus ${recognizedConfiguredSources.get(parsed.issue)} erkannt; Quelle ist mehrdeutig.`);
      }
      recognizedConfiguredSources.set(parsed.issue, fileName);
      const issueRecords = await buildPublicationRecords(parsed);
      issueRecords.forEach(validateRecord);
      const preservedRecords = issueRecords.map((record) =>
        preserveExistingHistoryForAudit(record, existingAuditRecords.get(record.meta.slug)));
      const publication = publicationFrom(parsed, issueRecords);
      records.push(...preservedRecords);
      publications.push(publication);
      resolved = { records: preservedRecords, publication, issues: [] };
    } else {
      resolved = structuralIssues.length === 0
        ? resolveLegacySourceRecords(parsed, existingPublication, existingAuditRecords)
        : { records: [], publication: null, issues: structuralIssues };
      if (resolved.records.length > 0 && resolved.publication) {
        resolved.records.forEach(validateRecord);
        records.push(...resolved.records);
        publications.push(resolved.publication);
      }
    }
    const summaries = summarizeMarkdownSource(parsed);
    const auditSummary = summarizeLegacyMarkdownAudit(parsed);
    report.recognized.push({ file: fileName, classification: 'legacy-markdown-publication', norms: summaries });
    report.sourceAudit.push({
      file: fileName,
      classification: 'legacy-markdown-publication',
      detectedIssue: parsed.issue,
      detectedNorms: summaries.map((summary) => summary.title),
      documentDate: parsed.documentDate,
      publicationDate: parsed.publicationDate,
      startPage: parsed.startPage ?? null,
      ...auditSummary,
      norms: resolved.records.length > 0
        ? resolved.records.map((record) => ({
            slug: record.meta.slug,
            title: record.meta.title,
            ...compareGeneratedRecordToExisting(record, existingAuditRecords.get(record.meta.slug)),
          }))
        : [parsed, ...(parsed.introducedNorms ?? [])].map((norm) => ({
            title: norm.title,
            ...compareParsedNormToExisting(norm, parsed.issue, existingAuditRecords),
          })),
      issues: [
        ...(exactPublicationCandidates.length > 1 ? ['mehrere Verkündungsdatensätze stimmen in Publikation, Ausgabe und Datum überein'] : []),
        ...(publicationCandidates.length > 0 && exactPublicationCandidates.length === 0
          ? [`internes Ausgabedatum ${parsed.publicationDate} stimmt mit keinem vorhandenen Verkündungsdatensatz überein`]
          : []),
        ...resolved.issues,
      ],
      writeStatus: resolved.records.length > 0
        ? existingPublication
          ? 'stabile Bestandszuordnung; gezielte Legacy-Aktualisierung mit --write --update-existing möglich'
          : 'stabile Importkonfiguration; gezielter Erstimport mit --write möglich'
        : 'keine eindeutige Bestandszuordnung; Altbestand bleibt unverändert',
    });
  } catch (error) {
    report.ambiguous.push({ file: fileName, reason: error.message });
    report.sourceAudit.push({ file: fileName, classification: `legacy-markdown-${classification.kind}`, status: 'parse-error', issues: [error.message] });
    if (selectedFiles.has(fileName)) throw error;
  }
}

if (!shouldWrite) {
  for (const record of records) {
    const existing = await readExistingRecord(record.meta.slug);
    const matches = await recordMatchesExisting(record, existing);
    report.changes.push({
      slug: record.meta.slug,
      action: !existing ? 'would-create' : matches ? 'unchanged' : 'would-update',
    });
  }
  for (const publication of publications) {
    const path = join(publicationDir, `${publication.slug}.json`);
    let existingPublication;
    try {
      existingPublication = JSON.parse(await readFile(path, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    report.changes.push({
      slug: publication.slug,
      action: !existingPublication
        ? 'would-create-publication'
        : jsonEquals(publication, existingPublication) ? 'unchanged-publication' : 'would-update-publication',
    });
  }
}

if (shouldWrite) {
  if (selectedFiles.size === 0) throw new Error('Schreibmodus benötigt mindestens ein ausdrückliches --file. Ein unkontrollierter Gesamtimport ist gesperrt.');
  await validateWriteSet(records);
  for (const record of records) await writeRecord(record, report.changes);
  for (const publication of publications) {
    const path = join(publicationDir, `${publication.slug}.json`);
    const exists = await access(path).then(() => true).catch(() => false);
    if (exists && !allowExistingUpdate) throw new Error(`${relative(ROOT, path)} existiert bereits; Aktualisierung nur mit --update-existing.`);
    await writeJson(path, publication);
    const primaryPdf = publication.sourceReferences?.find((reference) => reference.kind === 'primary-pdf');
    if (primaryPdf?.localSource) {
      const publicPath = resolve(ROOT, 'public/assets/recht', publicationPdfFileName(publication.slug));
      await mkdir(resolve(ROOT, 'public/assets/recht'), { recursive: true });
      await copyFile(resolve(ROOT, primaryPdf.localSource), publicPath);
    }
    report.changes.push({ slug: publication.slug, action: exists ? 'updated-publication' : 'created-publication' });
  }
}

const configuredSourceFiles = new Set([
  ...Object.keys(ISSUE_CONFIG).map((issue) => issue === '59'
    ? 'OGVBl. 2026 Nr. 59.html'
    : `OGVBl. 2026 Nr. ${issue}.html`),
  ...Object.keys(NEW_PUBLICATION_CONFIG).map((key) => {
    const [publication, year, issue] = key.split('|');
    return `${publication} ${year} Nr. ${issue}.html`;
  }),
  GMBL_SOURCE_FILE,
  'Staatsverfassung.html',
]);
const strictFiles = selectedFiles.size > 0
  ? new Set(selectedFiles)
  : configuredSourceFiles;
const strictFailures = [];
if (strictMode) {
  for (const fileName of strictFiles) {
    if (fileName === 'Staatsverfassung.html' && !htmlFiles.includes(fileName)) {
      strictFailures.push(`${fileName}: konfigurierte HTML-Quelle fehlt`);
      continue;
    }
    const configuredIssue = fileName.match(/^OGVBl\.\s*2026\s*Nr\.\s*(4[6-9]|5\d)\.(?:html|md)$/iu)?.[1];
    const configuredPublicationKey = publicationIdentityFromLegacyFileName(fileName);
    if (fileName === GMBL_SOURCE_FILE && !recognizedConfiguredSources.has('gmbl-2026-14')) {
      strictFailures.push(`${fileName}: konfigurierte GMBl.-Ausgabe wurde nicht anhand ihrer internen Bundesblatt-Metadaten erkannt`);
    } else if (configuredIssue && !recognizedConfiguredSources.has(configuredIssue)) {
      strictFailures.push(`${fileName}: konfigurierte Ausgabe wurde in keiner strukturierten Quelle anhand interner Metadaten erkannt`);
    } else if (NEW_PUBLICATION_CONFIG[configuredPublicationKey] && !recognizedConfiguredSources.has(configuredPublicationKey)) {
      strictFailures.push(`${fileName}: konfigurierte Ausgabe wurde in keiner strukturierten Quelle anhand interner Metadaten erkannt`);
    } else if (selectedFiles.size > 0 && !htmlFiles.includes(fileName) && !markdownFiles.includes(fileName)) {
      strictFailures.push(`${fileName}: ausgewählte Normquelle fehlt`);
    }
  }
  for (const issue of Object.keys(ISSUE_CONFIG)) {
    if (selectedFiles.size === 0 && !recognizedConfiguredSources.has(issue)) strictFailures.push(`OGVBl. 2026 Nr. ${issue}: konfigurierte Norm wurde in keiner strukturierten Quelle erkannt`);
  }
  for (const key of Object.keys(NEW_PUBLICATION_CONFIG)) {
    if (selectedFiles.size === 0 && !recognizedConfiguredSources.has(key)) strictFailures.push(`${key.replaceAll('|', ' ')}: konfigurierte Norm wurde in keiner strukturierten Quelle erkannt`);
  }
  if (selectedFiles.size === 0 && !recognizedConfiguredSources.has('gmbl-2026-14')) {
    strictFailures.push('GMBl. 2026 Nr. 14: konfiguriertes Verwaltungsabkommen wurde nicht in der HTML-Quelle erkannt');
  }
  if (selectedFiles.size === 0 && !recognizedConfiguredSources.has('constitution')) strictFailures.push('Staatsverfassung.html: konsolidierte Verfassung wurde nicht erkannt');
  for (const audit of report.sourceAudit.filter((entry) => strictFiles.has(entry.file))) {
    for (const issue of audit.parserContractIssues ?? []) strictFailures.push(`${audit.file}: Parservertrag: ${issue}`);
    if (audit.status === 'parse-error' || audit.status === 'needs-review') {
      for (const issue of audit.issues ?? ['Quelle konnte nicht eindeutig geprüft werden']) strictFailures.push(`${audit.file}: ${issue}`);
    }
    for (const norm of audit.norms ?? []) {
      if (norm.status !== 'matches') {
        strictFailures.push(`${audit.file}: ${norm.slug ?? norm.title ?? 'erwartete Norm'}: ${norm.issues?.join('; ') || norm.status || 'Abweichung'}`);
      }
    }
  }
  for (const change of report.changes) {
    if (/^would-(?:create|update)/u.test(change.action)) {
      strictFailures.push(`${change.slug}: ${change.action}`);
    }
  }
  report.strict = { passed: strictFailures.length === 0, failures: strictFailures };
}

if (quietMode) {
  console.log(`Normquellen-Audit: ${report.recognized.length} erkannt, ${report.skipped.length} redaktionell, ${report.nonNormative.length} ohne Rechtsvorschrift, ${report.unsupported.length} nicht unterstützt, ${report.ambiguous.length} mehrdeutig${strictMode ? `, ${strictFailures.length} strikte Abweichungen` : ''}.`);
} else {
  console.log(JSON.stringify(report, null, 2));
}
if (!shouldWrite) console.error('Prüflauf: Es wurden keine Dateien geschrieben. Gezielt schreiben mit --write --file <Datei>.');
if (strictFailures.length > 0) {
  for (const failure of strictFailures) console.error(`STRICT: ${failure}`);
  process.exitCode = 1;
}
