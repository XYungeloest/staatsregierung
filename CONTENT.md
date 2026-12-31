# Content-Pflege

Diese Datei beschreibt den aktuellen kanonischen Weg, Inhalte der Website einzupflegen. Maßgeblich sind der tatsächliche Code- und Content-Stand, `README.md`, `AGENTS.md` und diese Datei. Technische Details werden in den Parsern in `packages/shared/src/lib/portal/schema.ts` und `packages/shared/src/lib/norms/schema.ts` validiert.

## Grundsatz

Öffentliche Website-Inhalte werden in der Regel dateibasiert als JSON unter `content/` gepflegt. Eine Inhaltsdatei ist immer ein JSON-Objekt, kein Markdown-Dokument und keine Liste als Wurzelwert. Textabsätze werden meist als String-Arrays gepflegt.

Das Portal wird dateibasiert gepflegt: Inhalte werden über validierte JSON-Dateien und Bilddateien unter `public/images/` bereitgestellt. Das Staatsportal liest ausschließlich `content/`; OstRecht liest zur Laufzeit die aus `content/normen` und `content/verkuendungen` projizierte Cloudflare-D1-Datenbank (eine abgeleitete Projektion, keine zweite Inhaltsquelle; siehe `docs/REVOSAX_BULK_IMPORT.md`). R2 archiviert nur unveränderte Rohquellen. Änderungen an den kanonischen Dateien werden über Branches und Pull Requests geprüft.

## Allgemeine Regeln

- Inhalte deutschsprachig mit echten Umlauten schreiben.
- Dateinamen und Slugs technisch halten: kleingeschrieben, ASCII, Ziffern und Bindestriche, zum Beispiel `wohnen-und-vergesellschaftung`.
- Bei normalen Content-Dateien muss `slug` dem Dateinamen entsprechen.
- Bei Normen muss `meta.json.slug` dem Normordner entsprechen.
- Datumswerte in JSON als `YYYY-MM-DD` schreiben, zum Beispiel `2026-04-17`.
- Öffentliche Bürgertexte sachlich, behördennah und verständlich formulieren.
- Entwicklerbegriffe wie D1, R2, Build, Repository, Fallback, Live-Override oder serverseitige Formularlogik nicht in öffentliche Seiten schreiben.
- Öffentliche Texte erläutern nicht die Umsetzung, Gestaltung oder Bereitstellung der Website. Keine
  Hinweise auf Platzhalter, technische Zustände oder beabsichtigte Designwirkung schreiben.
- Personenbezeichnungen mit Doppelpunkt gendern, zum Beispiel `Bürger:innen`, `Schüler:innen` und
  `Referent:in`. Paarformen, Sternchen, Binnen-I und Unterstriche nicht verwenden.
- Der sichtbare Hinweis zur politischen Simulation bleibt auf obere Hinweisleiste und Footer
  beschränkt. Das Impressum enthält die ausführliche rechtliche Einordnung; in normalen
  Seiteninhalten keine zusätzlichen Hinweise auf Fiktion oder Simulation ergänzen.
- Für aktuelle Übersichten gilt der zentrale redaktionelle Stichtag aus
  `packages/shared/src/config/editorial.json`. Termine davor sind
  vergangen; Stellen mit früherer Bewerbungsfrist sind abgelaufen und dürfen nicht als aktuell
  hervorgehoben werden.
- Bilder aus `public/images/...` werden in JSON mit absolutem Pfad ab `/images/...` referenziert.
- Bildfelder immer mit verständlichem Alternativtext pflegen. Bildnachweise nur angeben, wenn ein
  belastbarer Nachweis vorliegt; keine Platzhalter- oder vorläufigen Angaben veröffentlichen.
- Nach Content-Änderungen mindestens `npm run content:check` ausführen; vor Abschluss zusätzlich `npm run check` und bei größeren Änderungen `npm run build`.

## Verzeichnisübersicht

```text
content/
  dashboard/
  gesetzgebung/*.json
  freistaat/*.json
  haushalt/*.json
  haushalt/perioden.json
  haushalt/[periode]/*.json
  normen/[slug]/
    meta.json
    history.json
    versions/[versionId].json
  organisation/
    governments.json
    offices.json
    assignments.json
    snapshots/[datum].json
  portal/
    home.json
    topic-coverage.json
  presse/
    mitteilungen/*.json
    reden/*.json
    termine/*.json
  regierung/
    beteiligungen.json
    beteiligungsinventar.json   # erzeugt aus knowledge/holding-positions.json (npm run knowledge:build), nicht von Hand pflegen
    cabinet-page.json
    archiv/
      honecker-i.json
      honecker-ii.json
      erster-staatsrat.json
      delgado.json
      schmidt.json
      honecker-i/
        mitglieder/*.json
        ressorts/*.json
      honecker-ii/
        mitglieder/*.json
        ressorts/*.json
      erster-staatsrat/
        mitglieder/*.json
        ressorts/*.json
    mitglieder/*.json
  ressorts/*.json
  service/
    seiten/*.json
    stellen/*.json
  stichwortregister.json
  themen/*.json
  verkuendungen/*.json

public/data/
  kreisreform/
    manifest.json
    neue-kreise.geojson
    neue-bezirke.geojson
    alte-*.geojson
    gemeinden-zur-suche.json

apps/portal/src/data/dashboard/
  action-plan.ts       # reiner JSON-Leseadapter
  legislation.ts       # Darstellung aus content/gesetzgebung
  timeline.ts          # reiner JSON-Leseadapter

public/images/
  jobs/
  ministerien/
  presse/
  regierung/
  ui/
```

## Stichwortregister

Pfad: `content/stichwortregister.json`

Das Stichwortregister ist der redaktionelle Wortzugang zum Rechtsbestand: gebräuchliche Stichwörter
führen auf die Vorschriften, die eine Frage regeln. Es erscheint im A–Z (`/a-z/`) im Abschnitt
„Stichwortregister“, getrennt von den Abkürzungen und Kurztiteln; aus Titeln abgeleitete Schlagwörter
stehen dort nicht mehr, bleiben aber durchsuchbar. Das Register ist eine Eingabe der D1-Projektion
(`law_norm_keywords` mit `kind` = `register`); eine Änderung erneuert die Stichworteinträge, sonst
nichts.

```json
{
  "$schema": "stichwortregister/1",
  "eintraege": [
    { "stichwort": "Interflug", "normen": ["bekanntmachung-bestellung-gruendungsvorstand-interflug"] },
    { "stichwort": "Volkskammerwahl", "normen": ["volksbefragungsverordnung-2026"], "siehe": ["Volksbefragung"] }
  ]
}
```

Regeln (geprüft von `npm run content:check`):

- `stichwort` ist ein nicht leerer Text und steht im Register genau einmal; verglichen wird ohne
  Rücksicht auf Groß- und Kleinschreibung.
- `normen` nennt mindestens eine vorhandene Vorschrift unter `content/normen`; jeder Slug steht je
  Eintrag höchstens einmal.
- `siehe` verweist ausschließlich auf Stichwörter desselben Registers.

Stichwörter sind Sachbegriffe in Bürgersprache. Fundstellen, Datumsangaben, Beträge, Personennamen
und Abkürzungen gehören nicht ins Register; Abkürzungen und Kurztitel führt das A–Z ohnehin in einem
eigenen Abschnitt. Das Register wird redaktionell ausgebaut; die Seite sagt das ausdrücklich.

## Rechtsverkündungen und Fundstellen

Pfad: `content/verkuendungen/[slug].json`

Verkündungen beschreiben Ausgaben amtlicher Veröffentlichungsblätter. Sie sind das Bindeglied
zwischen Fundstelle und gespeicherter Normfassung. Die Normdateien selbst bleiben unverändert; die
Verknüpfung erfolgt über `entries[].normSlug` und `entries[].versionId`.

Eine Fassung kann zwei Fundstellen zugleich tragen, die verschieden bestimmt werden: Der
Verkündungsbezug der Vorschriftendaten ist der Verkündungseintrag, der über `versionId` auf die
Fassung verweist (die Verkündung, durch die sie entstanden ist, etwa eine Neufassung). Fassungsliste
und Seitenleiste nennen bei Folgefassungen dagegen die letzte Fundstellenklammer des Vollzitats, also
die zuletzt angewandte Änderung. Wirken Neufassung und Änderung am selben Tag, weichen beide Angaben
deshalb ab; das ist kein Datenfehler, solange der Verkündungseintrag und das Vollzitat belegt sind.
Die Stammfundstelle erscheint in den Vorschriftendaten nur zusätzlich, wenn sie nach Blattkürzel,
Jahrgang, Nummer und Seite weder der angezeigten Fundstelle noch dem Verkündungsbezug entspricht.

Pflichtfelder:

- `slug`
- `title`
- `year`
- `issue`
- `date`
- `publication`
- `entries`

Optionale Felder:

- `pdf`
- `place`
- `publisher`
- `originalIssueDesignation`
- `alternativeIssueDesignation`
- `sourceFiles`
- `sourceReferences`
- `entries[].documentDate`
- `entries[].startPage`
- `entries[].pages`
- `entries[].normSlug`
- `entries[].versionId`

Format:

```json
{
  "slug": "ogvbl-2026-16",
  "title": "Ostdeutsches Gesetz- und Verordnungsblatt 2026 Nr. 16",
  "year": 2026,
  "issue": "16",
  "date": "2026-03-23",
  "publication": "OGVBl.",
  "sourceReferences": [
    {
      "kind": "original",
      "label": "Amtliches Original-PDF der Ausgabe",
      "availability": "not-versioned"
    }
  ],
  "entries": [
    {
      "id": "beispielgesetz",
      "title": "Beispielgesetz",
      "type": "gesetz",
      "citation": "Gesetz vom 22. März 2026 (OGVBl. 2026 Nr. 16 S. 1)",
      "documentDate": "2026-03-22",
      "pages": "1-4",
      "normSlug": "beispielgesetz",
      "versionId": "2026-03-23"
    }
  ]
}
```

`date` ist das Ausgabedatum und damit das Veröffentlichungsdatum der Ausgabe.
`originalIssueDesignation` gibt ausschließlich die im Original sichtbare Ausgabenbezeichnung
wieder. Eine zusätzlich im Portal verwendete, nicht im Original stehende Bezeichnung wird getrennt
als `alternativeIssueDesignation` gespeichert. Das optionale Feld `pdf` ist einem tatsächlich
öffentlich erreichbaren Download vorbehalten; eine nur intern versionierte Kontrollquelle wird
nicht automatisch öffentlich verlinkt.
`entries[].documentDate` bezeichnet dagegen das Ausfertigungs- beziehungsweise Dokumentdatum.
Beide Werte werden getrennt gepflegt und dürfen nicht aus Bequemlichkeit gleichgesetzt werden.
`entries[].type` bezeichnet dieselbe Rechtsvorschrift wie die verknüpfte Norm und folgt deshalb
deren Normtyp (`publicationEntryTypeForNormType` in
`packages/shared/src/lib/norms/publications.ts`): Zustimmungsgesetze erscheinen als `gesetz`,
Änderungsvorschriften mit dem Typ des ändernden Rechtsakts – im Staatsanzeiger
`verwaltungsvorschrift`, sonst `gesetz` oder `verordnung` –, alle übrigen Normtypen unverändert.
`entries[].citation` enthält Normart, Dokumentdatum und die belegte Fundstelle. Die genannte
Normart muss zum Normtyp passen; amtliche Sonderformen einer Verwaltungsvorschrift (Anordnung,
Beschluss, Erlass, Organisationserlass, Dienstanordnung) und einer Förderrichtlinie (Richtlinie) bleiben
erhalten. `startPage` bezeichnet
ausschließlich eine belastbar bekannte Anfangsseite; `pages` ist vollständigen, belegten Seitenbereichen
vorbehalten. Eine Anfangsseite darf nicht als vollständiger Seitenbereich ausgegeben und bei Mantelgesetzen
nicht pauschal auf eingeführte Stammnormen übertragen werden; der Importer vergibt den Bereich der
ganzen Ausgabe nur der Mantelvorschrift, eine eingeführte Stammnorm erhält `pages` nur aus dem belegten
`pages`-Feld ihres Konfigurationseintrags. Auch im verknüpften Normdatensatz bleibt das vollständige Normzitat erhalten, zum Beispiel
`Förderrichtlinie vom 6. März 2026 (StAnzO. 2026 Nr. 4)`.

