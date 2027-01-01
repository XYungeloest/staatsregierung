# Interner Wissenshub

Diese Dateien bilden einen internen, nicht öffentlich ausgelieferten Wissenshub für Menschen,
ChatGPT, Codex und andere Agenten. Der Hub erschließt den vorhandenen Repositorybestand, verknüpft
Quellen, ordnet Gültigkeitszeiträume ein und hält tatsächlich offene Fragen sichtbar.

## Abgrenzung

`content/` enthält öffentliche Websiteinhalte und strukturierte Rechtsdaten.  
`Gesetze/` enthält strukturtragende Importquellen und visuelle Kontrollquellen.  
`context/` enthält historische Ausgangstexte, Entwürfe und Simulationsmaterial.  
`knowledge/` enthält Querverbindungen, Rollenchronologien, Zustände, Projekte, Verfahren,
aktuelle Konflikte, die politische und gesetzgeberische Agenda und Suchkandidaten.

Der Wissenshub ist keine zweite Website und kein Ersatz für das Rechtsportal. Normvolltexte und
öffentliche Seiten werden nicht kopiert.

Aktuelle Normverweise in `current-state.json` mit `normSlug` und `versionId` müssen am zentralen
redaktionellen Stichtag gelten und die entsprechende gespeicherte Fassung als Primärquelle
belegen. `knowledge:check` prüft auch das Gültigkeitsintervall. Historische Fassungsbezüge gehören
in die Zeitleiste oder ausdrücklich datierte Detailzusammenhänge. Der generierte Gesamtkontext
übernimmt Verfassungs- und Organisationszusammenfassungen aus `current-state.json`.

Für das Gesamtprojekt gilt: ein Repository, ein gemeinsamer Daten- und Wissensbestand, zwei
öffentliche Anwendungen. Das Staatsportal unter `freistaat-ostdeutschland.de` und OstRecht unter
`recht.freistaat-ostdeutschland.de` referenzieren denselben Hub; weder Portal- noch Rechtsbuild
liefert `knowledge/` öffentlich aus.

Aktuelle Regierungsbesetzungen werden in `content/organisation/` kanonisch gepflegt;
Knowledge-Einträge referenzieren diese IDs und Quellen, ergänzen aber weiterhin Provenienz,
Zusammenhänge und Zeiträume.

## Einstieg

| Frage | Einstieg |
| --- | --- |
| Wer gehört aktuell dem Staatsrat an? | `current-state.json`, danach `entities/persons.json` |
| Welche Verfassungsfassung galt an einem Datum? | `timeline.json`, `current-state.json`, danach Normhistorie unter `content/normen/` |
| Welche Normen gehören zu einem politischen Komplex? | `projects.json` |
| Welche politischen und gesetzgeberischen Vorhaben sind für die nächste Wahlperiode geplant? | `agenda.json`, danach Rechtsabgleich in `projects.json` und `content/normen/` |
| Welche politische Grundlinie gilt bei Russland, NATO, Ukraine, hybriden Bedrohungen, Aufrüstung oder Friedenspolitik? | `POLITISCHE_GRUNDLINIEN.md`, danach bei konkreten Fällen Tatsachen- und Rechtsabgleich |
| Wie ist der interne Ermittlungs- und Kommunikationsstand zum Drohnenvorfall Leipzig/Halle im September 2026? | `clarifications/2026-09-14-leipzig-halle-drohnenfall.md`, danach `POLITISCHE_GRUNDLINIEN.md`, `proceedings.json` und die einschlägigen Verkündungen |
| Welche Verordnungen, Verwaltungsvorschriften oder Errichtungsakte verlangt das geltende Recht noch? | `implementation-mandates.json`, Arbeitsansicht `VOLLZUGSAUFTRAEGE.md` |
| Welcher Wahlkontext gilt für die 8. Volkskammerwahl? | `agenda.json` sowie `context/programme/roter-aufbruch-2026/README.md` |
| Welche Beteiligungen, AöR und öffentlichen Wirtschafts- oder Vermögensträger bestehen? | `holdings.json` für die Einordnung, `holding-positions.json` für die vollständige Positionsinventur, danach `entities/institutions.json` und die referenzierten Primärquellen |
| Wie entwickelte sich die Regierung seit 2025? | `timeline.json`, `entities/persons.json`, `entities/institutions.json` |
| Welche Verfahren sind offen? | `proceedings.json`, `open-questions.json` |
| Welche Vereinbarungen mit Bund oder Nachbarstaaten bestehen? | `proceedings.json` |
| Welche Aussage stammt nur aus einem Gespräch? | `conversation-candidates.json`; für EAG-Ausspielungen zusätzlich `SOURCE_POLICY.md` |
| Welche Quelle ist für eine Detailfrage maßgeblich? | `SOURCE_POLICY.md`, `sources.json` |

