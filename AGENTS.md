# AGENTS.md

## Grundregel

Dieses Repository enthält das Staatsportal und das eigenständige Rechtsportal des fiktiven Ostdeutschen Freistaates. Beide öffentlichen Websites sollen sachlich und staatlich wirken, nicht wie Entwicklerdemos.

Prioritäten:

1. Öffentliches Portal behördennah, ruhig und verständlich halten.
2. Eigenständiges Rechtsportal OstRecht unter `recht.freistaat-ostdeutschland.de` funktional erhalten; `/recht/` im Staatsportal bleibt die Brückenseite.
3. Inhalte möglichst dateibasiert und nachvollziehbar pflegen.
4. Cloudflare-Deploymentlogik respektieren.
5. Keine unnötige neue Architektur oder Bibliothek einführen.
6. Änderungen klein, überprüfbar und passend zum vorhandenen Stil halten.

## Dokumentationsstand

Kanonische Dokumentation (Übersicht in `README.md`, Abschnitt „Dokumentation“):

- `README.md` – Einstieg und Struktur
- `AGENTS.md` – Arbeits- und Redaktionsregeln
- `CONTENT.md` – Inhaltsformate und Pflegewege
- `CONTENT_GAPS.md` – nur tatsächlich offene Quellenlücken und belegte Redaktionsentscheidungen zu
  Quellkonflikten
- `TODO.md` – nur offene technische Arbeiten
- `DESIGN.md` – dauerhafte Gestaltungsregeln
- `docs/` – Runbooks (Deployment, Normworkflow, REVOSax-Import und D1, Haushalt, Kreisreform-Karte, Zuarbeit)
- `knowledge/README.md` für den internen Wissenshub
- der tatsächliche Code- und Content-Zustand
- `context/` als erhaltenes Ausgangs- und Simulationsmaterial

Git ist die Historie: Markdown beschreibt den aktuellen Zustand, dauerhafte Architektur, Bedienung,
Betriebsregeln und tatsächlich offene Arbeiten. Erledigte Aufgaben, gelöste Konflikte, Handoffs,
Zwischenstände und alte Bestandszahlen werden entfernt, nicht als „erledigt“ archiviert; aktuelle
Zahlen liefern Befehle und Audits. `npm run docs:check` prüft kanonische Dokumente, Links und die
TODO-Hygiene.

## Interner Wissenshub

`knowledge/` erschließt den politischen, institutionellen und zeitlichen Zusammenhang der vorhandenen Quellen. Der Hub ist interne Repositorydokumentation und darf nicht über Astro-Routen öffentlich ausgeliefert werden. Er ersetzt weder `content/` noch `Gesetze/` oder das Rechtsportal.

Bestätigte Wissenseinträge benötigen konkrete Quellenreferenzen und, soweit bekannt, Gültigkeitszeiträume. Gesprächswissen bleibt bis zur Prüfung ausschließlich in `knowledge/conversation-candidates.json`. Alte Wiki- und Kontextdateien dürfen nicht ungeprüft als aktueller Stand übernommen werden. Als externe Wikiquelle ist ausschließlich `https://politiksim.miraheze.org/wiki/` zulässig.

Nach Änderungen am Wissenshub zuerst die geprüften Ableitungen erzeugen. Bei einem anschließenden `npm run content:check` ist die separate Konsistenzprüfung darin enthalten.

```sh
npm run knowledge:build
npm run knowledge:check
```

Generierte Dateien unter `knowledge/generated/` werden nicht manuell gepflegt.

## Arbeitsweise

- Bei Review- oder Planungsfragen zuerst den tatsächlichen Repo-Zustand lesen.
- Ist-Zustand und gewünschte Weiterentwicklung klar trennen.
- Bei Strukturfragen konservativ an bestehenden Routen, Komponenten und Content-Modellen orientieren.
- Keine großen Refactorings starten, wenn eine direkte, robuste Änderung reicht.
- Nicht verwandte Änderungen im Working Tree nicht zurücksetzen.
- Neue zentrale Regeln knapp hier oder im passenden Runbook unter `docs/` dokumentieren; keine
  Projektchroniken oder Statusberichte in Markdown anlegen.

## Technik