Normmetadaten trennen das erlassende Organ (`enactingBody`) vom fachlich zuständigen Geschäftsbereich
(`responsibleMinistry`). Das frühere Sammelfeld `ministry` ist in Normmetadaten nicht mehr zulässig.
Das Titelmodell trennt drei Bezeichnungen: `title` ist der amtliche Langtitel, `shortTitle` die
echte Kurzbezeichnung und `abbr` die echte Abkürzung. `shortTitle` und `abbr` sind optional und
entfallen, wenn es sie nicht gibt; sie wiederholen weder den Titel noch einander. Abkürzungsartige
Bezeichnungen der Quelle („Änd. OstSFG“, „1. ÄndVO …“, reine Kürzelformen) sind kein Kurztitel und
werden als Stichwort in `keywords` geführt. Eine Abkürzung ist höchstens 20 Zeichen lang oder,
zusammengeschrieben, höchstens 30 Zeichen; sie enthält keinen Zeilenumbruch und ist keine aus dem
Titel gebildete Initialenfolge. `abbr` darf ausschließlich aus einer Primärquelle übernommen werden.
Redaktionelle Kurztitel werden über `shortTitleSource: "editorial"` kenntlich gemacht; ohne
`shortTitle` entfällt auch dieses Feld. Die gemeinsamen Regeln stehen in
`scripts/lib/norm-title-rules.mjs` und werden von Import, Materialisierung und `content:check` genutzt.
Schlagwörter (`keywords`) sind Zweitbezeichnungen und Nutzerbegriffe. Ein Titelbestandteil ab fünf
Zeichen ist kein Schlagwort: Titel und Kurzbezeichnung stehen im Volltextindex als eigene Spalten.
`content:check` weist ein solches Schlagwort zurück; übernommene Vorschriften bleiben ausgenommen,
weil dort die amtliche Bezeichnung der REVOSax-Trefferliste im Langtitel in Klammern wiederkehrt.
Schlagwörter eigener Vorschriften tragen außerdem keine Spuren früherer Erzeuger: keine Bruchstücke
der Kennung (ein Glied des Slugs ist in jeder Schreibung nur zulässig, wenn es in Titel oder
Normtext steht), keine Funktionswörter oder Zahlen aus dem Titel, keine Bruchstücke von
Wortverbindungen, keine im Text nicht belegten Initialenfolgen des Titels und keine Themenwörter
ohne Bezug im Normtext. Ein Themenwort gilt als belegt, wenn es gebeugt, als Anfang eines
Kompositums oder ab acht Zeichen als Glied im Wortinneren in Titel oder Normtext steht. Die Regel
(`generatedKeywordProblem` in `scripts/lib/norm-title-rules.mjs`) nutzen `content:check`, der
Importer beim Zusammenführen und `scripts/migrate-own-norm-keywords.mjs`.

Öffentlich gilt überall derselbe Titelblock (`getNormTitleBlock`): Überschrift ist die
Kurzbezeichnung, sonst der Titel; der Langtitel steht darunter, wenn er von der Überschrift abweicht;
die Abkürzung steht daneben, wenn sie sich von der Überschrift unterscheidet.

`summary` ist eine redaktionelle Kurzbeschreibung. Ist sie nur eine aus Typ und Titel gebildete
Formel des Massenimports, trägt sie `summarySource: "derived"`; solche Zusammenfassungen werden
öffentlich nicht ausgespielt und nicht als Suchtext indexiert. Ohne Kennzeichnung gilt eine
Zusammenfassung als redaktionell. Formeln ohne REVOSax-Herkunft sind unzulässig; eigene Vorschriften
brauchen eine echte Kurzbeschreibung. Als Formel gilt auch eine Kurzfassung, die nur den eigenen
Titel oder die eigene Kurzbezeichnung in „…“ zitiert (`isOwnTitleQuotingSummary`); Platzhalterformeln
ohne Inhaltsaussage (`isPlaceholderSummary`) sind für keine Vorschrift zulässig. `content:check`
weist beide zurück. Eine gepflegte Kurzfassung, die keine Formel ist, bleibt bei jedem Reimport
erhalten.

Verwaltungsabkommen werden als eigener Normtyp `verwaltungsabkommen` geführt und nicht als
Staatsvertrag oder Verwaltungsvorschrift klassifiziert. Vertragspartner, Unterzeichner,
Abschlussort, Rechtsgrundlagen und quellentreue Abweichungen stehen in `agreementDetails`.
Ein modelliertes Wirksamkeitsdatum darf einen fehlenden ausdrücklichen Inkrafttretenssatz nicht
verdecken; der Quellenhinweis wird zusätzlich in `dateNote` und `versions[].sourceNotes` geführt.

Bei HTML-migrierten Normen dokumentiert `meta.json` dieselbe strukturtragende Datei zusätzlich in
`sourceReferences`. Verkündungsdatensatz und Normmetadaten müssen dabei auf denselben `.html`-Pfad
zeigen; die Content-QA prüft diese Beziehung. Nur bei einer Altquelle ohne zuordenbare HTML-Ausgabe
darf stattdessen `legacy-markdown-transcription` mit einem `.md`-Pfad verwendet werden. Auch dann
müssen Verkündungsdatensatz und Normmetadaten dieselbe strukturtragende Datei nennen.
Eine parallel bereitgestellte Markdown-Transkription wird bei vollständigem HTML als
`supplementary-markdown-transcription` dokumentiert und bleibt gegenüber HTML und amtlicher
PDF-Kontrolle nachrangig.

`sourceFiles` und `sourceReferences[].localSource` dürfen ausschließlich relative Pfade zu
tatsächlich versionierten Dateien enthalten. Externe Quellen verwenden eine HTTPS-URL und
`availability: "external"`. Lokal redaktionell geprüfte, aber nicht mitversionierte Originale
werden mit `availability: "not-versioned"` dokumentiert; ein scheinbarer lokaler Pfad ist dann
unzulässig. Soweit amtliche PDFs unter `Gesetze/` versioniert sind, dienen sie der visuellen
Gegenprüfung, werden aber nicht als strukturtragende Importquelle behandelt. Diese Gegenprüfung
umfasst insbesondere Gliederungstiefe, Einrückung, Nummerierungs- und Fortsetzungsfolgen, zitierte
Neufassungen, Tabellenkopf- und Zellenstruktur sowie die Zuordnung von Anlagen. Mehrdeutige
Abweichungen werden weder sprachlich noch strukturell still harmonisiert.
Bei binären Prüfquellen dokumentiert `sourceReferences` zusätzlich Medientyp, SHA-256, PDF-
Seitenzahl, Prüfdatum, Quellenrolle und die zugehörige abgeleitete Transkription. `structure-bearing`
kennzeichnet die strukturtragende Textquelle; `visual-control` die maßgebliche visuelle
Gegenprüfung. Stimmen beide nicht überein, hat die Primärquelle Vorrang und die Abweichung wird in
`CONTENT_GAPS.md` festgehalten.

Erlaubte Eintragstypen:

```text
gesetz
verordnung
verwaltungsvorschrift
foerderrichtlinie
allgemeinverfuegung
bekanntmachung
berichtigung
staatsvertrag
verwaltungsabkommen
sonstiges
```

`entries[].normSlug` muss auf eine Norm unter `content/normen/` verweisen. Wenn `versionId`
gesetzt ist, muss diese Fassung unter `content/normen/[slug]/versions/[versionId].json`
vorhanden sein.

Nicht jede Veröffentlichung eines Verkündungsblattes ist eine Rechtsvorschrift. Ein Bericht eines
Verfassungsorgans oder eine vergleichbare nichtnormative Veröffentlichung wird als Eintragstyp
`sonstiges` ohne `normSlug` geführt; ein Normtyp wird dafür nicht erfunden und kein Normdatensatz
angelegt. Eine Bekanntmachung, die nur als PDF vorliegt, wird als `bekanntmachung` ohne `normSlug`
geführt; das PDF ist dann die strukturtragende Quelle (`primary-pdf` mit `structure-bearing`). Fundstelle, Dokumentdatum und Seitenbereich werden wie bei jedem anderen Eintrag gepflegt.
Der Normimporter erkennt eine Ausgabe ohne Rechtsvorschrift als solche und lässt sie unberührt; sie
erscheint im Quellenaudit als „ohne Rechtsvorschrift“ und nicht als mehrdeutige Quelle.

## Normale JSON-Inhalte

Die folgenden Content-Typen liegen jeweils als einzelne JSON-Datei. Pflichtfelder sind die Felder, die der Parser erwartet. Optionale Felder sind gekennzeichnet.

### Hinweise auf der Startseite

Die Redaktion pflegt die Hinweise in `content/portal/home.json` unter `importantItems`.
`validFrom` und `validUntil` schließen den angegebenen Kalendertag ein und beziehen sich auf
den redaktionellen Stichtag. `enabled: false` blendet einen Hinweis aus. Ein `governmentSlug`
bindet ihn an die amtierende Regierung. Mit `replaces` und der ID eines regulären Hinweises
lässt sich ein freigegebener Ersatz hinterlegen. Er erscheint, sobald der reguläre Hinweis
entfällt und der Ersatz selbst gültig ist. Die höhere `priority` (0 bis 100, standardmäßig 0)
hat Vorrang. Bei Gleichstand gilt die redaktionelle Reihenfolge. Fehlt ein gültiger Ersatz,
entfällt der Hinweis. Themenhervorhebungen folgen weiter ihrem eigenen Zeitraum.

### Themenseiten

Pfad: `content/themen/[slug].json`

Themenseiten sind die fachlichen Portalseiten zu politischen Schwerpunkten. Sie verknüpfen Ressorts,
Rechtsgrundlagen und – soweit vorhanden – Wissenshub-Projekte. Der fachliche Status und die
redaktionelle Priorisierung bleiben getrennte Angaben: `status` beschreibt das Vorhaben,
`priority`, `featured` und der Hervorhebungszeitraum steuern nur seine Auffindbarkeit.

Pflichtfelder:

- `slug`
- `title`
- `teaser`
- `status`
- `cluster`
- `priority`
- `featured`
- `updatedAt`
- `beschlossen`
- `umgesetzt`
- `naechsteSchritte`
- `rechtsgrundlagen`
- `faq`
- `federfuehrendesRessort`
- `knowledgeProjectRefs`

Optionale Felder:

- `pageType` und bei Fachanwendungen `application`
- `geltendesRecht`
- `impacts`
- `hero`
- `mitzeichnungsressorts`
- `highlightFrom`
- `highlightUntil`
- `relatedTopicSlugs`
- `keyDates`
- `modules`
- `legalGroups` und `rechtsgrundlagen[].group` für fachlich gegliederte Dossiers
- `reportedEvents` für bereits eingetretene, datierte Ereignisse

`cluster` ordnet jedes Thema genau einem Bereich zu. Erlaubt sind `staat-demokratie`,
`bildung-gesellschaft`, `wirtschaft-arbeit`, `infrastruktur-wohnen`, `umwelt-versorgung` und
`nachbarschaft-europa`. `priority` liegt zwischen 0 und 100. `featured` kennzeichnet einen
dauerhaften Schwerpunkt. Ein Thema wird im Zeitraum von `highlightFrom` bis einschließlich
`highlightUntil` im Bereich „Aktuell“ der Themenübersicht und auf der Startseite hervorgehoben.
Fehlt `highlightUntil`, bleibt die Hervorhebung offen; das ist nur für tatsächlich dauerhaft
aktuelle Vorhaben sinnvoll. `updatedAt` ist ein fachliches Redaktionsdatum, kein Build-Zeitpunkt.
„Reformdossiers“ führt alle Dossiers und „Alle Themen“ den gesamten Themenbestand. Ein aktuell
hervorgehobenes Dossier bleibt in beiden Verzeichnissen auffindbar.

Berichtet ein Thema von einer bereits veröffentlichten Entscheidung oder einem Kampagnenergebnis,
verweist `reportedEvents` mit `kind` und `slug` auf den Beleg. `publication` liest das Ausgabedatum
der Verkündung, `press` das Datum der Mitteilung und `campaign-result` das Veröffentlichungsdatum
des freigegebenen Ergebnisses. `norm-effective` belegt den berichteten (auch teilweisen)
Geltungsbeginn mit `effectiveDate` einer aufgeführten Norm. `npm run content:check` meldet fehlende Belege und ein `updatedAt`
vor dem berichteten Ereignis. Angekündigte Maßnahmen und ihr künftiger Geltungsbeginn gehören in
`naechsteSchritte` oder `keyDates`.

**Seitentyp und Gliederung.** `compact` (auch bei fehlendem `pageType`) eignet sich für
abgegrenzte Fragen wie den Kulturpass. `dossier` bündelt mehrere Teilvorhaben mit
Inhaltsnavigation und passenden Fachmodulen. Im Wirtschaftsdossier führen diese etwa zu
Handel, Industrie, Rohstoffen und öffentlicher Mobilität. `application` verweist auf ein
vorhandenes Werkzeug. `application: "territory"`, `"budget"` oder `"holdings"` wählt dafür
Gebietssuche, Haushalt oder Beteiligungsnavigator. Die Daten der Anwendung bleiben an ihrem
Fachort. Der Einstieg nennt zuerst das Werkzeug, die wichtigste Entscheidung und die belegten
Auswirkungen. Im aufklappbaren Hintergrund bleiben Zuständigkeiten und weitere Bezüge erreichbar.