## Dateien

`AUDIT.md` beschreibt den aktuellen Abdeckungsstand, dauerhafte Grenzen und noch offene
Arbeitsfelder.  
`SOURCE_POLICY.md` legt die Quellenhierarchie und das Konfliktverfahren fest.  
`POLITISCHE_GRUNDLINIEN.md` hält redaktionell bestätigte politische Leitlinien fest, insbesondere
für außen-, friedens- und sicherheitspolitische Reaktionsfragen; sie ist weder Rechtsbestand noch
förmlicher Staatsratsbeschluss.  
`schema.json` beschreibt gemeinsame Provenienz- und Rollenfelder.  
`sources.json` enthält stabile Quellen-IDs.  
`current-state.json` enthält ausschließlich den am Stichtag belegten aktuellen Stand.  
`timeline.json` enthält datierte Ereignisse.  
`projects.json` bündelt politische und rechtliche Gesamtkomplexe.  
`agenda.json` enthält ausschließlich geplante politische und gesetzgeberische Vorhaben, den
Wahlkontext des Roten Aufbruchs zur 8. Volkskammerwahl und einen Rechtsbestandsabgleich, damit
bereits verkündete Normen oder bloß herangezogenes westdeutsches Vergleichsrecht nicht als offene
ostdeutsche Gesetzesvorhaben erscheinen.  
`implementation-mandates.json` enthält die Vollzugsaufträge aus dem geltenden und verkündeten künftigen Recht einschließlich ausgewählter Bundesvorschriften: Aufträge
und Ermächtigungen zu Verordnungen, Verwaltungsvorschriften, Satzungen, besonderen Gesetzen und
Abkommen sowie Errichtungs-, Bestellungs-, Plan- und Berichtspflichten, mit ihren Erfüllungsbelegen. Die Stufe `information` bewahrt Termine, erledigte Teilaufträge und
externe Schritte nach der [80-Prozent-Regel](AGENTS.md). Alle Uhrzeiten gelten in Europe/Berlin. Die Arbeitsansicht ist
`VOLLZUGSAUFTRAEGE.md`. Politische Vorhaben gehören weiterhin nur in `agenda.json`.  
`holdings.json` enthält den rekonstruierten Beteiligungsbestand, Träger- und
Gewährträgerpositionen, wichtige mittelbare Beteiligungen, Sondervermögen und die
Rechtsnachfolgelogik seit dem 1. Dezember 2023.  
`holding-positions.json` enthält die maschinenprüfbare Vollinventur der öffentlich belegten
unmittelbaren, mittelbaren und tieferliegenden Positionen. Die Spaltenreihenfolge steht in
`positionFields`; Quellen gelten portfolioübergreifend, jede Zeile besitzt zusätzlich eine
konkrete Fundstelle. Mehrländerpositionen, Fortschreibung und ausdrückliche Ausschlüsse stehen in
eigenen Sammlungen derselben Datei.  
`proceedings.json` enthält Gesetzgebungs-, Vertrags-, Gerichts- und Umsetzungsverfahren.  
`open-questions.json` enthält konkrete, noch ungeklärte Klärungsaufträge.  
`conversation-candidates.json` enthält noch nicht hinreichend bestätigtes Gesprächswissen.  
`entities/` enthält Personen, Institutionen, Parteien und Gebiete.  
`generated/` enthält ausschließlich automatisch erzeugte Dateien.

Das Regierungsprogramm des Roten Aufbruchs wird unter
`context/programme/roter-aufbruch-2026/README.md` politisch und redaktionell erschlossen. Für die
Planungsagenda ist jedoch `agenda.json` maßgeblich, weil dort Programmpunkte gegen den geltenden
Rechtsbestand abgegrenzt und zusätzliche redaktionell bestätigte Vorhaben gesondert ausgewiesen
werden.

## Statuswerte

| Status | Bedeutung |
| --- | --- |
| `confirmed-primary` | durch Primärquelle oder verkündete Norm belegt |
| `confirmed-official` | durch datierte amtliche Simulationsquelle belegt |
| `editorially-confirmed` | durch verbindliche redaktionelle Festlegung bestätigt |
| `derived` | aus mehreren Quellen nachvollziehbar abgeleitet |
| `planned` | politisch geplant oder angekündigt |
| `historical` | für einen abgeschlossenen Zeitraum belegt |
| `superseded` | durch späteren Stand überholt |
| `disputed` | Quellen widersprechen sich aktuell |
| `unverified` | noch nicht hinreichend geprüft |
| `unresolved` | konkrete offene Wirksamkeits- oder Quellenfrage |