- Astro
- TypeScript
- Cloudflare Workers
- ein Repository, ein gemeinsamer Daten- und Wissensbestand, zwei öffentliche Anwendungen
- Staatsportal: `freistaat-ostdeutschland.de`, Build `npm run build:portal`, Worker `ostrecht-portal`
- Rechtsportal: `recht.freistaat-ostdeutschland.de`, Build `npm run build:recht`, Worker `ostrecht-recht`
- öffentliche Rechtsrouten liegen auf der Rechtsdomain ohne zusätzliches `/recht/`-Präfix
- Cross-Site-Links werden über `packages/shared/src/lib/portal/routes.ts` und `packages/shared/src/lib/norms/routes.ts` erzeugt; die Origins stammen aus `PORTAL_SITE_URL` und `LAW_SITE_URL`
- Der Maskottchenwettbewerb ist abgeschlossen; das Portal zeigt nur noch das Ergebnis und bindet keine Wettbewerbsspeicher. Bis zum Ablauf der Löschfrist bereinigt ein eigener täglicher Löschworker die private D1 (`FRESSWUERFEL_DB`) und R2 (`FRESSWUERFEL_SKETCHES`); Rückbau danach laut `TODO.md`. Betrieb: `docs/FRESSWUERFEL.md`.
- OstRecht liest Rechtsdaten zur Laufzeit aus Cloudflare D1 (`ostrecht_recht`, Projektion aus `content/` per `npm run norms:runtime:d1-sync`); R2 (`ostrecht_recht_quellen`) archiviert nur unveränderte Rohquellen
- klare Utility-Funktionen statt unnötiger Klassenhierarchien
- Build- und Content-Checks vor Abschluss ausführen, sofern möglich

### Workspace-Struktur

- `apps/portal/`: eigenständige Astro-Anwendung des Staatsportals mit app-lokaler Astro- und
  Wrangler-Konfiguration; Buildausgabe unter `apps/portal/dist/`
- `apps/recht/`: eigenständige Astro-Anwendung von OstRecht mit app-lokaler Astro- und
  Wrangler-Konfiguration; Buildausgabe unter `apps/recht/dist/`
- `packages/shared/`: tatsächlich von mehreren Anwendungen verwendete Komponenten,
  Konfigurationen, Styles, Typen sowie Portal- und Normlogik
- `Gesetze/`, `content/`, `knowledge/`, `data/`, `context/` und `docs/`: gemeinsame kanonische
  Root-Bestände; nicht in einzelne Workspaces verschieben
- `scripts/` und `tests/`: repo-weite Werkzeuge und Prüfungen im Root

Dependencies werden im jeweils nutzenden Workspace deklariert. Die Root-Kommandos bleiben die
öffentliche Bedienoberfläche und leiten bei Bedarf an die Workspaces weiter. Die gemeinsame
`public/`-Quelle wird buildzeitlich nach `apps/portal/.site-public/` beziehungsweise
`apps/recht/.site-public/` aufgeteilt; diese Verzeichnisse sowie die app-lokalen `dist/`- und
`.astro/`-Verzeichnisse sind generiert.

Wichtige Befehle:

```sh
npm run knowledge:build
npm run content:check    # einschließlich Wissenshub
npm run check
npm run test:fast      # schnelle Unit-Tests
npm run test:pr        # Typen, schnelle Tests, beide Builds, Links, SEO und kurze Browserprüfungen am Fixture
npm run test:full      # zusätzlich Audits, Korpus, Fachfälle und Browserkompatibilität am Vollbestand
npm run build
npm run links:check
npm run test:a11y
```

Tests haben je eine Verantwortung (`docs/DEPLOYMENT_RUNBOOK.md`, Abschnitt Testkategorien):
schnelle Unit-Tests unter `tests/` auf synthetischen Fixtures (`tests/helpers/fixture-corpus.ts`),
Korpus-Tests unter `tests/corpus/`, Browser-, Barrierefreiheits- und Layouttests als
Playwright-Specs mit zur Laufzeit abgeleiteten Erwartungen gegen denselben synthetischen Bestand
als D1-Testfixture (Manifest `data/recht/runtime-fixture.json` mit Rollen, Fassungskennungen und
Suchwörtern; redaktionelle Änderungen unter `content/` verändern ihn nicht). Kein Funktionstest nennt Titel,
Abkürzung oder Fundstelle einer realen Norm; Inhaltsinvarianten prüfen die Content-Audits
(`npm run content:check`) generisch über den ganzen Bestand. Innerhalb einer Sammelprüfung wird jede Website höchstens
einmal gebaut; die `*:run`-Varianten arbeiten auf dem vorhandenen Build.