In umfangreichen Dossiers erhält jede Rechtsgrundlage genau eine redaktionell gewählte
`group`. Der Wert verweist auf die `id` eines Fachmoduls oder auf eine eigene Gruppe in
`legalGroups` mit `id` und `title`. Das Fachmodul verlinkt seine Quellengruppe unter
`#recht-<id>`. Die stabilen IDs bleiben bei Titeländerungen erhalten. Normstatus und
Fundstellen stammen aus den vorhandenen Norm- und Verkündungsverweisen. Ohne Gliederung
erscheint die kompakte Quellenliste.

**Beschluss, Recht und Vollzug.** `beschlossen` nennt Entscheidungen, `geltendesRecht` die
bereits wirksamen Bestimmungen und `umgesetzt` den durch Quellen belegten Vollzug. Ein leeres
Array lässt den Abschnitt entfallen. Bei älteren Datensätzen ohne `geltendesRecht` erscheint
`umgesetzt` unter der gemeinsamen Überschrift „Rechtslage und Praxis“. `naechsteSchritte`
enthält belegte künftige Schritte. In `impacts` erhält eine konkrete Auswirkung einen
verständlichen Satz und den `normSlug` einer auf derselben Seite aufgeführten Rechtsgrundlage.
Geltungsbeginn, anspruchsberechtigte Gruppe und Einschränkungen gehören zur Auskunft.

Die belegte Aussage bestimmt den Wert von `status`.

| Aussage | Werte |
| --- | --- |
| Politische Absicht oder Vorbereitung | `geplant`, `angekuendigt`, `in-vorbereitung` |
| Entwurf oder parlamentarisches Verfahren | `entwurf`, `entwurf-vorgelegt`, `im-gesetzgebungsverfahren` |
| Entscheidung, Veröffentlichung oder Wirksamkeit | `beschlossen`, `verkuendet`, `in-kraft` |
| Praktische Durchführung | `in-umsetzung`, `im-vollzug`, `umgesetzt` |
| Ende eines Vorhabens | `abgeschlossen`, `aufgehoben`, `eingestellt` |

Für ein gesetzlich errichtetes Unternehmen kann „Rechtsrahmen in Kraft“ bereits belegt sein.
Der Beginn des Geschäftsbetriebs benötigt einen eigenen Nachweis. Unterschiedliche Stände von
Teilmaßnahmen werden im jeweiligen Fachabschnitt erläutert.

Format:

```json
{
  "slug": "beispielthema",
  "title": "Beispielthema",
  "pageType": "compact",
  "teaser": "Kurzer Einstiegstext für Übersichten.",
  "status": "in-umsetzung",
  "cluster": "infrastruktur-wohnen",
  "priority": 80,
  "featured": true,
  "highlightFrom": "2026-08-01",
  "highlightUntil": "2026-08-31",
  "updatedAt": "2026-08-09",
  "hero": "Ein längerer Einstieg für die Detailseite.",
  "beschlossen": ["Beschlossener Punkt."],
  "geltendesRecht": ["Bereits wirksame Regelung."],
  "umgesetzt": ["Belegte praktische Maßnahme."],
  "impacts": [{ "text": "Auswirkung für die betroffene Gruppe.", "normSlug": "slug-der-norm" }],
  "naechsteSchritte": ["Nächster Schritt."],
  "rechtsgrundlagen": [
    {
      "label": "Anzeigename der Norm",
      "normSlug": "slug-der-norm"
    }
  ],
  "faq": [
    {
      "question": "Frage?",
      "answer": "Antwort."
    }
  ],
  "federfuehrendesRessort": "slug-des-ressorts",
  "mitzeichnungsressorts": ["weiteres-ressort"],
  "relatedTopicSlugs": ["verwandtes-thema"],
  "keyDates": [
    {
      "date": "2026-08-22",
      "label": "Nächster fachlicher Termin",
      "kind": "deadline"
    }
  ],
  "modules": [],
  "knowledgeProjectRefs": ["project-beispiel"]
}
```

`federfuehrendesRessort` und `mitzeichnungsressorts` verweisen auf Slugs in `content/ressorts/`. `rechtsgrundlagen[].normSlug` verweist auf einen Norm-Slug unter `content/normen/`. Ist die Grundlage keine Norm, sondern eine sonstige amtliche Veröffentlichung – etwa ein Bericht eines Verfassungsorgans –, nennt `rechtsgrundlagen[].publicationSlug` stattdessen die Ausgabe unter `content/verkuendungen/`; bei einer Norm wird die Ausgabe weiterhin aus dem Verkündungsdatensatz abgeleitet.
`keyDates` speichert belegte fachliche Termine. Ein Einzeltermin kann über `target` zum
zugehörigen Modul führen. Für einen Zeitraum mit `endDate` gilt die eindeutige `moduleId`.
`modules` erlaubt die Typen `questions`, `timeline`, `facts`, `comparison` und `funding`.

Ein Fördermodul verknüpft jedes Programm über `normSlug` mit einer Rechtsgrundlage derselben Gruppe.
Beginn und Ende folgen aus der Norm. `deadline` enthält Monat und Tag (MM-TT). Für `release`
gilt die feste Obergrenze, für `annual-call` der spätere Termin aus regulärer Frist und sechs
Wochen nach dem Aufruf. In `notices` je Programm und Förderjahr nur eine tatsächlich
veröffentlichte Mittelfreigabe bzw. einen verbindlichen Jahresaufruf mit `year`, `published`
und dem belegenden Portalpfad `href` eintragen. Ohne Beleg bleibt das Verfahren geschlossen.

Projekt- und Gegenwartsstände des Wissenshubs werden in
`content/portal/topic-coverage.json` redaktionell öffentlichen Themen oder anderen Portalwegen
zugeordnet. Neue Wissenshub-IDs müssen dort eingeordnet werden; eine Ausnahme ohne eigene
Oberfläche benötigt eine Begründung. Dasselbe Register enthält unter `discoverability` die
zentrale Mindestzahl laufender Hervorhebungen und – nur für einen ausdrücklich datierten
redaktionellen Zeitraum – das führende aktuelle Thema. Dadurch muss eine zeitkritische
Priorisierung weder in der Startseite noch in der Themenübersicht doppelt gepflegt werden. Vor dem
Fortschreiben des redaktionellen Stichtags ist ein ausgelaufener Zeitraum durch eine neue belegte
Hervorhebung oder eine redaktionell beschlossene Nachfolge zu ersetzen.

### Regierungsorganisation

Pfade:

```text
content/organisation/governments.json
content/organisation/offices.json
content/organisation/assignments.json
```

Diese drei Dateien sind die einzige öffentliche Quelle für Regierungschef, Stellvertretung,
Mitgliedschaft, aktuelle Ämter, Ressortleitungen und Mitgliederzahl. Eine Zuordnung enthält
mindestens Person, Amt, Regierung, Gültigkeitsintervall und – bei einer Ressortleitung – den
Ressort-Slug. Mehrere gleichzeitige Zuordnungen sind zulässig.

```json
{
  "id": "2026-07-21-max-peterson-wirtschaft",
  "personSlug": "max-peterson",
  "officeSlug": "staatsratsmitglied",
  "ministrySlug": "wirtschaft-arbeitsmarkt-und-beschaeftigung",
  "governmentSlug": "erster-staatsrat",
  "title": "Staatsrat für Wirtschaft und Arbeit",
  "leadershipLabel": "Staatsrat",
  "validFrom": "2026-07-21",
  "validTo": "2026-09-06",
  "sortOrder": 11,
  "sourceRefs": [
    "Übergang zum ersten Staatsrat am 21. Juli 2026"
  ],
  "historicalMinistryLabel": "Staatssekretariat für Wirtschaft und Arbeit"
}
```

Kabinettsänderungen werden atomar mit der Funktion `applyCabinetReshuffle` in
`packages/shared/src/lib/portal/organization.ts` durchgeführt. Sie beendet die bisherige
Leitung, legt die neue Zuordnung an, prüft alle Invarianten und liefert Diff, Dateien und Routen.
`content/organisation/snapshots/` enthält ausdrücklich datierte Test-Snapshots und ist keine zweite
öffentliche Datenquelle.

### Ressorts

Pfad: `content/ressorts/[slug].json`

Die Profile beschreiben die Staatssekretariate und das unmittelbar unterstellte Büro des
Staatspräsidenten. Der historische Slug `staatskanzlei` erhält die Adresse des Büros.
Die Leitung und die Zuordnung zum Geschäftsbereich folgen aus `content/organisation/`.