Für `agenda.json` gelten zusätzlich eigene Planungsstufen wie `programme`, `conditional-programme`,
`concept` und `drafting`. Diese Planungsstufen beschreiben ausschließlich den Reifegrad eines
Vorhabens und dürfen nicht mit Rechtsgeltung oder einem parlamentarischen Verfahrensstand
verwechselt werden.

## Zeitlogik

Jeder Eintrag besitzt `asOf`. Bekannte Gültigkeitszeiträume werden mit `validFrom` und `validTo`
gespeichert. Unbekannte Daten bleiben `null`. Ein später gespeicherter Datensatz hebt einen älteren
nicht automatisch auf. Historische Amtsbezeichnungen bleiben für historische Ereignisse erhalten.

Der redaktionelle Stichtag ist in `packages/shared/src/config/editorial.json` festgelegt. Ein künftiger, bereits
verkündeter Zustand kann im Hub gespeichert werden, wird aber nicht als gegenwärtig ausgegeben.

Die Agenda folgt einer zusätzlichen Trennung: Wahlprogramm, redaktionelle Idee, konkreter Entwurf,
förmliches Verfahren, Verkündung und praktische Umsetzung sind verschiedene Zustände. Sobald ein
Vorhaben in ein förmliches Verfahren übergeht, gehört dieses Verfahren zusätzlich nach
`proceedings.json`; nach Verkündung ist für die Rechtslage der Normbestand maßgeblich.

## Konflikte

Widersprüchliche Aussagen werden nicht still harmonisiert. Solange der Konflikt offen ist, bleiben
die betroffenen Aussagen über Quellenreferenzen nachvollziehbar, der Status lautet `disputed` und
`open-questions.json` enthält eine konkrete Klärungsfrage.

Nach einer fachlichen Auflösung werden aktive Konfliktmarker und offene Fragen entfernt. Eine
Auflösungsentscheidung bleibt nur dann als dauerhafte technische Provenienz erhalten, wenn sie für
die heutige Datenableitung weiterhin benötigt wird. Eine bloße Historie bereits beseitigter
Konflikte gehört nicht in Audit-, Gap- oder Statusdokumente.

## Generierung und Validierung

```sh
npm run knowledge:build
npm run knowledge:check
```

`knowledge:build` erzeugt deterministisch:

```text
knowledge/AGENDA.md
knowledge/VOLLZUGSAUFTRAEGE.md
knowledge/generated/LLM_CONTEXT.md
knowledge/generated/INDEX.json
```

Zusätzlich erzeugt der Build aus `holding-positions.json` die öffentliche, strikt feldbegrenzte
Projektion `content/regierung/beteiligungsinventar.json`. Sie enthält keine Quellen-IDs,
Fundstellen, Dateipfade, Vertrauenswerte oder internen Notizen und bildet die Datengrundlage für
den Beteiligungsnavigator sowie dessen CSV- und JSON-Download. Die Projektion wird nicht manuell
gepflegt; `npm run holdings:check` prüft ihre Aktualität und Feldfreigabe.

`knowledge:check` prüft JSON, IDs, Quellen, Pfade, Datumswerte, Statuswerte, Verweise,
Rollenintervalle, den Ausschluss ungeprüfter Gesprächsfakten aus dem aktuellen Stand und die
Übereinstimmung der generierten Dateien. `agenda.json` ist eine getrennte Planungsdatei und wird
mit eigenen Planungsstufen geprüft. Verbindliche Simulationsregeln stehen dort unter `simulationRules`. Der Index führt Hauptaufträge einmal und erschließt die Fundstellen von Mantelduplikaten als Suchbegriffe. Neu ausgewertete Landesaufträge nennen die Fassung. `versionEvidence` bindet die Auswertung an den SHA-256-Wert des strukturierten Normkörpers. Geänderte oder abgelaufene Fassungen lösen eine erneute Prüfung aus. Bundesaufträge verweisen auf das unveränderte Original im Quellenregister.

Generierte Dateien werden nicht manuell bearbeitet.

## Gezielte Agentenabfragen

Die Bibliothek `@ostrecht/knowledge-query` erschließt die Wissensdateien lesend. CLI und
lokaler MCP-Server verwenden dieselben Abfragen. `INDEX.json` und `LLM_CONTEXT.md`
liefern weiterhin den Gesamtüberblick. „Intern“ bezeichnet die Nutzung im Repository.
Die Dateien im öffentlichen Git-Repository sind einsehbar.

```sh
npm run --silent knowledge:query -- search_knowledge '{"query":"Verfassung","limit":5}'
npm run --silent knowledge:query -- get_project_context '{"id":"<Projekt-ID>"}'
npm run --silent knowledge:query -- get_legal_state '{"norm":"<Norm-Slug>","version":"<Fassungs-ID>"}'
npm run --silent knowledge:query -- list_open_mandates '{"offset":0,"limit":10}'
npm run --silent knowledge:query -- --help
```