### Auswahl und Sichtprüfung

Wähle Prüfungen nach dem Risiko und nutze zuerst die vorhandenen generischen Fälle.
Prüfe Datenregeln möglichst an den Daten. Playwright ist für echte Bedienwege,
Browserzustände, Layout und Barrierefreiheit da. Begründe vor einem neuen dauerhaften
Browserfall kurz im PR, welcher Fehler wiederkehren kann, welche Prüfung ihn verfehlt
und warum eine schnellere Prüfung nicht genügt. Einzelne Normen, Veröffentlichungen,
Stichtage, neue Seiten, Textänderungen oder gewünschte Designvarianten allein reichen
dafür nicht aus. Halte einmalige Abnahmebeispiele aus der Suite heraus. Ordne Fachfälle
der passenden Gruppe zu und entferne überholte Prüfungen.

Bei sichtbaren Änderungen öffnet Codex die betroffenen Ansichten lokal im Browser,
bedient sie und **betrachtet die temporären Screenshots selbst**. Prüfe Desktop und Mobil,
je nach Risiko auch Zwischenbreiten, Zoom, lange Texte und geöffnete Zustände. Achte auf
Umbrüche, Überlauf, Überdeckung, abgeschnittene Inhalte, sichtbaren Fokus, Abstände und
Lesbarkeit. Behebe Probleme im Auftragsumfang und betrachte die korrigierten Ansichten
erneut. Bei reiner Redaktion genügt eine gezielte Sichtkontrolle bei konkretem Darstellungsrisiko.

Screenshots bleiben außerhalb des Repositories. GitHub Actions verwendet weder
Screenshot-Baselines noch Pixelvergleiche. Benenne technisch unmögliche Sichtprüfungen
und deren Umfang im Abschlussbericht.

## Inhalt und Redaktion

- Deutschsprachige Inhalte mit echten Umlauten.
- Öffentliche Seiten verwenden nutzerorientierte Sprache.
- Architekturbegriffe wie D1, R2, Build, Repository, Fallback, Live-Override oder serverseitige Formularlogik gehören nicht in öffentliche Bürgertexte.
- Öffentliche Texte erklären weder Gestaltung noch Umsetzung der Website. Formulierungen über Platzhalter, Designabsichten, technische Zustände oder die eigene Seitenstruktur vermeiden.
- Geschlechtergerechte Personenbezeichnungen einheitlich mit Doppelpunkt schreiben, zum Beispiel `Bürger:innen` oder `Referent:in`. Keine Paarformen, Sterne, Binnen-I oder Unterstriche verwenden.
- Der Hinweis auf die politische Simulation bleibt sichtbar in der oberen Hinweisleiste und im Footer. Außerhalb dieser festen Hinweise bleiben öffentliche Texte frei von Wiederholungen; das Impressum enthält die erforderliche ausführliche Einordnung des fiktiven Internetangebots.
- Der redaktionelle Stichtag für aktuelle Termine, Rechtsstände, Verfahren und Stellenangebote wird ausschließlich aus `packages/shared/src/config/editorial.json` gelesen. Künftige Termine stehen vor vergangenen; abgelaufene Bewerbungsfristen erscheinen nicht als aktuelle Angebote. Der Stichtag wird mit `npm run norms:advance-reference-date -- --to <Datum> --write` fortgeschrieben (zieht die Statusfelder betroffener Normen mit; ohne `--write` nur Audit).
- Operative technische Begriffe sind in interner Doku und Code zulässig.
- Der erste Staatsrat ging am 21. Juli 2026 aus dem Kabinett Honecker II hervor; seit dem 7. September 2026 amtiert der zweite Staatsrat. Im ersten Staatsrat leitete Max Peterson Wirtschaft und Arbeit, Yannik Schmäle Nachhaltigkeit und Energie sowie Staats- und Grenzsicherheit.
- Thomas Henry Barlow ist seit dem 20. Juli 2026 nicht mehr aktiv. Yannik Schmäle ist seit dem 7. September 2026 Stellvertreter des Staatspräsidenten und Staatsrat für Frieden.
- Kein neues Profil für Gerhardt Lehrmann anlegen.
- Regierungschef, Stellvertretung, Mitgliedschaft, Ämter und Ressortleitungen werden ausschließlich
  aus `content/organisation/` abgeleitet. Personen- und Ressortprofile enthalten diese Felder nicht.