Ein Profil enthält `slug`, `name`, `kurzname`, `teaser`, `aufgaben`, `kontakt`, `bild`, `themen`
und `verknuepfteLinks`. Zu jedem Foto gehören ein Alternativtext und ein Eintrag im
[Nachweisverzeichnis](#bilder-und-medien). Die Profilseite liest die Motivbeschreibung und
den Nachweis aus diesem Verzeichnis. Ein alter Freitext in `bildnachweis` reicht dafür nicht.

In `normSlugs` die passenden Rechtsgrundlagen gezielt auswählen. Unter `suchbegriffe` können
auch frühere Behördennamen stehen, wenn das Ressort das jeweilige Fachgebiet heute betreut.
Für „Behörde finden“ ordnet `content/portal/behoerden.json` jedem Ressortslug ein Anliegen zu.
Die Reihenfolge gilt auch für die Auswahl der Startseite. Direkte Auskünfte kommen aus den
`verknuepfteLinks` der Fachprofile, die politische Leitung aus `content/organisation/`.

Beispiel für das Büro des Staatspräsidenten

```json
{
  "slug": "staatskanzlei",
  "name": "Büro des Staatspräsidenten",
  "kurzname": "Büro des Staatspräsidenten",
  "teaser": "Das Büro bereitet die Sitzungen des Staatsrates vor.",
  "aufgaben": ["Das Büro stimmt die Beiträge der Fachbehörden ab."],
  "kontakt": {
    "name": "Büro des Staatspräsidenten",
    "email": "staatspraesident@freistaat-ostdeutschland.de",
    "referat": "Bürger- und Staatsratsreferat"
  },
  "bild": "/images/presse/regierung.jpg",
  "bildAlt": "Luftbild des Gebäudes an der Archivstraße mit roten Dächern und Innenhöfen am Elbufer.",
  "suchbegriffe": ["Staatskanzlei", "Protokoll"],
  "normSlugs": ["organisationserlass-09-2026"],
  "themen": ["Regierungskoordination"],
  "verknuepfteLinks": [
    {
      "label": "Zum Staatsrat",
      "href": "/staatsregierung/"
    }
  ]
}
```

### Regierungsmitglieder

Pfad: `content/regierung/mitglieder/[slug].json`

Personendateien enthalten Biografie, Kontakt, Bild und Darstellungsangaben. Sortierung, aktueller
Status, Ämter, Ressorts und Mitgliedschaft werden aus dem Organisationsmodell abgeleitet. Emma
Müller erscheint als Chefin des Büros des Staatspräsidenten. Sie gehört dem Staatsrat nicht an.
Mehrere gleichzeitige Ämter werden ohne Freitextduplikate unterstützt.

Pflichtfelder:

- `slug`
- `name`
- `kurzbiografie`
- `langbiografie`
- `bild`
- `bildnachweis`

Optionale Felder:

- `bildAlt`
- `kontakt`
- `zitat`
- `party`

Format:

```json
{
  "slug": "max-mustermann",
  "name": "Max Mustermann",
  "kurzbiografie": "Kurze Zusammenfassung.",
  "langbiografie": ["Absatz eins.", "Absatz zwei."],
  "bild": "/images/regierung/max-mustermann.jpg",
  "bildAlt": "Porträt von Max Mustermann",
  "bildnachweis": "<geprüfte Urheberschaft und Nutzungsbedingungen des Porträts>",
  "kontakt": {
    "email": "max.mustermann@example.test",
    "telefon": "+49 351 100-0000"
  },
  "zitat": "Optionales Zitat."
}
```

### Archivierte Kabinette

Pfade:

```text
content/regierung/archiv/[slug].json
content/regierung/archiv/[slug]/mitglieder/[person].json
content/regierung/archiv/[slug]/ressorts/[ressort].json
```

Der `slug` ist zugleich Dateiname, Verzeichnisname und letzter Bestandteil der Adresse unter
`/staatsregierung/fruehere-kabinette/`. Übersicht, Detailseite, Routeninventar, Sitemap und
Suchindex entstehen aus dem Verzeichnis; eine Detailseite gibt es genau dann, wenn ein
`mitglieder/`-Verzeichnis vorliegt. Ein Archivstand ohne Mitgliederliste erscheint als Karte ohne
Verweis.

Archivierte Kabinette dokumentieren abgeschlossene Regierungsstände. Sie sind inhaltlich eigenständige Archivstände und werden nicht automatisch aus dem aktuellen Kabinett abgeleitet. Änderungen am aktuellen Kabinett müssen deshalb nicht rückwirkend in Archivdateien übernommen werden.

Die Datei `[slug].json` beschreibt den Archivstand als Ganzes.

Pflichtfelder:

- `slug`
- `title`
- `cabinetName`
- `formedOn`
- `endedOn`
- `coalition`
- `headOfGovernment`
- `deputyHead`
- `summary`

Die Archiv-Mitglieder verwenden grundsätzlich dieselben Felder wie aktuelle Regierungsmitglieder. Die Archiv-Ressorts verwenden grundsätzlich dieselben Felder wie aktuelle Ressorts. Sichtbar ausgewertet werden auf der Archivseite derzeit insbesondere Name, Amt, Ressort, Reihenfolge, Ressortname, Kurzname und Leitung.

Archivdateien dürfen frühere Ressortzuschnitte, frühere Amtsbezeichnungen und geschäftsführende Zuständigkeiten enthalten. Sie müssen aber weiterhin gültige Slugs, erreichbare Bildpfade und sachliche Archivtexte verwenden.

### Beteiligungen und öffentliche Träger

Pfad: `content/regierung/beteiligungen.json`

Die Datei speist die Seite `/staatsregierung/beteiligungen/`. Sie beschreibt den zum
Übernahmestichtag geerbten Bestand an Beteiligungen und öffentlichen Trägern, die seither durch
ostdeutsches Recht errichteten, zusammengeführten oder aufgelösten Rechtsträger sowie das, was noch
nicht als vollzogen belegt ist. `parseBeteiligungsUebersicht` in
`packages/shared/src/lib/portal/schema.ts` prüft beim Laden Struktur, Slug- und Datumsformat.
Unbekannte Quoten werden nicht geschätzt; eine politische Vereinbarung wird nicht mit einem
Eigentumsübergang gleichgesetzt.

Pflichtfelder:

- `slug`, `title`, `lead`
- `asOf` (fachliches Redaktionsdatum), `inheritanceDate` (Übernahmestichtag)
- `facts`: Liste aus `label`, `value`, optional `note`
- `introduction`: Liste von Absätzen
- `sections`: je `id`, `title`, `intro`, `items`; ein Eintrag hat `title`, `text` und optional
  `label`, `note`, `normSlug` und `dataKey`. `dataKey` verbindet den Eintrag mit einer gemeinsamen
  Position des Beteiligungsinventars.
- `changes`: je `date`, `label`, `title`, `text`, optional `note`, `normSlug`
- `continuingTitle`, `continuingIntro`, `continuingItems`
- `unresolvedTitle`, `unresolvedIntro`, `unresolvedItems`
- `sourceNote`
- `relatedNorms`: je `label`, `normSlug`

Redaktionelle Pflichten, die die Content-QA nicht automatisch prüft und die vor dem Commit von Hand
abgeglichen werden:

- Jeder `normSlug` zeigt auf eine vorhandene Norm unter `content/normen/`.
- `asOf` und jedes Datum in `changes` liegen nicht nach dem redaktionellen Stichtag.
- Als geschehen wird nur aufgenommen, was belegt ist. Nicht belegte Quoten oder noch nicht
  nachgewiesene Vollzugsschritte gehören in `unresolvedItems`, nicht in `facts` oder `changes`.
- Handgeschriebene Zählwerte in `facts` werden bei neuen Trägern nachgezogen.

Das Beteiligungsinventar `content/regierung/beteiligungsinventar.json` erzeugt
`npm run holdings:build` (auch Teil von `npm run knowledge:build`) aus
`knowledge/holding-positions.json`. Es wird nicht von Hand gepflegt. `npm run holdings:check`
vergleicht es zu Beginn von `npm run content:check` byteweise.

### Pressemitteilungen

Pfad: `content/presse/mitteilungen/[slug].json`

Eine Meldung braucht `slug`, `title`, `date`, `ressort`, `teaser`, `image`, `imageAlt`, `tags`,
`body` und `isFeatured`. Den Bildzusammenhang im Pflichtfeld `imageCaption` ergänzen. Für Fotos gilt das
[Nachweisverzeichnis](#bilder-und-medien). Die Darstellungsform steht in `format`, der zugehörige
Termin in `eventSlug`. `links` führt mit `label` und `href` zur konkreten Auskunft, auch zum
benannten Abschnitt eines Dossiers. Für weitere Bezüge dienen `relatedTopicSlugs`,
`relatedNormSlugs` und `relatedPressSlugs`.

Für einen Ortsbericht nennt `reportingLocation` den Ort des Geschehens. Das Foto kann an einem
anderen Ort entstanden sein. Das ist in der Bildunterschrift offenzulegen. `selectPress` in
`packages/shared/src/lib/portal/press.ts` berücksichtigt den Erscheinungstag und die 13 Folgetage.
Über dem Archiv stehen bis zu zwei mit `isFeatured` ausgewählte Meldungen. „Vor Ort im Freistaat“
zeigt den jüngsten markierten Ortsbericht mit Pressefoto, ersatzweise den jüngsten geeigneten im
selben Fenster. Bei gleichem Datum entscheidet der Slug aufsteigend. Ohne Ortsbericht bleibt der
Platz den Reformthemen. Archiv, Presseübersicht und RSS folgen dem Veröffentlichungsdatum.

`npm run redaktion:check` liest den Stand am Projektstichtag. Vor einer Fortschreibung vergleicht
`npm run redaktion:check -- --as-of 2027-02-13` die Auswahl für ein frei gewähltes Datum.
Beide Aufrufe arbeiten lokal und schreiben nichts. Fristen, Hinweise, Themen und die Nachfolge für
Presse und Karriere durchgehen. Bei Schlüsseldaten auf Zukunftsformulierungen achten. Bei Terminen
der letzten 60 Tage ohne Bericht erst die Durchführung klären. Hinweise sind Prüfaufträge.
Für die verbindlichen Datenprüfungen bleibt `npm run content:check` maßgeblich.

Die Fragen unter „Politik & Vorhaben“ stehen in `content/portal/themenfragen.json`. Jeder Eintrag
verweist über den Themenschlüssel und `section` auf die ID eines Fachabschnitts. Die Portalsuche verwendet für gezielte
Fragen denselben Abschnitt. Optionale `keywords` ergänzen Suchbegriffe, `excerpt` erläutert das
Ziel. Unter `additionalSections` können im selben Format weitere Suchziele stehen. Der erste
Eintrag bleibt der Einstieg in der Themenübersicht. Ohne `excerpt` übernimmt die Suche die
Einleitung des Abschnitts. Einzelne Stichwörter führen direkt zum Abschnitt, Wortgruppen grenzen eine Frage ein.
Für `impacts` heißt das Sprungziel `auswirkungen`. Hier kann eine kurze Überschrift in `label` die belegte Auskunft gliedern.

Format:

```json
{
  "slug": "beispielmeldung",
  "title": "Titel der Pressemitteilung",
  "date": "2026-12-09",
  "ressort": "Büro des Staatspräsidenten",
  "teaser": "Kurzer Vorspann.",
  "image": "/images/presse/elbe.jpg",
  "imageAlt": "Die Kuppel des Regierungsgebäudes über der Elbe.",
  "imageCaption": "Der Staatsrat und das Büro des Staatspräsidenten haben ihren Sitz in Dresden. Archivbild.",
  "tags": ["Tag"],
  "body": ["Absatz eins.", "Absatz zwei."],
  "isFeatured": false,
  "relatedTopicSlugs": ["themen-slug"],
  "relatedNormSlugs": ["norm-slug"],
  "relatedPressSlugs": ["andere-pressemitteilung"]
}
```

### Reden

Pfad: `content/presse/reden/[slug].json`

Pflichtfelder:

- `slug`
- `title`
- `date`
- `sprecher`
- `teaser`
- `body`

Format:

```json
{
  "slug": "beispielrede",
  "title": "Titel der Rede",
  "date": "2026-04-17",
  "sprecher": "Dr. Karl Honecker",
  "teaser": "Kurzer Vorspann.",
  "body": ["Absatz eins.", "Absatz zwei."]
}
```

### Termine

Pfad: `content/presse/termine/[slug].json`

Über `relatedNormSlugs` lassen sich die Rechtsgrundlagen eines Termins verknüpfen. Die
Terminseite zeigt die Fundstelle und verlinkt auf die jeweilige Vorschrift in OstRecht.

Pflichtfelder:

- `slug`
- `title`
- `date`
- `location`
- `teaser`
- `body`

Format:

```json
{
  "slug": "beispieltermin",
  "title": "Titel des Termins",
  "date": "2026-04-17",
  "location": "Dresden",
  "teaser": "Kurzer Vorspann.",
  "body": ["Absatz eins.", "Absatz zwei."]
}
```

Öffentliche Übersichten teilen Termine über `packages/shared/src/lib/portal/dates.ts` in künftige und vergangene
Einträge. Nur Termine am oder nach dem redaktionellen Stichtag erscheinen unter „Nächste Termine“.
Vergangene Einträge bleiben im Archiv sichtbar.

### Stellenangebote

Im Archiv dürfen die trockenen Pointen und die damaligen Amtsbezeichnungen bleiben. Der Witz
trifft die Arbeitsabläufe, nie Betroffene. Frei erzählte Szenen in Anzeigen werden unter
`stellen` in `content/portal/redaktionelle-anlaesse.json` erfasst. Eine bearbeitete
Archivfassung behält das Ausschreibungsdatum und die zuletzt belegte Frist.

Pfad: `content/service/stellen/[slug].json`

Pflichtfelder:

- `slug`
- `title`
- `ressort`
- `standort`
- `arbeitsbereich`
- `datePosted`
- `applicationDeadline`
- `employmentType`
- `teaser`
- `body`

Optionale Felder:

- `payGrade`
- `arbeitgeber`, falls die ausschreibende Stelle vom Kontaktressort abweicht, sowie `suchbegriffe` und `links`
- `bewerbung` für die konkrete Aufgabe oder das Stichwort zur Bewerbung. Dieser Absatz und die Kontaktaufforderung entfallen im Archiv.
- `contact`
- `image` mit `imageAlt` und Eintrag im [Nachweisverzeichnis](#bilder-und-medien)

Format:

```json
{
  "slug": "beispielstelle",
  "title": "Sachbearbeitung Beispiel",
  "ressort": "Staatsministerium Beispiel",
  "standort": "Dresden",
  "arbeitsbereich": "Referat Beispiel",
  "datePosted": "2026-04-17",
  "applicationDeadline": "2026-05-17",
  "employmentType": "Vollzeit",
  "payGrade": "E 11 TV-L",
  "teaser": "Kurzer Vorspann.",
  "body": ["Absatz eins.", "Absatz zwei."],
  "contact": {
    "name": "Personalreferat",
    "email": "karriere@example.test",
    "telefon": "+49 351 100-0000"
  },
  "image": "/images/presse/treppe.jpg",
  "imageAlt": "Treppenabsatz im Dresdner Regierungsgebäude."
}
```

Eine Stelle ist vom Tag der Veröffentlichung bis einschließlich Bewerbungsfrist offen
(`datePosted <= referenceDate <= applicationDeadline`). `jobStatus` gilt für alle Zugänge.
Vor Veröffentlichung entstehen weder Detailseite noch Eintrag in Suche oder Sitemap. Danach
bleibt eine abgelaufene Anzeige ohne Bewerbungsaufruf im Archiv. Anschrift und E-Mail der
zuständigen Stelle prüfen. Bewerbungen betreffen ausschließlich Spielfiguren.

Berufseinblicke unter `content/service/einblicke/<slug>.json` enthalten `slug`, `title`,
`body` und `ressortSlug`. Ihr erster Absatz ist der Vorspann. Die Texte bleiben ohne offene
Stelle erreichbar. Frei erzählte Anlässe, Anzeigen und Einblicke in
`content/portal/redaktionelle-anlaesse.json` verzeichnen. Sie sind keine Vollzugsquellen
für `reportedEvents` und keine Belege für bestätigtes Wissen.

### Service-Seiten

Pfad: `content/service/seiten/[slug].json`

Pflichtfelder:

- `slug`
- `title`
- `body`

Format:

```json
{
  "slug": "kontakt",
  "title": "Kontakt",
  "body": ["Absatz eins.", "Absatz zwei."]
}
```

Die aktuell dateibasiert gepflegten Service-Grundseiten sind Kontakt, Impressum, Datenschutz und Barrierefreiheit.

### Freistaat-Seiten

Pfad: `content/freistaat/[slug].json`

Pflichtfelder:

- `slug`
- `title`
- `body`

Format wie Service-Seiten. Diese Seiten beschreiben Grundlagen des fiktiven Freistaates, etwa Bezirke, Geschichte, Hauptstädte, Landesfarben und Verfassungsziele.

### Haushaltsbereich

Einstieg ist `/haushalt/` (alle sichtbaren Perioden mit Status, Eckwerten und Jahreswahl
`?ansicht=`), dazu `/haushalt/sondervermoegen/`. Jede Periode hat eigene Seiten unter
`/haushalt/<periode>/` (Gesamtplan, Einzelpläne mit Kapiteln und Titeln `#titel-<nummer>`,
Vorhaben, Personal, Finanzierung, Rücklagen, Finanzplanung, Downloads, Suche). Import, Freigabe
und Pflegewege beschreibt `docs/HAUSHALT.md`.

- `content/haushalt/perioden.json`: Periodenregister mit Status, Freigabe und Datenquelle; nur
  hier wird eine Periode freigegeben oder ihr Status geändert.
- `content/haushalt/<periode>/*.json`: redaktionelle Overlays (`freitexte`, `einzelplaene`,
  `projekte`, `finanzierung`, `fonds`, `personal`, `suchbegriffe`) ohne Beträge.
- `data/haushalt/<periode>/`: Snapshot aus dem Haushaltsrepo (`npm run haushalt:sync`), nicht von
  Hand pflegen.
- Doppelhaushalt 2025/2026 (Altbestand): `apps/portal/src/lib/haushalt/legacy-2025-2026.ts` aus
  `context/Staatshaushalt 2025_2026 - Zusammenfassung.csv` und den archivierten
  Einzelplan-Blättern (`context/Staatshaushalt 2025_2026.zip`); Seiten unter `/haushalt/2025-2026/`.
- Datenlogik: `apps/portal/src/lib/haushalt/` (`perioden`, `snapshot`, `oeffentlich`, `kennzahlen`,
  `seite`, `legacy-2025-2026`). Summen, Anteile und Veränderungen werden aus den Daten berechnet,
  nie in Seiten oder Komponenten hart codiert.
- `content/haushalt/gesamtplan.json`, `einzelplaene.json` und `sondervermoegen.json` (Wurzel) sind
  Such- und Metadatenbestand; dort keine abweichenden Kennzahlen pflegen.

## Rechtsportal und Normen

OstRecht ist unter `https://recht.freistaat-ostdeutschland.de` eine eigenständige öffentliche
Anwendung. Es verwendet ohne Contentkopie dieselben Verzeichnisse `content/normen/`,
`content/verkuendungen/`, `content/gesetzgebung/` und `Gesetze/` wie das Staatsportal. Das interne
`knowledge/` bleibt ebenfalls gemeinsam, wird aber in keinem öffentlichen Build ausgeliefert.
Öffentliche URLs werden ausschließlich durch die zentralen Route-Helper erzeugt; Normdatensätze
enthalten deshalb keine Site-Origin. Das Staatsportal behält `/recht/` als Brückenseite und leitet
frühere Detailadressen permanent auf die konfigurierbare `LAW_SITE_URL` weiter.

Normen sind der empfindlichste Content-Bereich. Sie liegen nicht als einzelne Datei, sondern immer als Ordner:

```text
content/normen/[slug]/
  meta.json
  history.json
  versions/[versionId].json
```

Historische Fassungen sind gespeicherte Fassungen. Sie werden nicht bei einem Seitenaufruf aus
Änderungstexten berechnet. Jede Fassung muss vollständig genug sein, um eigenständig angezeigt zu
werden; Platzhalter wie „unverändert“ oder zusammengefasste Paragraphenbereiche sind unzulässig.

Die Rechtssuche wird buildzeitbasiert aus den gespeicherten Fassungen erzeugt. Der allgemeine
Normlink führt dynamisch zu der am zentralen redaktionellen Stichtag geltenden Fassung.
Versionsspezifische URLs verweisen unveränderlich auf genau eine gespeicherte Fassung.
`packages/shared/src/lib/norms/versions.ts` unterscheidet `current`, `future`, `historical` und
`unknown-effective` aus Gültigkeitsintervall, Normstatus und Stichtag.

Die Rechtsherkunft wird nicht als freies Redaktionslabel gepflegt. `packages/shared/src/lib/norms/origin.ts`
ermittelt sie aus den vorhandenen Quellen- und Historienfeldern nach diesen Regeln:

- „Übernommen“ setzt eine Fassung ab dem 1. November 2023 und einen fassungsspezifischen
  `revosax-snapshot` voraus, dessen `sourceValidFrom`/`sourceValidTo` diesen Tag abdeckt.
- Spätere ostdeutsche `amendment`- und `repeal`-Einträge zählen nur mit belegter ostdeutscher
  Fundstelle oder eindeutig verknüpfter eigener Änderungsvorschrift.
- Eine nach dem Ausgangsstichtag beginnende Norm gilt nur dann als eigenständig neu geschaffen,
  wenn ihre eigene Verkündung oder die verknüpfte Einführungsvorschrift belegt ist und keine
  sächsische Übernahmequelle vorliegt.
- Unvollständige Belege führen zu „Herkunft nicht abschließend belegt“; sie werden nicht aus Titel,
  Sachgebiet oder einer bloßen zeitlichen Nähe erraten.
- Ein später ausdrücklich übernommener sächsischer Zwischenstand bleibt bis zur ersten eigenen
  Änderung als übernommene Zwischenfassung erkennbar. Die Ausgangsfassung und jede geänderte
  Fassung werden fassungsspezifisch beschriftet.

Normtexte können kontrollierte Links enthalten, die zur Laufzeit aus eindeutigen Abkürzungen und
Kurztiteln im vorhandenen Normenbestand erzeugt werden. Externe Bundesrechtsverweise sind bewusst
auf eine kleine gepflegte Liste beschränkt.

### Norm-Metadaten

Pfad: `content/normen/[slug]/meta.json`

Pflichtfelder:

- `id`
- `slug`
- `title`
- `type`
- `subjects`
- `primarySubject`
- `keywords`
- `initialCitation`
- `predecessor`
- `successor`
- `summary`
- `status`

`shortTitle`, `abbr`, `shortTitleSource`, `summarySource`, `enactingBody` und `responsibleMinistry`
sind optional. Kurzbezeichnung und Abkürzung folgen dem Titelmodell; eine Abkürzung darf nur
bei belastbarer Quelle gepflegt werden. Neue Normen trennen das erlassende Organ von der fachlichen
Zuständigkeit. `predecessorSlug` und `successorSlug` können zusätzlich gesetzt werden, wenn die
Beziehung auf einen eindeutig geprüften Normdatensatz verweist; nur dann wird sie als Normlink
ausgegeben.

Erlaubte Werte für `type`:

```text
gesetz
verordnung
verwaltungsvorschrift
foerderrichtlinie
allgemeinverfuegung
bekanntmachung
berichtigung
staatsvertrag
verwaltungsabkommen
zustimmungsgesetz
aenderungsvorschrift
```

Erlaubte Werte für `status`:

```text
in-force
future-effective
pending-effective
repealed
historical
one-time-act
planned
```

Format:

```json
{
  "id": "beispielgesetz",
  "slug": "beispielgesetz",
  "title": "Gesetz über ein Beispiel",
  "shortTitle": "Beispielgesetz",
  "abbr": "BspG",
  "type": "gesetz",
  "enactingBody": "Volkskammer des Freistaates Ostdeutschland",
  "responsibleMinistry": "Staatssekretariat für Rechtsstaatlichkeit und kulturelle Emanzipation",
  "subjects": ["Verfassungsrecht"],
  "primarySubject": "Verfassungsrecht",
  "keywords": ["Beispiel"],
  "initialCitation": "Gesetz vom 17. April 2026 (OGVBl. 2026 Nr. 20 S. 2)",
  "predecessor": null,
  "successor": null,
  "enactedNorm": "eingefuehrte-stammnorm",
  "summary": "Kurze Zusammenfassung.",
  "status": "in-force"
}
```

`enactedNorm`, `enactedNorms` und `enactingNorm` kennzeichnen die wechselseitige Beziehung zwischen einem
Einführungs- oder Mantelgesetz und der dadurch eingeführten Stammnorm. Diese Beziehung ist keine
Vorgänger-/Nachfolgerbeziehung und keine Berechtigung, beide Rechtsakte zusammenzuführen.
Gesetzt wird sie nur, wenn die amtliche Ausgabe belegt, dass ein Artikel die Stammnorm einführt
(„Das nachstehende wird Gesetz:“ mit dem vollständigen Gesetz als Zitat); die eingeführte
Stammnorm nennt das Einführungsgesetz zusätzlich als `relatedNorm` ihres Ersteintrags.
Einführungsartikel zeigt OstRecht wie REVOSax nur mit Artikelbezeichnung und Titel des
eingeführten Gesetzes als allgemeinem Link auf dessen Stammeintrag, ohne Einleitungssatz und
Zitat; das gilt auch für Gliederung und Fassungsvergleich, die PDF nennt die Adresse des
Stammeintrags. Der gespeicherte Normkörper behält das vollständige Zitat, die Sprungmarken
richten sich weiter nach ihm. Die Zuordnung erfolgt zur Laufzeit und fail-closed
(`packages/shared/src/lib/norms/enacted-articles.ts`): Der Titel der Stammnorm muss im
Artikeltitel, in einer Einleitungszeile oder im Zitatkopf stehen; ersatzweise genügt es, wenn
das Gesetz genau eine Norm einführt und genau einen Artikel hat, der ganze Gliederungseinheiten
zitiert. Sonst und ohne die Beziehung bleibt der Artikel Volltext.
`affectedNorms` und `affectedByNorms` kennzeichnen entsprechend die wechselseitige Beziehung
zwischen Änderungsvorschrift und geänderter Stammnorm. Der Historieneintrag der Stammnorm nennt
zusätzlich die Änderungsvorschrift und die betroffene Folgefassung; bei einer vollständigen
Aufhebung endet die letzte Volltextfassung am letzten Geltungstag.

### Norm-Historie

Pfad: `content/normen/[slug]/history.json`

Bevorzugtes aktuelles Format:

```json
{
  "initialVersionId": "2026-04-17",
  "entries": [
    {
      "date": "2026-04-17",
      "type": "initial",
      "title": "Bekanntmachung der Stammfassung.",
      "citation": "Gesetz vom 17. April 2026",
      "affectingVersionId": "2026-04-17"
    }
  ]
}
```

Erlaubte Werte für `entries[].type`:

```text
initial
commencement
amendment
repeal
notice
```

`commencement` bezeichnet eine weitere Inkrafttretensstufe derselben Stammverkündung.
`date` ist der Geltungsbeginn der mit `affectingVersionId` verknüpften Fassung.
`citation` und `relatedNorm` entsprechen dem Ersteintrag. Die Stufe führt zur ursprünglichen
Ausgabe mit amtlichem PDF und erzeugt keinen Änderungszusatz im Vollzitat. Eigenständige
Änderungen bleiben auch am selben Tag eigene `amendment`-Einträge.

Optionale Felder je Historieneintrag:

- `note`
- `affectingVersionId`
- `relatedNorm`

`initialVersionId` und `affectingVersionId` müssen auf vorhandene Dateien unter `versions/` verweisen.

### Norm-Fassungen

Pfad: `content/normen/[slug]/versions/[versionId].json`

Pflichtfelder:

- `versionId`
- `validFrom`
- `validTo`
- `isCurrent`
- `citation`
- `changeNote`
- `body`

Optionale fassungsspezifische Identitätsfelder:

- `title`
- `shortTitle`
- `abbr`
- `summary`

Regeln:

- `isCurrent` ist ein rückwärtskompatibles Bestandsfeld. Öffentliche Statusangaben und Filter
  dürfen daraus nicht abgeleitet werden.
- `validFrom` und `validTo` bilden ein geschlossenes Gültigkeitsintervall; `validTo: null` bedeutet
  bei geltenden oder zukünftigen Fassungen ein offenes Ende.
- Gespeicherte Intervalle derselben Norm dürfen sich nicht überlappen.
- Bei ausdrücklich historischen oder aufgehobenen Datensätzen ohne belegtes Enddatum bleibt
  `validTo` leer; die öffentliche Anzeige weist die Bestandslücke aus, statt „bis heute“ zu
  behaupten.
- Ist `meta.expiryDate` belegt, muss `validTo` der letzten gespeicherten Fassung diesem Datum
  entsprechen.
- Eine Allgemeinverfügung, deren Titel oder Wortlaut ein Ende nennt („bis zum 1. Januar 2026“,
  „mit Ablauf des …“), führt dieses Ende als `meta.expiryDate`; liegt es vor dem redaktionellen
  Stichtag, ist der Status `repealed` und die Historie trägt einen Eintrag zum Außerkrafttreten.
  Der Import erzeugt diese Angaben deterministisch aus `PUBLICATION_EXPIRY_CONFIG` in
  `scripts/import-normen.mjs`, nicht von Hand.
- Außerkrafttretensregel, einheitlich für `PUBLICATION_EXPIRY_CONFIG`,
  `data/recht/revosax-sunset-decisions.json` und Konsolidierungsziele: „tritt am <Datum> außer
  Kraft“ bedeutet, dass der Vortag der letzte Geltungstag ist (`ceasesOn` = Datum,
  `expiryDate` und `validTo` = Vortag); „tritt mit Ablauf des <Datum> außer Kraft“ (ebenso „bis
  einschließlich <Datum>“) bedeutet, dass das Datum selbst der letzte Geltungstag ist
  (`expiryDate` = Datum). Endet die Geltung im Laufe eines Tages, ist dieser Tag der letzte
  Geltungstag; die Uhrzeit nennt nur `dateNote`. Der Historieneintrag zum Außerkrafttreten steht
  einheitlich am ersten Tag ohne Geltung (`expiryDate` + 1 Tag): bei „am <Datum>“ am genannten
  Datum, bei „mit Ablauf des <Datum>“ am Folgetag. Aufgehoben ist die Norm erst, wenn der Stichtag
  nach dem letzten Geltungstag liegt. `resolveSunsetDates` in `scripts/lib/consolidation-engine.mjs` prüft den wörtlichen
  Beleg (`basis`) gegen diese Regel. Abweichende REVOSax-Gültigkeitsangaben bleiben
  Provenienzinformation.
- `expiryDate` und `validTo` sind letzte Geltungstage. Öffentliche Angaben „außer Kraft seit …“
  oder „ab …“ nennen den Folgetag (`dayAfterLastValidDay` in
  `packages/shared/src/lib/norms/display.ts`, `outOfForceSince` in
  `apps/recht/src/lib/norm-head.ts`), Angaben „bis …“ den letzten Geltungstag.
- Eine zukünftige Fassung wird aus `validFrom` nach dem redaktionellen Stichtag ermittelt und nie
  als historische Fassung bezeichnet.
- Bei `pending-effective` wird die Fassung unabhängig vom Bestandsfeld als „Inkrafttreten nicht
  belegt“ behandelt.
- `versionId` ist innerhalb einer Norm eindeutig.
- Ändern sich Titel, Kurztitel, Abkürzung oder Kurzbeschreibung, werden die neuen Werte in der
  betroffenen Fassung gespeichert. Historische Fassungen behalten ihre damalige Bezeichnung;
  `meta.json` dient nur als Rückfallwert.
- Die fassungseigenen Bezeichnungen folgen demselben Titelmodell: `shortTitle` wiederholt nicht den
  Titel der Fassung, `abbr` bleibt eine echte Abkürzung. Eine fassungseigene `summary` gilt immer
  als redaktionell.
- Das öffentliche Vollzitat wird ausschließlich zentral mit `buildNormFullCitation` für die
  konkret angezeigte Fassung erzeugt. Stammfundstelle, einzelne Verkündung und Vollzitat bleiben
  getrennte Angaben.

### Normlinks, Suche und Druck

- `/norm/[slug]/` auf der OstRecht-Origin ist der dynamische Hauptlink.
- `/norm/[slug]/version/[versionId]/` auf der OstRecht-Origin ist der unveränderliche Fassungslink.
- Die Fassungsnavigation erscheint auf Normtext, gespeicherter Fassung, „Fassungen und Änderungen“
  und Vergleich. Sie führt ausschließlich Unterseiten: „Aktuelle Fassung“, „Fassungen und
  Änderungen“ (`/norm/[slug]/history/`) und – ab zwei gespeicherten Fassungen – „Fassungsvergleich“.
  Dasselbe Ziel heißt überall „Fassungen und Änderungen“; die Seite selbst gliedert sich in
  Fassungen, Änderungen und Stammdaten.
- Der Vergleich speichert die Auswahl in `von` und `bis`; ohne JavaScript bleibt der voreingestellte
  Vergleich zur vorherigen Fassung lesbar. Bei übernommenem Recht wird zusätzlich ein direkter
  Vergleich mit der belegten Ausgangsfassung angeboten. Weitere Paarungen werden erst beim Abruf für
  genau das angefragte Paar berechnet; die Normseiten betten nicht alle Fassungs-Paare ein.
- Herkunft, Ausgangsfassung, eigene Änderungen und der anwendbare Stand werden über die Rechtssuche
  erschlossen; die Herkunftszahlen des Bestands stehen dort als Kacheln über der Trefferliste.
  `/rechtsentwicklung/` bleibt als Adresse gültig und leitet mit denselben Parameternamen
  (`q`, `origin`, `type`, `subject`, `status`) dauerhaft auf `/suche/` weiter.
- `/verkuendungen/` führt Ausgaben und Einträge in einer Seite; `ansicht=eintraege` zeigt die
  Einträge der Verkündungsblätter. `/fundstellen/` leitet mit denselben Filtern dorthin weiter.
- Suchparameter mit mehreren Werten werden wiederholt, etwa `type=gesetz&type=verordnung`.
  Verschiedene Facetten sind UND-verknüpft, Werte derselben Facette ODER-verknüpft.
- Die Trefferliste ist seitenweise: `offset` und `limit` (Standard 20, höchstens 100) blättern
  echt, die genannte Trefferzahl ist die vollständige. Auswahl, Reihenfolge und Zählung entstehen
  in einer Abfrage; jeder Bestandteil der Anfrage geht mit – `q`, `exact`, `exclude`, `citation`,
  `scope` (`all`, `title`, `metadata`, `body`), `type`, `origin`, `ministry`, `subject`, `status`,
  `publicationSource`, `publicationYear`, `publicationIssue`, `publicationPage`, `geltungstag`,
  `validFrom`, `validTo`, `versionScope`, `includeAmendments` und `sort`.
- Die Standardsuche zeigt die Grundmenge des Bestands: übernommene Änderungsvorschriften
  erscheinen nur über den Normtyp `aenderungsvorschrift`, das Häkchen „Änderungsvorschriften
  vollständig“ oder einen unmittelbaren Treffer (Bezeichnung, mehrwortige Titelwortfolge, zitierte
  Ausgabe). Eigene ostdeutsche Änderungsvorschriften sind immer sichtbar.
- `versionScope` unterstützt `current`, `future`, `historical`, `unknown-effective` und `all`.
- `origin` unterstützt `ostdeutsch-original`, `inherited-unchanged`, `inherited-amended` und
  `origin-unresolved` und verwendet dieselbe zentrale Einordnung wie die Normseiten.
- Ein Stern am Wortende ist ein Präfix-Platzhalter; die normale Teilwortsuche bleibt bestehen.
- Ohne ausdrücklichen `sort`-Parameter gilt: mit Suchanfrage Relevanz, ohne Suchanfrage (auch mit
  Filtern) `activity` – das jüngste Rechtsereignis der Norm zuerst (Erlass, Änderung, Aufhebung,
  Fassungsbeginn bis zum Stichtag; dieselbe Definition wie `law_norms.last_change_date`), sodass
  neue und geänderte Vorschriften vor unverändert übernommenem Recht stehen. `publication`,
  `relevance`, `title` und `rechtsstand` bleiben wählbare Sortierungen.
- Druckansichten sind Portalansichten. Ein PDF- oder Anlagenlink wird nur aus einem belegten
  Quellenfeld erzeugt.
- `subjects` nennt ausschließlich Untergruppen der amtlichen zweistufigen Sachgebietssystematik
  (`packages/shared/src/config/law-subjects.json`: acht Hauptgruppen, 56 Untergruppen mit
  zweistelliger Gliederungsnummer, zehn Förderbereiche 550–559; Helfer in
  `packages/shared/src/config/law-subjects.ts`). Höchstens drei Sachgebiete ohne Wiederholung;
  `primarySubject` ist Pflicht und stets `subjects[0]`. Die frühere Auffangbezeichnung
  „Landesrecht“ ist unzulässig. Die Hauptgruppe folgt aus der Untergruppe und wird nicht
  gespeichert; die Adresse eines Sachgebiets ist `/sachgebiete/<nummer>-<titel>/`.
- `fundingArea` nennt bei einer Förderrichtlinie den Förderbereich (`"550"` bis `"559"`) aus
  derselben Konfiguration; bei allen anderen Normarten ist das Feld unzulässig.
- `sourceReferences[].fsnNumber` hält die Fundstellennummer einer amtlichen REVOSax-Quelle fest
  (zum Beispiel `"612-3.10/2"`). Ihre Gliederungsnummer trägt die Sachgebietszuordnung und macht
  sie ohne den lokalen Rohcache nachvollziehbar.

Format:

```json
{
  "versionId": "2026-04-17",
  "validFrom": "2026-04-17",
  "validTo": null,
  "isCurrent": true,
  "citation": "Gesetz vom 17. April 2026",
  "changeNote": "Bekanntmachung der Stammfassung.",
  "body": [
    {
      "type": "paragraph",
      "label": "§ 1",
      "title": "Zweck",
      "children": [
        {
          "type": "paragraphText",
          "text": "Dieses Gesetz regelt ein Beispiel."
        },
        {
          "type": "item",
          "label": "1.",
          "text": "Erster Punkt."
        }
      ]
    }
  ]
}
```

Erlaubte Blocktypen in `body`:

```text
part
chapter
section
subsection
paragraph
article
annex
subparagraph
paragraphText
item
subitem
quotedProvision
table
tableRow
tableHeaderCell
tableCell
signature
```

Strukturblöcke wie `part`, `chapter`, `section`, `subsection`, `paragraph`, `article` und `annex` brauchen mindestens `label` oder `title`; `children` sind bei `part`, `chapter`, `section`, `subsection`, `annex`, `paragraph`, `article`, `table` und `tableRow` erforderlich. `subparagraph` bildet einen Absatz („(1)“) ab; `subparagraph`, `item` und `subitem` brauchen `label`, `text` oder untergeordnete Blöcke. `paragraphText` braucht `text`. `level`, `listId` und `numberingStyle` sind nur bei `item`, `subitem` und `subparagraph` zulässig. `quotedProvision` fasst den in einer Änderungsvorschrift zitierten neuen Wortlaut zusammen und braucht mindestens ein Kind. Das öffnende Anführungszeichen eines zitierten Absatzes oder Punkts steht wie in der Quelle vor dessen Bezeichnung („„(3)“, „„1.“), das schließende am Textende; bei zitierten Gliederungsüberschriften (`§ 5`, `Artikel 2`) entfällt es. `table` enthält ausschließlich `tableRow`-Kinder mit `tableHeaderCell`- oder `tableCell`-Zellen; jede Zelle braucht `text`. `columns` ist nur an `table`, `rowspan` und `colspan` nur an Zellen und `scope` (`col`, `row`, `colgroup`, `rowgroup`) nur an Kopfzellen zulässig. Spaltenzahl und überlappungsfreies Raster werden beim Einlesen der Fassung geprüft.

Der Blocktyp `signature` bildet den Unterschriftenblock am Ende einer eigenen Verkündung ab:
`text` nennt die unterzeichnende Person, `title` die Amtsbezeichnung in Normalschreibung
(„Der Ministerpräsident“, „Die Staatsministerin des Innern, Bau und für Kommunales“) und `label`
Ort und Datum. Bei Behördenzeichnungen enthält `text` die zeichnende Stelle. Geprüfte Quellen
mit separaten Absätzen werden in `scripts/lib/norm-parser-contract.mjs` freigegeben. Der erste
Block trägt die gemeinsame Orts- und Datumszeile. Weitere Personen folgen mit eigenem Block
in Quellreihenfolge. Untergeordnete Blöcke sind dort nicht zulässig. Die Blöcke stehen je nach Original vor oder nach
den Anlagen, bilden keine Fundstellen, werden nicht durchsucht und tragen keine
Textverweise. Unterschriftsfelder in Mustern und Anlagen verbleiben dort.

Amtliche Quellen setzen Amtsbezeichnungen und einzelne Hervorhebungen gesperrt („D e r
M I N I S T E R P R Ä S I D E N T“, „s o l l“). Der Normkörper kennt kein Auszeichnungsmodell für
Hervorhebungen; gesperrter Satz wird deshalb als gewöhnliches Wort gespeichert. `content:check`
lehnt Folgen aus mindestens vier einzeln stehenden Buchstaben in `label`, `title` und `text`
außerhalb eines `signature`-Blocks ab. Ebenso lehnt es einen Text ab, der mit der Überschrift
seiner übergeordneten Gliederungseinheit beginnt: Die Überschrift steht genau einmal.

## Parlamentarische Gesetzgebung

Pfad: `content/gesetzgebung/[slug].json`

Parlamentarische Vorgänge werden als eigenständige, quellengebundene Inhaltsdatensätze gepflegt.
`packages/shared/src/lib/portal/legislation.ts` validiert und lädt diese Datensätze für die Portalansichten. Ein
Vorgang erhält seinen Status ausschließlich aus belegten Dokumenten; das Erreichen eines
Sitzungstermins verändert ihn nicht automatisch. Eine Annahmeempfehlung ist weder Gesetzesbeschluss
noch Verkündung.

Pflichtangaben sind Slug, vollständiger Titel, Kurztitel, Drucksachennummer, Initiator,
Verfahrensstufe, verständlicher Statustext, Quellen und Verknüpfungen. Die nächste Beratung wird nur bei belegtem Termin eingetragen. Bei einer Haushaltseinbringung wird jeder Gesetzentwurf mit der Originaldrucksache verknüpft. Unterrichtungen und Anlagen sind keine eigenen Gesetzgebungsverfahren. Der zuletzt bestätigte Stand wird zentral aus `packages/shared/src/config/editorial.json` abgeleitet.
Einbringungsdatum, Ausschuss, Beschlussempfehlung und
Verfahrensgruppe werden nur gepflegt, wenn sie belegt sind.

Jeder Eintrag unter `sources` kennzeichnet die Verfügbarkeit ausdrücklich: `local` setzt einen
versionierten `localSource`-Pfad voraus, `external` eine stabile `sourceUrl`, und `missing`
dokumentiert eine noch nicht vorliegende Primärdatei ohne erfundenen Pfad. Tagesordnung und
Beschlussempfehlung ändern einen Vorgang nicht automatisch in einen Ergebnisstatus.

Erlaubte Verfahrensstufen:

```text
eingebracht
erste-lesung-angesetzt
erste-lesung-abgeschlossen
ausschussberatung
zweite-lesung-angesetzt
beschlussempfehlung-annahme
beschlussempfehlung-ablehnung
beschlossen
verkuendet
in-kraft
erledigt
```

## Dashboard- und Modul-Daten

Häufig redigierte Dashboarddaten liegen als validiertes JSON vor:

- `content/dashboard/action-plan.json`: 15-Punkte-Plan
- `content/dashboard/timeline.json`: Zeitachse
- `apps/portal/src/lib/haushalt/legacy-2025-2026.ts`: Gesamtplan, Einzelpläne, Kapitelangaben und Sondervermögen des Doppelhaushalts 2025/2026

Die gleichnamigen Dateien unter `apps/portal/src/data/dashboard/` laden nur das JSON. Die erlaubten Typen und
Parser stehen in `packages/shared/src/lib/portal/dashboard-content.ts`.

Die statische API `/api/project-status.json` veröffentlicht die Planeinträge mit ihrem
redigierten Status und dem gemeinsamen `referenceDate`. `legalReferences` löst die Quellen
jedes Punkts über Normkennung oder ausdrücklich benannte Ausgabe auf. Ein Themenpfad in
`href` verbindet den Punkt mit dem öffentlichen Themenprofil unter `topic`. Dort stammen
`beschlossen`, `geltendesRecht`, `umgesetzt` und `naechsteSchritte` aus der freigegebenen Themenseite.
`procedures` nennt nur ausdrücklich zugehörige parlamentarische Verfahren und deren belegte
Einzeldaten. Verkündungsdatum, Rechtswirksamkeit und Vollzug sind eigenständige Angaben.
Fehlt ein passendes Themenprofil, ist `topic` gleich `null`.

Wichtige Werte:

- `ActionPlanStatus`: `umgesetzt`, `teilweise_umgesetzt`, `angelegt`
- `TimelineEntryType`: `gesetz`, `projekt`, `kabinett`, `presse`, `haushalt`
- Budgetjahre: `2025`, `2026`; Vergleiche werden aus den Jahreswerten abgeleitet

## Kreis- und Bezirksreform

Pfad: `public/data/kreisreform/`

Die Kreisreform verwendet GeoJSON für die Kartenebenen, `manifest.json` für Beschriftungen,
Verfügbarkeit und Kennzahlen sowie `gemeinden-zur-suche.json` für die Suche. Die Seite selbst liegt
unter `/kreisreform/`; die Tabellen werden beim Build aus den neuen Kreis- und Bezirksdaten erzeugt.

Neue oder geänderte Kartendaten müssen konsistente Kennungen für Suche, Bezirke und Kreise behalten.
Die Grundinformationen müssen auch ohne geladene Karte über Suche, Detailbereich, mobile
Bezirk-Karten und Tabellen erreichbar bleiben.

## Zentrale Konfiguration

Grunddaten, Navigation und Kontakt stehen nicht in `content/`, sondern in Konfigurationsdateien:

- `packages/shared/src/config/site-routing.ts`: Origins, Zielsite und Pfadtabellen beider Websites (Teil der D1-Projektion)
- `packages/shared/src/config/site.ts`: Portalname, Navigation, Kontakt, SEO und Zielbezeichnungen (reine Darstellung)
- `packages/shared/src/config/editorial.json`: redaktioneller Stichtag
- `packages/shared/src/config/features.ts`: Feature-Schalter für die optionale Webanalyse
- `packages/shared/src/config/analytics.ts`: Analyse- und Consent-Konfiguration

Diese Dateien nur ändern, wenn sich die Struktur oder zentrale Stammdaten ändern. Normale Seiteninhalte gehören nach `content/`.

`scripts/import-normen.mjs` ist der kontrollierte Importer für versionierte Rechtsquellen unter
`Gesetze/`. Reguläre Quellen sind HTML-Dateien. Er verwendet `parse5`, klassifiziert
Verkündungsblätter, konsolidierte Einzelnormen,
redaktionelle Dateien, nicht unterstützte und mehrdeutige Quellen und rekonstruiert Google-Docs-
Listen aus Listenkennung, Ebene, CSS-Zählerformat und Zählerstand. Skripte, externe Stylesheets,
Schriftimporte, Bilder und Layoutattribute werden verworfen. Das Quell-HTML wird nicht direkt in
Astro ausgegeben; allein validierte JSON-Blöcke sind öffentlich. Markdown bleibt ausschließlich für
Altquellen ohne entsprechende HTML-Ausgabe verfügbar. Sobald die Ausgabe intern als HTML erkannt
wird, wird ihr Markdown-Pendant nicht geöffnet. Der Legacy-Parser nutzt erhaltene Einrückungen und
gleicht verlorene alphabetische beziehungsweise römische Ebenen gegen die PDF-Darstellung ab.
Ohne `--write` läuft der Import ausschließlich prüfend. Schreiben ist nur mit einer gezielten
`.html`- oder zulässigen `.md`-`--file`-Angabe möglich; vorhandene Datensätze werden
erst mit `--update-existing` verändert. Es gibt keinen Modus, der den gesamten Normbestand
automatisch löscht. PDF-Dateien werden nur als visuelle Kontrollquelle und nicht automatisch als
Normtext ausgewertet. Fehlt die notwendige PDF oder bleibt eine Struktur trotz visueller Kontrolle
mehrdeutig, wird dies in `CONTENT_GAPS.md` festgehalten; der strikte Audit meldet den betroffenen
Parserfall als `needs-review`.

```sh
npm run norms:audit
npm run norms:audit -- --strict
npm run norms:alt-sources:build
npm run norms:import -- --write --file "Gesetze/OGVBl. 2026 Nr. 58.html"
npm run norms:import -- --write --file "Gesetze/OGVBl.2026Nr.59.html"
npm run norms:import -- --write --update-existing --file "Gesetze/OGVBl. 2026 Nr. 44.md"
npm run test:parser
```

Der strikte Audit ist schreibfrei und prüft die konfigurierten HTML-Primärquellen gegen die
gespeicherten Normfassungen und Verkündungsdatensätze. Er schlägt bei fehlenden Normen,
abweichenden Titeln oder Datumswerten, Parser-Vertragsverletzungen und geplanten Änderungen fehl.
Er ist Bestandteil von `npm run content:check` und der CI-Qualitätsprüfung.

Für OGVBl. 2026 Nr. 59 ist die vollständige HTML-Fassung die strukturtragende Importquelle.
Das amtliche PDF dient der visuellen Kontrolle; die inhaltlich identische Markdown-Fassung bleibt
als zusätzliche Transkription versioniert und wird bei vorhandener HTML-Ausgabe nicht importiert.

Für OGVBl. II/2024, OGVBl. I/2025 und die dazugehörige Verfassungsquelle setzt
`npm run norms:alt-sources:build` die vollständigen Ausgaben aus redaktionell geprüften
Teiltranskriptionen zusammen. Die Übernahme der elf Einzelakte, der Verkündungsdatensätze sowie
der belegten Verfassungs- und Bezirksfassungen in `content/` ist eine abgeschlossene
Einmalmigration (`npm run norms:alt-sources:migrate`, `scripts/migrate-alt-sources.mjs`). Diese
Datensätze werden seitdem redaktionell weitergepflegt; das Skript bildet diesen Stand nicht nach und
würde ihn vollständig überschreiben. Es bricht deshalb ohne ausdrückliche Freigabe
(`--overwrite-maintained-content`) ab und ist kein Pflegeweg; Änderungen an diesen Akten laufen
über die gezielten Normdateien beziehungsweise den Korrekturweg. Das Prüfinventar liegt unter
`data/recht/alt-source-inventory.json`; der Content-Check benötigt keinen Netzwerkzugriff.

### Konsolidierung übernommener Stammnormen

Der verbindliche Ausgangsstichtag für sächsische Stammnormen ist der 1. November 2023. Die
Konsolidierung verwendet genau die an diesem Tag geltende historische REVOSax-Fassung. Für
Stammnormen, die erst später nachweislich eingeführt wurden, gilt stattdessen die belegte
Einführungsfassung; sie erhalten keine künstliche REVOSax-Ausgangsfassung.

```text
data/recht/
  consolidation-sources.json
  consolidation-manifest.json
  consolidation-report.md
  sources/revosax/[zielnorm]/[fassungs-id].html
  parsed/revosax/[zielnorm].json
  amendments/[aenderungsvorschrift]/[zielnorm].json
```

- `sources/revosax/` enthält unveränderte amtliche HTML-Snapshots. Jeder Snapshot hat
  Vorschriften-ID, konkrete Fassungs-URL, tatsächlichen Quellgültigkeitszeitraum, Abrufdatum und
  SHA-256 in `consolidation-sources.json`.
- Nur `npm run norms:revosax:fetch` greift auf das Netz zu. Parser, Konsolidierung, Content-QA und
  Build arbeiten ausschließlich mit versionierten lokalen Quellen.
- Ein unter `adoptedSources` gesicherter späterer sächsischer Zwischenstand ist nur zulässig, wenn
  eine ostdeutsche Änderungsvorschrift genau diese Fassung bezeichnet. Neben Snapshot, URL,
  Gültigkeitsintervall und Hash werden Änderungsvorschrift, Änderungsstelle und der wörtliche
  Adoptionsbeleg gespeichert. Die Zwischenfassung erhält eine eigene unveränderliche Versions-ID.
  Spätere sächsische Fassungen ohne solchen Beleg werden nicht in das ostdeutsche Recht übernommen.
- Patch-Rezepte nennen für jede Operation Zielanker, erwarteten Alttext oder Hash, erwartete
  Trefferzahl, Änderungsquelle, Änderungsstelle und Wirksamkeitsdatum. Null oder mehrere Treffer
  sowie ein abweichender Hash brechen den Lauf ab; eine heuristische Änderung wird nicht
  geschrieben.
- Wirken mehrere belegte Änderungen am selben Tag, muss jedes Rezept einen eindeutigen
  `sameDayOrder` besitzen. Die Rezepte werden in dieser Reihenfolge angewendet, erzeugen genau eine
  gemeinsame Volltextfassung und bleiben als getrennte Historieneinträge sichtbar.
- Ohne `--write` bleibt `npm run norms:consolidate` ein Prüflauf. Das Schreibflag aktualisiert nur
  das ausgewählte Ziel und seine wechselseitigen Beziehungen. Vorhandene Slugs und
  versionsspezifische URLs bleiben stabil.
- `npm run norms:consolidation:audit` erkennt Änderungsvorschriften und Zielnormen rekursiv und
  erzeugt Manifest und Bericht. `npm run content:check` verwendet `--check` und schlägt fehl, wenn
  der gespeicherte Audit nicht mehr dem Content entspricht.
- Passt ein Änderungsbefehl nicht wörtlich auf die Vorfassung, wird er sinngemäß nach dem
  erkennbar gemeinten Inhalt angewandt und erhält den Status `resolved-source-conflict`.
  Entscheidung, verkündeter Wortlaut, angewendeter Zielanker, Begründung, Entscheidungsdatum und
  Belege stehen maschinenlesbar in Normmetadaten, Quellenkonfiguration (`editorialResolutions`)
  und Patch-Rezept; `CONTENT_GAPS.md` belegt Fundstelle, wörtlichen Befehl, Abweichung und
  gewählte Auslegung. Die Änderungsvorschrift selbst wird dabei nicht umgeschrieben. Ist kein
  Inhalt eindeutig erkennbar, bleibt der Befehl unangewandt und wird ebenso dokumentiert. Eine
  solche Auflösung ist ausdrücklich keine konfliktfreie Quellenlage.
- `blocked-source-conflict` ist eine fachliche Sperre für Fälle, in denen keine verlässliche
  Folgefassung entstehen kann. Eine gesperrte Norm wird erst konsolidiert, wenn die im Manifest
  und in `CONTENT_GAPS.md` benannte Primärquellenfrage eindeutig geklärt ist.

## Seitengerüst und feste UI-Texte

Nicht jeder sichtbare Text ist ein redaktioneller Datensatz. Einige Texte gehören zur Seitenschablone, Navigation oder Komponente und werden deshalb im Code gepflegt.

Typische Orte:

- `apps/portal/src/layouts/BaseLayout.astro`: Header, Navigation, Suche, Footer und technische Metadaten.
- `apps/portal/src/pages/**/*.astro`: Seiteneinstiege, Abschnittsüberschriften, leere Zustände und feste Verknüpfungen.
- `apps/portal/src/components/**/*.astro` und `apps/recht/src/components/**/*.astro`: app-spezifische Karten, Akkordeons, Statusanzeigen, Suchoberflächen und Modultexte.
- `packages/shared/src/components/**/*.astro`: von beiden Anwendungen verwendete Seitengerüst- und Basiskomponenten.
- `packages/shared/src/lib/portal/presentation.ts`, `packages/shared/src/lib/norms/display.ts` und `packages/shared/src/lib/norms/origin-presentation.ts`: Formatierungen, Gliederung und Anzeigetexte der Oberfläche. `packages/shared/src/lib/norms/presentation.ts` enthält nur die projizierten Anzeigetexte und Anker (Normtyp, Rechtsstand, Umlautkorrektur) und gehört zur D1-Projektion.
- `packages/shared/src/lib/norms/routes.ts`: zentrale Pfade und Gruppierungen des Rechtsbereichs, einschließlich
  Suche, Index, Sachgebieten, Förderrichtlinien und Hilfe.

Grundregel: Wiederkehrende oder fachliche Inhalte gehören in `content/` oder `apps/portal/src/data/dashboard/`. Kurze Strukturtexte, Labels und UI-Hinweise bleiben in Astro-Komponenten oder Konfiguration. Wenn ein Text regelmäßig redaktionell geändert werden soll, sollte er nicht dauerhaft hart in einer Seite stehen, sondern in das passende Content-Modell wandern.

Die feste Unterseite `/themen/bildung-und-schule/schulsystem/` wird im Code gepflegt, weil sie
mehrere Komponenten, lokale Anker und eine eigene Grafikdarstellung verbindet. Die Schularten,
Tabellenzeilen und Ankerpunkte liegen in `apps/portal/src/data/school-system.ts`; die ausgelieferte Grafik liegt
unter `public/images/ui/schulsystem.svg`, die bearbeitbare draw.io-Ausgangsdatei unter
`context/schulsystem.drawio.svg`.

Die allgemeine Suche unter `/suche/` hat feste, zugängliche Zustände für Ausgangslage, Laden,
Treffer, keine Treffer und Fehler. Die Texte dieser Zustände liegen in der Suchseite und ihrem
Skript; sie sind keine redaktionellen Datensätze. Beim Ändern müssen die Zustände weiterhin klar
unterscheidbar bleiben und Suchfeld, Filter sowie Enter-Taste per Tastatur funktionieren.

Die Kreisreform hat eine eigenständige Gebietssuche. Sie wird aus `manifest.json`, neuen Kreisen,
neuen Bezirken und `gemeinden-zur-suche.json` gespeist und muss auch ohne geöffnete Karte eine
textliche Zuordnung ausgeben.

## Bilder und Medien

Dateibasierte Bilder liegen derzeit in diesen Ordnern:

```text
public/images/jobs/
public/images/ministerien/
public/images/presse/
public/images/regierung/
public/images/ui/
```

Neue Pressefotos als webtaugliche JPEGs unter `public/images/presse/` ablegen. Dasselbe Foto
kann an einer Behörde, einer Stelle und einer Meldung über denselben Pfad erscheinen. In
`content/portal/fotos.json` ist der öffentliche Pfad der Schlüssel. Zum Bild gehören
`author`, `date` (Aufnahmedatum), `source` (Originaldateiseite), `license`, `licenseUrl`,
`width`, `height` und die Motivbeschreibung `alt`. Die öffentliche Übersicht liegt unter
`/service/bildnachweise/`. Dort und am Artikel werden Verkleinerung und Komprimierung benannt.
Andere Bearbeitungen eigens dokumentieren. Lizenz und Motiv vor jedem neuen Einsatz prüfen.
Ortsbesuche ohne eigenes Foto als Archiv- oder Symbolbild einordnen. Das freigegebene
Wettbewerbsergebnis behält seine eigene Quelle und Datei.

Bereitgestellte Illustrationen benötigen stattdessen den Typ `kind: "illustration"`, den
lokalen Bildpfad als `source`, `origin` (Herkunft), `usage` (Verwendung), `processing`
(Formatumwandlung), `width`, `height` und `alt`. Die Bildunterschrift bezeichnet das Motiv
als Illustration. Für Ortsberichte bleibt ein nachgewiesenes Foto erforderlich.

Das JPEG dient auch als Vorschau und Rückfallformat. Die WebP-Breiten stehen in
`packages/shared/src/config/press-images.json`. Ausgangsbreite mindestens wie die größte
Variante, Höhe mindestens 480 Pixel. Keine Platzhalter als Meldungsmotiv verwenden.

Für neue oder geänderte responsive Motive beschreibt das [Einpflege-Playbook](docs/EINPFLEGE_PLAYBOOK.md#48-zweig-h--bilder-pdfs-assets) die Erzeugung und den Prüfsummenabgleich.

`npm run content:check` prüft Bildpfade für Felder wie `bild`, `image` und `hero`, wenn sie mit `/images/` beginnen.

Das PDF einer Verkündung wird unter dem Slug der Ausgabe ausgeliefert: `pdf` lautet stets
`/assets/recht/<slug>.pdf` (`publicationPdfPublicPath` in `scripts/lib/publication-pdf.mjs`). Der
interne Quellenname unter `Gesetze/` bleibt unverändert und belegt die Herkunft. Die früher
ausgelieferten Adressen mit Leerzeichen bleiben über `public/_redirects` dauerhaft erreichbar.

E-Mail-Adressen in redaktionellen JSON-Daten verwenden ausschließlich die Domain
`freistaat-ostdeutschland.de`. Die Content-QA führt diese Domain als kontrollierte Allowlist und
meldet unbekannte oder abweichende Domains als Fehler. Zentrale Portal-, Presse-, Redaktions- und
Betriebskontakte werden in `packages/shared/src/config/site.ts` gepflegt und auf Seiten nicht erneut hartcodiert.

Die ausgelieferte Schulsystemgrafik wird als bereinigtes SVG ohne Draw.io-Dokumentdaten oder
eingebettete Raster-Fallbacks geführt. Die Content-QA prüft dafür ein Größenbudget von 200.000 Byte
und weist verbliebene Editor- beziehungsweise Rasterdaten zurück. Die bearbeitbare Quelldatei in
`context/` bleibt davon unberührt.

## Verknüpfungen

Folgende Verknüpfungen werden in der Content-QA geprüft:

- `content/themen/*.json`: `federfuehrendesRessort` muss auf ein vorhandenes Ressort zeigen.
- `content/themen/*.json`: `rechtsgrundlagen[].normSlug` muss auf eine vorhandene Norm und `rechtsgrundlagen[].publicationSlug` auf eine vorhandene Verkündung zeigen.
- `content/themen/*.json`: `relatedTopicSlugs` muss auf vorhandene Themen zeigen.
- `content/themen/*.json`: `knowledgeProjectRefs` muss wechselseitig zum Coverage-Register passen.
- `content/presse/mitteilungen/*.json`: `relatedTopicSlugs` muss auf vorhandene Themen zeigen.
- `content/presse/mitteilungen/*.json`: `relatedNormSlugs` muss auf vorhandene Normen zeigen.
- `content/presse/mitteilungen/*.json`: `relatedPressSlugs` muss auf vorhandene Pressemitteilungen zeigen.
- `content/presse/termine/*.json`: `relatedTopicSlugs` muss auf vorhandene Themen zeigen.

`npm run content:check` führt zusätzlich `scripts/check-topic-coverage.mjs` aus. Der Check verlangt
für alle Wissenshub-Projekte und Gegenwartsstände eine redaktionelle Einordnung, prüft die
wechselseitigen Projektbezüge, verhindert eine zweite Startseiten-Themenliste und stellt sicher,
dass am redaktionellen Stichtag mindestens die unter `discoverability.minimumActiveHighlights`
festgelegte Zahl aktueller Themen auffindbar ist. Eine zeitlich begrenzte Spitzenpriorität wird
über `discoverability.editorialLead` mit Thema, Beginn und Ende gepflegt; außerhalb dieses
Zeitraums gilt sie nicht mehr.

Die Content-QA prüft außerhalb von `content/normen/` außerdem verbreitete Paar-, Schrägstrich-,
Sternchen-, Binnen-I- und Unterstrichformen. Öffentliche Personenbezeichnungen werden mit
Doppelpunkt gepflegt.

Interne Links in `verknuepfteLinks`, Dashboarddaten und Fließtext werden nicht vollständig automatisch validiert. Sie sollten nach Änderungen im Browser geprüft werden.

## Empfohlener Ablauf

1. Bestehende Datei als Vorlage nutzen.
2. `slug` und Dateiname konsistent halten.
3. Pflichtfelder vollständig ausfüllen.
4. Verweise auf Ressorts, Themen, Normen und Pressemitteilungen gegen den Bestand prüfen.
5. Bilder unter `public/images/...` ablegen und mit `/images/...` referenzieren.
6. Öffentliche Texte auf behördennahen Ton und technische Begriffe prüfen.
7. `npm run content:check` ausführen.
8. Bei strukturellen Änderungen zusätzlich `npm run check` und `npm run build` ausführen.

### Vollständiger Eingang aus `temp-neu/`

Die Anweisung „`temp-neu` einpflegen“ ist die Kurzform für den vollständigen Eingangsablauf. Er ist
verbindlich in [`docs/EINPFLEGE_PLAYBOOK.md`](docs/EINPFLEGE_PLAYBOOK.md) beschrieben: Klassifikation
des Eingangs, ein Fachzweig je Materialart, die Querschnittspflichten (Beziehungen, Wissenshub,
Coverage, Sprache, Titel-Eindeutigkeit), der Stichtagsblock, die D1-Wirkung, die Abschlussketten,
die Screenshot-Baselines und der Commit-Umfang.

Die vier Punkte, an denen dieser Ablauf erfahrungsgemäß scheitert:

1. **Eine Ausgabe ohne Rechtsvorschrift** wird vom Importer als `recognized-non-normative` erkannt
   und **nicht** geschrieben. Der grüne Lauf bedeutet „nichts getan“; der Verkündungsdatensatz
   entsteht von Hand.
2. **`npm run norms:workflow` ist kein Abschlusslauf.** Er enthält weder `docs:check` noch
   `norms:publications:pdf-sync` noch eine Screenshot- oder D1-Prüfung.
3. **Der Stichtag ist eine Kette.** Ohne den neuen `content/organisation/snapshots/<Stichtag>.json`
   und ohne eine am neuen Stichtag laufende Themen-Hervorhebung wird `content:check` rot.
4. **Generierte Dateien gehören in den Commit** — `knowledge/generated/**` und
   `content/regierung/beteiligungsinventar.json` werden in der CI byteweise verglichen.

Dieser Ablauf verändert oder leert `temp-neu/` nicht. Das Verzeichnis bleibt der wiederverwendbare
Benutzereingang und ist nicht Teil der öffentlichen Auslieferung.

## Schnellreferenz

| Inhalt | Datei oder Ordner | Format |
| --- | --- | --- |
| Themenseite | `content/themen/[slug].json` | JSON-Objekt |
| Ressort | `content/ressorts/[slug].json` | JSON-Objekt |
| Regierungsmitglied | `content/regierung/mitglieder/[slug].json` | JSON-Objekt |
| Regierungsorganisation | `content/organisation/*.json` | normalisierte JSON-Objekte |
| Startseite | `content/portal/home.json` | JSON-Objekt |
| Themen-Coverage | `content/portal/topic-coverage.json` | JSON-Objekt |
| Kabinettsseite | `content/regierung/cabinet-page.json` | JSON-Objekt |
| Beteiligungen | `content/regierung/beteiligungen.json` | JSON-Objekt |
| Beteiligungsinventar | `content/regierung/beteiligungsinventar.json` | erzeugtes JSON-Objekt (nicht von Hand pflegen) |
| Pressemitteilung | `content/presse/mitteilungen/[slug].json` | JSON-Objekt |
| Rede | `content/presse/reden/[slug].json` | JSON-Objekt |
| Termin | `content/presse/termine/[slug].json` | JSON-Objekt |
| Stellenangebot | `content/service/stellen/[slug].json` | JSON-Objekt |
| Service-Seite | `content/service/seiten/[slug].json` | JSON-Objekt |
| Freistaat-Seite | `content/freistaat/[slug].json` | JSON-Objekt |
| Haushaltsperioden | `content/haushalt/perioden.json` | JSON-Objekt (Register) |
| Haushalts-Overlays | `content/haushalt/[periode]/*.json` | JSON-Objekte ohne Beträge |
| Haushaltssnapshot | `data/haushalt/[periode]/` | generiert (`npm run haushalt:sync`) |
| Haushaltsdaten 2025/2026 | `apps/portal/src/lib/haushalt/legacy-2025-2026.ts` | Buildzeitbasiertes TypeScript-Datenmodell aus CSV und Archivblättern |
| Norm | `content/normen/[slug]/` | `meta.json`, `history.json`, `versions/*.json` |
| 15-Punkte-Plan | `content/dashboard/action-plan.json` | JSON-Objekt |
| Gesetzgebungsverfahren | `content/gesetzgebung/[slug].json` | JSON-Objekt |
| Timeline | `content/dashboard/timeline.json` | JSON-Objekt |