| Abfrage | Eingabe und Ergebnis |
| --- | --- |
| `search_knowledge`, `get_entity`, `get_roles` | Suche über `query`, Sachstand und zeitliche Rollen über `id` |
| `get_project_context`, `get_proceeding` | Projekt- oder Verfahrens-ID mit Rechtsgrundlagen und Quellen |
| `list_open_proceedings` | Aktive Stufen und ausdrücklich ungeklärte Verfahrensausgänge, optional `type` |
| `list_open_mandates` | Offene Pflicht- und Sollaufträge ohne Dubletten, bloße Befugnisse, externe oder nicht prüfbare Schritte, optional `norm` |
| `list_deadlines` | Alle datierten Fristen und Termine, optional `date` (JJJJ-MM-TT, einschließlich beider Grenzen) und `norm`. `open` kennzeichnet einen offenen Auftrag. |
| `trace_sources`, `list_source_conflicts` | Quellen und Fundstellen einer ID bzw. offene Quellenfragen |
| `get_legal_state` | Norm-Slug mit optionaler Fassung, Gültigkeit am redaktionellen Stichtag |
| `analyze_publication_impact` | `publication` als Verkündungs-Slug, Folgebefunde mit Nachweisstufe |

Jede Antwort enthält `referenceDate`, `total`, `items` und `nextOffset` für die nächste
Seite. Je Seite sind höchstens 25 Treffer möglich. Umfangreiche Einzelangaben bleiben über
Quelldatei und Fundstelle auffindbar. Ein Vollzugsbefund übernimmt seinen Prüfstand aus
dem Einzelbeleg oder dem Erhebungsstand des Altbestands. Bei `nicht-pruefbar` liegt der
Nachweis außerhalb des Bestands. Die CLI meldet Eingabefehler mit Exitcode 2, fehlende IDs
oder Fassungen mit 3 und Lesefehler mit 1.

Nach `npm ci` startet `npm run --silent knowledge:mcp` den lokalen stdio-Server. Für einen
MCP-Client lässt sich `node` mit den Argumenten `--experimental-strip-types` und dem absoluten
Pfad zu `packages/knowledge-query/mcp.mjs` eintragen. Der Server liest aus diesem Checkout
und bietet die oben genannten Werkzeuge an.

## Pflegeablauf

1. Neue Primärquelle einpflegen.
2. Bestehende strukturierte Inhalte aktualisieren.
3. Betroffene Wissenseinträge aktualisieren.
4. Bei politischen Zukunftsvorhaben `agenda.json` gegen den geltenden Rechtsbestand abgleichen und nur tatsächlich offene Folgeziele fortschreiben.
5. Timeline-Ereignis ergänzen, wenn das Ereignis selbst dauerhaft relevant ist.
6. Offene Frage schließen oder aktualisieren; gelöste Fragen nicht als erledigte Einträge behalten.
7. `npm run knowledge:build` erzeugt die Ableitungen und prüft das Modell vor und nach dem Schreiben.
8. Den Diff kontrollieren und `npm run knowledge:check` oder bei gemeinsamer Inhaltsprüfung `npm run content:check` ausführen.
9. Weitere Prüfungen nach [Änderungswirkung](../docs/DEPLOYMENT_RUNBOOK.md#änderungsscope) auswählen. Reine Hubänderungen brauchen keinen Website-Build.

## Quellenpflicht

Bestätigte Fakten benötigen mindestens eine `sourceRef`. Reine Gesprächsquellen dürfen nicht in
`current-state.json` stehen. Eindeutige EAG-Ausspielungen sind nach vollständiger Kontextprüfung
kanonische Simulationsquellen; bloße Regierungsanfragen und ungeklärte Chatbeiträge bleiben
Gesprächskandidaten. Anhänge werden visuell gelesen und mit Message-ID sowie Dateiname lokalisiert.
Externe Wikiangaben werden nur mit konkreter Miraheze-Seite oder Revision und nach Quellenabgleich
übernommen.

Politische Programme werden als Planungs- und Kontextquellen behandelt. Sie können `planned`- oder
Agenda-Einträge tragen, aber niemals allein geltendes Recht, einen Parlamentsbeschluss oder den
praktischen Vollzug belegen. Redaktionell aus Gesprächen übernommene Gesetzesideen werden nur dann
in `agenda.json` geführt, wenn ausdrücklich entschieden wurde, sie als ostdeutsches Vorhaben
weiterzuverfolgen; westdeutsche Fremdentwürfe bleiben Vergleichsmaterial, solange keine solche
Festlegung erfolgt.