- Änderungen an kanonischen Inhalten erfolgen über geprüfte Branches und Pull Requests. D1 und R2
  sind keine öffentlichen Inhaltsquellen.

## Rechtsportal

Das Rechtsportal ist eine getrennte öffentliche Astro-Anwendung mit `LawLayout.astro` und den
Seiteneinstiegen unter `apps/recht/src/pages/`. Es liest denselben kanonischen Bestand wie das Staatsportal.
Alte Detailadressen unter `/recht/...` werden permanent auf die Rechts-Origin weitergeleitet;
`/recht/` selbst bleibt im Staatsportal eine inhaltliche Brückenseite. Ein Domainwechsel darf keine
Migration der Normdaten oder des Wissenshubs erfordern.

Normen liegen unter:

```text
content/normen/[slug]/
  meta.json
  history.json
  versions/[versionId].json
```

Historische Fassungen sind gespeicherte Fassungen, keine automatisch berechneten Konsolidierungen.
Die öffentliche Fassungsart wird zentral aus Gültigkeitsintervall und redaktionellem Stichtag
ermittelt. `isCurrent` ist nur ein kompatibles Bestandsfeld. Allgemeine Normlinks bleiben dynamisch;
versionsspezifische Links bleiben unveränderlich. PDF- und Anlagenlinks dürfen nur aus belegten
Quellenfeldern entstehen.

Die versionierten HTML-Quellen unter `Gesetze/` sind die regulären Normimportquellen. Ist dieselbe
Ausgabe intern als HTML erkennbar, öffnet der Importer den gleichartigen Markdown-Altbestand nicht.
Nur für Quellen ohne HTML darf der getrennte Legacy-Markdown-Parser gezielt eingesetzt werden; die
Quelle wird dann ausdrücklich als `legacy-markdown-transcription` dokumentiert. Der Import läuft
ohne Schreibflag nur als Audit, schreibt ausschließlich gezielt ausgewählte Quellen und darf
vorhandene Normordner nicht pauschal löschen. Quell-HTML wird nie direkt öffentlich gerendert;
veröffentlicht werden nur validierte strukturierte Normdaten. PDFs dienen bei Altquellen der
visuellen Gegenprüfung, nicht als automatisch importierter Volltext. Soweit eine passende PDF
vorliegt, ist sie auch bei HTML-Quellen zur Kontrolle von Gliederung, Einrückung, Nummerierungsfolge,
Listenfortsetzungen, zitierten Neufassungen, Tabellen und Anlagen heranzuziehen. Fehlende PDFs und
nicht eindeutig auflösbare Strukturkonflikte werden in `CONTENT_GAPS.md` dokumentiert; mehrdeutige
Fälle dürfen im strikten Audit nicht still als geprüft gelten.

Für ausdrücklich geänderte übernommene Stammnormen ist der sächsische Rechtsstand am
1. November 2023 der verbindliche Ausgangspunkt. Amtliche historische REVOSax-Seiten werden nur
über den ausdrücklichen Fetch-Befehl abgerufen und unverändert samt SHA-256 versioniert. Eine
Folgefassung darf nur aus einem redaktionell geprüften Patch-Rezept mit eindeutigem Zielanker,
erwartetem Alttext oder Hash, Trefferzahl, Änderungsquelle und Wirksamkeitsdatum entstehen.
Ein späterer sächsischer Zwischenstand darf nur übernommen werden, wenn ihn eine ostdeutsche
Änderungsvorschrift wörtlich als Ausgangsfassung bezeichnet; der Adoptionsbeleg wird mit dem
zusätzlichen Snapshot gespeichert. Gleichzeitige Änderungen brauchen eine explizite Reihenfolge
und führen zu einer gemeinsamen Folgefassung mit getrennten Historieneinträgen.
Konsolidierung und Build bleiben offline. Passt ein Änderungsbefehl nicht wörtlich auf die
Vorfassung, wird er sinngemäß nach dem erkennbar gemeinten Inhalt angewandt und als
Redaktionsentscheidung in `CONTENT_GAPS.md` belegt (Fundstelle, wörtlicher Befehl, Abweichung,
gewählte Auslegung; maschinenlesbar als `editorialResolutions` des Ziels in
`data/recht/consolidation-sources.json`). Ist kein Inhalt eindeutig erkennbar, bleibt der Befehl
unangewandt und wird ebenso dokumentiert. Ein Sperrstatus (`blockedTargets`) bleibt Fällen
vorbehalten, in denen keine verlässliche Folgefassung entstehen kann. Die Konsolidierung wendet Patch-Rezepte auf den unveränderten
sächsischen Ausgangstext an und leitet erst das Ergebnis mit dem Rechtsüberleitungsadapter über;
`npm run norms:ost:residual-audit` verlangt 0 Reststellen im übergeleiteten Recht und lässt
Sachsen-Bezüge in eigenen ostdeutschen Erlassen nur zu, wenn sie wörtlich in der amtlichen Quelle
unter `Gesetze/` stehen oder eine an den PDF-Hash gebundene Prüfung in
`data/recht/ost-residual-backlog.json` dokumentiert ist.

Mantelbestandteile aus REVOSax werden zweistufig zugeordnet: fail-closed heuristisch
(`scripts/classify-revosax-envelopes.mjs`) und über geprüfte Entscheidungen in
`data/recht/revosax-envelope-decisions.json` (`scripts/resolve-revosax-envelope-defers.mjs`;
jede Entscheidung nennt Zielgesetz, Fundstelle, Beleg und Methode und wird gegen den Artikeltext
verifiziert). Kein blindes Mapping.

D1 ist die Runtime-Projektion (Schema `data/recht/d1/`, Sync `scripts/sync-recht-d1.mjs`); die
verbindlichen Regeln stehen in `docs/REVOSAX_BULK_IMPORT.md`: Projektionsidentität aus dem
Code-Abschluss des Syncs und Base-State-Guard, Äquivalenznachweis statt Annahme bei geänderter
Projektionslogik (kein frei setzbarer Bypass), Budgetprofile für jeden Remote-Lauf, kein
produktiver `--full`-Sync ohne zwingenden Grund, Lasttests nur lokal oder gegen
`ostrecht-recht-staging`, Migrationen lokal → Staging → Produktion, nie automatisch, und
Expand/Contract bei jeder Änderung der Datenform (`docs/DEPLOYMENT_RUNBOOK.md`). Die OstRecht-Laufzeit lädt nie den vollständigen Korpus. Tests
laufen gegen einen lokalen SQLite-Seed (`scripts/d1-runtime-seed.mjs`): Pull Requests gegen das
synthetische Testfixture (`data/recht/runtime-fixture.json`, Bestand aus
`tests/helpers/fixture-corpus.ts`, projiziert ohne `content/`), der Vollbestand bei Laufzeit- und
Projektionsänderungen, als gecachter Seed auch wöchentlich und manuell.

Verkündungen liegen unter:

```text
content/verkuendungen/[slug].json
```

Sie verknüpfen Fundstellen über `entries[].normSlug` und `entries[].versionId` mit gespeicherten
Normfassungen. Norm-JSONs bleiben dadurch unabhängig von später gepflegten Amtsblatt-Ausgaben.

## Haushalt

Das Haushaltsrepo rechnet, das Portal zeigt an (`docs/HAUSHALT.md`). Der Snapshot unter
`data/haushalt/<periode>/` entsteht nur über `npm run haushalt:sync` und wird nicht von Hand
gepflegt; Seiten, Komponenten und Overlays enthalten keine Beträge. Status und Freigabe einer
Periode stehen nur in `content/haushalt/perioden.json`; ein Entwurf erscheint nie als geltender
Haushalt, eine nicht freigegebene Periode nirgends öffentlich. Öffentliche Texte zu Titeln kommen
nur über `content/haushalt/<periode>/freitexte.json`; PDF und Arbeitsmappe werden nur übernommen,
wenn sie keinen dort unterdrückten Text und keine interne Kennung enthalten. Nach der Einbringung
ersetzen die geprüften Originale aus `content/haushalt/<periode>/drucksachen/` die PDF-Ausgaben
der Aufstellung. Für den Import und den Wortlautabgleich gilt `docs/HAUSHALT.md`.

## Eingang aus `temp-neu/`

Die kurze Arbeitsanweisung „`temp-neu` einpflegen“ bezeichnet den vollständigen redaktionellen
Eingangsablauf. Er ist vollständig und verbindlich in
[`docs/EINPFLEGE_PLAYBOOK.md`](docs/EINPFLEGE_PLAYBOOK.md) beschrieben; dieses Playbook ist bei
jedem Eingang zu befolgen, unabhängig davon, ob er Normquellen enthält.

Die tragenden Regeln in Kurzform:

- `temp-neu/` bleibt unverändert als Benutzereingang bestehen. Quellen werden kopiert, nie
  verschoben; kein Datensatz und kein Link zeigt je dorthin.
- Der Eingang wird zuerst klassifiziert. Eine Amtsblattausgabe ohne Rechtsvorschrift wird vom
  Importer erkannt und **nicht** geschrieben; ihr Verkündungsdatensatz entsteht von Hand.
- Für jede Normquelle gilt der kanonische Ablauf aus
  [`docs/NORM_WORKFLOW.md`](docs/NORM_WORKFLOW.md): erst
  `npm run norms:workflow -- --file "…html" --quick`, dann derselbe Lauf mit `--write`. `--quick`
  ist nur eine Zwischenprüfung.
- Ergänze `norms:workflow` um Dokumentation, PDF-Zuordnung, D1-Nachweise und
  Organisations-Snapshot nach Art und Risiko des Eingangs gemäß Playbook.
- Der redaktionelle Stichtag wird nur als geschlossene Kette fortgeschrieben: Audit, laufende
  Themen-Hervorhebung sicherstellen, Schreiblauf, Organisations-Snapshot, Fixture-Stichtag,
  Wissenshub neu erzeugen.
- Widersprüchliche oder fehlerhafte Bildmotive dürfen nicht als amtliche Darstellung erscheinen.

## UI-Stil

- nüchtern
- behördennah
- gut lesbar
- barrierearm
- Jost als Schrift
- ruhige Blau-Weiß-Grün-Anmutung
- Inhaltsklarheit vor Effekten
- Die Startseite priorisiert Suche, häufige Anliegen, gültige Hinweise und aktuelle Reformen vor Veröffentlichungen, Presse und Zuständigkeiten.
- Themenseiten verwenden `compact`, `dossier` oder `application`. Beschluss, geltendes Recht und belegter Vollzug werden einzeln gepflegt. Auskünfte zu konkreten Auswirkungen benötigen eine zugeordnete Rechtsgrundlage (siehe `CONTENT.md`).
- Die Kreisreform gehört in der Hauptnavigation zu „Land & Leute“. Die Startseite und die Themenübersicht führen direkt zur Gebietssuche unter `/kreisreform/#bezirk-suche`.
- Interaktive Karten, Tabellen und Filter müssen auf kleinen Bildschirmen ohne unkontrolliertes horizontales Scrollen nutzbar bleiben.
- Die Kreisreform-Suche muss ohne geöffnete Karte ein textliches Ergebnis liefern; die Karte startet
  auf kleinen Bildschirmen nur nach ausdrücklichem Öffnen.
- Statistik bleibt freiwillig: Nur notwendige Funktionen sind Standard, Webanalyse startet erst nach ausdrücklicher Zustimmung.
- Das Release prüft die tatsächlichen Auslieferungsartefakte mit zentralen Chromium-Wegen.
  Die PR-Prüfung wählt Barrierefreiheit, Layout und Browserkompatibilität nach den betroffenen Oberflächen.
- Hervorhebungen von Themen (`highlightFrom`/`highlightUntil`) sind redaktionelle Entscheidungen
  und werden nicht gesetzt, um ein Layout zu füllen; die Startseite funktioniert mit einer, zwei
  und drei aktiven Hervorhebungen.

## Bei Unsicherheit

Den vorhandenen Code, `README.md`, `AGENTS.md`, `knowledge/` und `context/` heranziehen. Wenn mehrere Wege möglich sind, die einfache, robuste und am wenigsten invasive Lösung wählen.
