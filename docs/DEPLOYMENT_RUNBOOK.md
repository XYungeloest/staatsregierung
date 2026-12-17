# Betriebsrunbook für Veröffentlichungen

Staatsportal und OstRecht werden ausschließlich über den Workflow `Deploy to Cloudflare Workers`
aus dem geprüften Commit auf `main` veröffentlicht. Der Workflow bestimmt aus den geänderten
Pfaden, was gebaut, geprüft und veröffentlicht wird. Ein manuelles Überschreiben eines produktiven
Workers ist kein Wiederherstellungsweg. `main` ist durch das Ruleset „main geschützt“ nur über Pull
Requests mit den Pflichtchecks `classify`, `quality`, `accessibility_smoke` und `browser_smoke`
veränderbar.

## Öffentliche Rechtsrouten

Primäre Bereiche besitzen eigene URLs; Hash-Anker dienen ausschließlich sekundären Sprüngen innerhalb einer Ansicht.
Die fünf Hauptnavigationseinträge sind Sachgebiete, A–Z und Register, Amtliche Veröffentlichungen,
Verfassung (`lawPaths.constitution`, auch auf Fassungsunterseiten aktiv) und Hilfe.
Der Änderungsdienst bleibt als Abschnitt der Startseite mit dem sekundären Ziel `/#aenderungsdienst` erhalten.

- Normtext: `/norm/<slug>/`; Daten: `/norm/<slug>/daten/`; Beziehungen: `/norm/<slug>/beziehungen/`.
- Konkrete Fassung: `/norm/<slug>/version/<versionId>/`, mit den Unterseiten `daten/` und `beziehungen/`.
  Die Version-ID bleibt beim Wechsel erhalten, auch für die momentan geltende Fassung.
- Fassungen und Änderungen: `/norm/<slug>/history/`, unabhängig von einer einzelnen Fassung.
- Register: `/a-z/`, `/a-z/stichwortregister/`, `/a-z/abkuerzungen/`. Nur der Buchstabe wird zwischen
  Ansichten übernommen; Suchfilter und Seitenzahlen gelten jeweils für eine Ansicht.

Die zentralen Helfer liegen in `packages/shared/src/lib/norms/routes.ts`. Neue und interne Links
verwenden diese Ziele. Alte Primärfragmente werden nicht per JavaScript umgeleitet und rechtfertigen
keine duplizierten Inhalte auf der Textseite. Sekundäre Norm-, Absatz- und Publikationsanker bleiben erhalten.
Die Sitemap führt die neuen Ansichten und die nicht geltenden Fassungen entsprechend der bestehenden
Indexierung auf. Explizite Fassungsadressen bleiben unabhängig von ihrem aktuellen Status erreichbar.

## Änderungsscope

Die zentrale Zuordnung liegt in `scripts/classify-change-scope.mjs`
(`tests/change-scope.test.mjs` dokumentiert die Fälle). Sie trennt Deploymentziele von
Verifikationsumfang; unbekannte Laufzeitpfade werden vorsorglich als `shared` behandelt. Ob eine
Datei die D1-Projektion betrifft, wird nicht aus ihrem Verzeichnis geraten, sondern aus dem
Code-Abschluss der Projektion (`scripts/lib/d1-projection-closure.mjs`, siehe
`docs/REVOSAX_BULK_IMPORT.md`): nur Dateien, die `scripts/sync-recht-d1.mjs` tatsächlich erreicht,
und das Schema zählen als Projektionscode; reine Darstellungslogik in denselben Verzeichnissen
(z. B. `config/site.ts`, `norms/origin-presentation.ts`, `norms/display.ts`,
`norms/diff-render.ts`) ist Oberfläche. Ist der Abschluss nicht sicher bestimmbar, gilt
fail-closed die konservative Obermenge dieser Verzeichnisse.

| Scope | Typische Pfade | Produktion |
| --- | --- | --- |
| `docs-only` | Root-Dokumentation, `docs/`, interne Knowledge-Markdown-Dateien | kein Build, kein Deployment; Whitespace- und Dokumentationsstrukturprüfung |
| `ci-only` | Tests, Workflows, Validatoren, Audits, Importer, `Gesetze/`, `data/recht/`, interne Knowledge-Daten | kein Deployment; nur die angeforderten Prüfungen |
| `portal` | `apps/portal/`, portalbezogene Inhalte, Kreisreform, Normen und Verkündungen | Staatsportal, für Rechtsdaten zusätzlich D1-Sync |
| `law` | `apps/recht/`, `packages/recht-*`, `public/assets/recht/` | nur OstRecht |
| `shared` | `packages/shared/`, gemeinsame Buildskripte, Root-Konfiguration, gemeinsame Abhängigkeiten | beide Anwendungen |

Drei weitere Flags bestimmen den Prüfumfang unabhängig vom Deploymentziel:

- **`run_full_corpus_smoke`** – der Smoke läuft gegen den gesamten Rechtsbestand statt gegen das
  Fixture, wenn die Änderung Projektionscode (Code-Abschluss des Syncs einschließlich Stichtag und
  Portalbezügen) oder das D1-Schema, die Kandidatenabfragen der Suche
  (`packages/recht-search/src/search-query.ts`), Seed- und Verifikationswerkzeuge
  (`scripts/sync-recht-d1.mjs`, `scripts/lib/d1-*`, `scripts/d1-runtime-seed.mjs`,
  `scripts/d1-projection-snapshot.mjs`, `scripts/serve-law-worker.mjs`,
  `scripts/verify-recht-d1.mjs`), den Runtime-Store und die Routen mit Datenbankzugriff
  (`apps/recht/src/lib/runtime/`, `apps/recht/src/pages/` außer Hilfe, 404 und robots), die
  OstRecht-Laufzeitkonfiguration oder `package-lock.json` berührt – oder wenn mindestens 25
  Normverzeichnisse geändert sind (`LARGE_CORPUS_CHANGE_THRESHOLD`). Ein manuelles OstRecht-Release
  prüft immer den Vollbestand. Rein visuelle Änderungen (Komponenten, Layouts, Styles,
  Browserskripte, Darstellungslogik außerhalb des Abschlusses, Hilfe- und Fehlerseite) laufen
  gegen das Fixture.
- **`run_corpus_tests`** – die Korpus-Tests (`tests/corpus/`: Projektionsnachweis auf dem
  Fixture, Seed, Referenzindex) laufen nur bei Projektions-, Laufzeit- oder Schemaänderungen, bei
  geänderten Abhängigkeiten, beim Testfixture (Manifest `data/recht/runtime-fixture.json`, Builder
  `tests/helpers/fixture-corpus.ts`, Lader `scripts/lib/runtime-fixture.mjs`) und bei Änderungen an
  diesen Tests selbst. Reine
  Inhaltsänderungen prüfen die Content-Audits (`run_content_check`) und der D1-Sync; die
  schnellen Unit-Tests (`tests/*.test.*`) laufen bei jeder Codeänderung.
- **`run_visual`** – die kritische Screenshot-Auswahl läuft bei Oberflächen-, Layout-, Style- und
  Portalinhaltsänderungen in Pull Requests, nicht bei reinem Normcontent, Dokumentation oder
  Workflows. Der Deploy prüft keine Bilder; die vollständige Inventur läuft geplant und manuell
  (siehe Screenshot-Suite).

Normen und Verkündungen fließen in die statische Suche und Rechtsbrücke des Staatsportals
sowie in die D1-Projektion von OstRecht ein. Der Portal-Worker wird dafür neu gebaut und
veröffentlicht. OstRecht liest die neuen Fassungen aus D1. Ab der Schwelle für umfangreiche
Bestandsänderungen wird der OstRecht-Worker zusätzlich für den Vollbestand-Smoke gebaut.
Die geprüften Builds liegen unter `apps/portal/dist/` und `apps/recht/dist/`.

Das interne Paket `packages/knowledge-query/` erhält die Wissens- und Unit-Prüfung.
Ändern sich im Root-Manifest ausschließlich die internen Agentenbefehle oder im Lockfile
ausschließlich deren eigene SDK-Pakete, weist die CI dies am tatsächlichen Git-Diff nach.
Gemeinsame Abhängigkeiten und ein unbekannter Vergleichsstand durchlaufen die regulären Gates.

## Regulärer Ablauf auf `main`

```text
classify ─┬─ build ───────────────┬─ runtime_smoke ─┬─ deploy
          ├─ d1_seed (Vollbestand)┼─ d1_sync ───────┘
          │                        (Cloudflare D1; bei geänderter Projektionslogik
          │                         Äquivalenznachweis statt Vollprojektion)
```

Screenshots laufen nicht im Deploy: Pull Requests prüfen die kritische Auswahl, die vollständige
Inventur läuft geplant und manuell (`visual-extended.yml`).

1. `classify` bestimmt Ziele und Prüfungen aus dem tatsächlichen Diff und dem mit esbuild
   ermittelten Code-Abschluss. Bei einem Push sucht der Job den zugehörigen gemergten PR aus
   demselben Repository. Ein bestandener `quality`-Job des erfolgreichen PR-Workflows kann
   die Quellprüfungen für diesen Merge belegen. Dafür müssen Basis-Commit, Git-Baum des
   geprüften Checkouts und alle sechs Flags für Inhalte, Wissenshub, beide Typprüfungen, Unit-
   und Korpustests übereinstimmen. Der geprüfte Baum schließt Workflows und Lockdatei ein.
   GitHub liefert den Prüfvermerk als Schritt des konkreten Jobversuchs. Der Job-Summary
   verlinkt den verwendeten Lauf.
2. `build` prüft die Abhängigkeiten bei jedem Release aktuell mit `npm audit` (ab `high`).
   Ohne passenden PR-Nachweis, bei unbekanntem Code-Abschluss, API-Fehler oder manuellem
   Start führt die gemeinsame Action `.github/actions/source-checks` alle für den Scope
   angeforderten Quellprüfungen aus. Den Release-Build erzeugt `main` immer selbst mit den
   Ziel-Origins und der Haushaltsfreigabe. Assets, Links, SEO und Laufzeit-Smokes prüfen
   dieses Artefakt. Das PR-Artefakt gehört ausschließlich zur Vorschau.
3. `d1_seed` läuft parallel zum Build, nur bei `run_full_corpus_smoke`: Seed-Fingerabdruck
   bestimmen, Snapshot aus dem Actions-Cache (`d1-seed-<Fingerabdruck>`) wiederherstellen und
   verifizieren; ohne Treffer genau eine Projektion, danach Snapshot im Cache speichern.
4. `runtime_smoke` lädt den Build, setzt den Seed ein (Vollbestand aus dem Cache oder Fixture; ein
   fehlender Cache-Eintrag führt zu einer Projektion als Rückfall, nie zu einem Abbruch),
   verifiziert die Projektion gegen Git (`norms:runtime:d1-verify --local --fts-integrity`) und
   führt Barrierefreiheits- und Browser-Smoke gegen denselben Worker aus.
5. `d1_sync` verwendet bei `run_d1_sync` den geprüften Bereich
   `--git-diff <D1-Basis> <sha> --budget incremental --recover`. Die gemeinsame Action
   `.github/actions/d1-remote-state` liest Fingerabdruck, Scope und Abschlusszustand
   aus D1. Trägt die Datenbank nach einem ausgebliebenen Release noch eine ältere
   vollständige Projektion, sucht sie den passenden Fingerabdruck unter den letzten
   32 Commits der Hauptlinie vor dem Push (einschließlich Ereignisbasis). Der gesamte
   ausstehende Diff fließt in den Lauf ein. Bei einem bereits ausgerollten Ziel greift
   der No-op. Unbekannte, unvollständige oder nicht sicher zuordenbare Zustände stoppen
   vor dem Schreibzugriff. Der Lauf ist ein No-op, wenn D1
   bereits die Projektionsidentität des Commits trägt; er schreibt inkrementell nur mit
   verifizierter Basis (Base-State-Guard) und fällt sonst auf eine markierte Recovery zurück. Eine
   Vollprojektion führt der automatische Sync nie aus: Entscheidung und Budgetprofil werden vor
   dem Planbau abgeglichen, ein `full`-Beschluss endet fail-closed. Verlangt er die Vollprojektion
   nur wegen geänderter Projektionslogik (Remote-State meldet Exit 3), rechnet der Job zuerst den
   Äquivalenznachweis (`npm run norms:runtime:d1-prove -- --base <D1-Basis> --head <sha>`:
   Basisprojektion aus dem Seed-Cache oder aus einem Worktree des Basis-Commits, Zielprojektion
   aus dem Seed des Laufs, vollständiger Tabellenvergleich) und übergibt ihn dem Sync
   (`--equivalence-proof`): nachgewiesen gleiche Daten übernehmen nur die neue Identität und die
   Laufzeitmetadaten (ohne korpusweite Ableitungen), ein nachgewiesener inkrementeller Umfang
   wird geschrieben – einschließlich der im Nachweis genannten, durch die Logik abweichenden
   Normen (`logicAffectedSlugs`, an die Umfangssignatur gebunden) –, alles andere
   bleibt rot. Dass das auf `main` nicht eintritt, zeigt `d1_token_check` vor dem Merge (siehe
   unten). Migrationen spielt der Workflow nie ein.
6. `deploy` veröffentlicht zuerst OstRecht, danach das Staatsportal, und prüft den
   Produktionsstand (`npm run test:deployment:production`).
Konkurrierende Releases warten in der Actions-Warteschlange. Der automatische D1-Sync
verlangt einen auflösbaren Basis-Commit. Fehlt er, endet der Job vor dem Schreiben.
Ein laut Scope erforderlicher, wegen eines fehlgeschlagenen Vorgängers übersprungener Smoke
oder D1-Sync sperrt das Deployment.

Bei `docs-only` endet der Lauf nach `docs_check`, bei `ci-only` nach den angeforderten Prüfungen.
Ein manuell gestarteter Workflow bietet die Ziele `portal`, `law` und `both` und verwendet
standardmäßig `staging` (vollständige `portal_site_url` und `law_site_url` erforderlich);
`production` ist nur für eine bewusst freigegebene Veröffentlichung zu wählen. Staging von
OstRecht verwendet `npm run deploy:recht:staging` mit der fail-closed erzeugten
`wrangler.staging.json` (`scripts/write-staging-wrangler-config.mjs`).

Die app-lokale `wrangler.jsonc` liefert über `cloudflare.config.ts` auch die Bindungen für Astro.
Der Postbuild prüft die Cloudflare-Ausgabe gegen diese Quelle und überführt die Assets nach
`dist/client`, bei OstRecht zusätzlich die Worker-Module und die aufgelöste
`wrangler.json` nach `dist/server`. Die Release-Prüfungen und Wrangler verwenden genau diese
Artefakte. Die Staging-Bindungen kommen weiterhin ausschließlich aus `env.staging`.

## Pull-Request-Prüfung

`classify`, `quality` (wie `build`, mit PR-Artefakt), `accessibility_smoke` und `browser_smoke`
(zwei parallele Fixture-Jobs) sind die Pflichtchecks des Rulesets; bei `docs-only` werden sie
übersprungen und `docs_check` läuft. Zusätzlich:

- `d1_seed` und `full_corpus_smoke` bei `run_full_corpus_smoke` (Seed aus dem Cache, Verifikation,
  A11y und Browser gegen den Vollbestand);
- `visual` bei `run_visual` im Playwright-Container prüft die zentralen Bedienwege in Firefox
  und WebKit sowie die kritische Screenshot-Auswahl gegen dasselbe Build-Artefakt.
- `d1_token_check` bei `run_d1_sync`: dieselbe D1-Basissuche, dann `--remote-state` für den ausgecheckten PR-Mergebaum gegen Produktion (Identität, gespeicherte
  Identität, Umfang und Entscheidung des künftigen Main-Syncs in Sekunden, kein Sync-Plan, kein
  Schreibzugriff) – grün bei No-op oder verifiziertem inkrementellem Lauf. Meldet er eine nötige
  Vollprojektion (Exit 3), rechnet der Job den Äquivalenznachweis wie `d1_sync` auf `main`
  (Basis-Seed aus dem Cache von `main`, Ziel-Seed aus `d1_seed`, sonst lokale Projektionen) und
  wiederholt den Remote-State mit dem Nachweis: grün, wenn `main` nach dem Merge nur Identität
  oder einen nachgewiesenen inkrementellen Umfang schreibt, rot mit den abweichenden Tabellen,
  wenn tatsächlich eine Vollprojektion nötig ist. Die Schreibberechtigung auf Staging belegt
  `norms:runtime:d1-write-probe` mit Einfügen, Lesen, Löschen und Kontrolllesen in
  `law_ci_write_probe`. Die Action `.github/actions/d1-equivalence` berechnet den Nachweis
  im PR und im Release jeweils gegen die dortigen Commits.
- `preview` für Pull Requests mit Staatsportal-Wirkung, wenn `CLOUDFLARE_PREVIEWS_ENABLED=true`,
  `CLOUDFLARE_API_TOKEN` und `CLOUDFLARE_ACCOUNT_ID` gesetzt sind (Worker-Version mit
  PR-Alias und Versions-Tag `pr-<Nummer>`, durch Cloudflare Access zu schützen). Der
  PR-Build läuft mit `HAUSHALT_VORSCHAU=1`; enthält er nicht freigegebene Haushaltsperioden
  (Marker `apps/portal/dist/haushalt-vorschau.json`), wird keine Vorschau hochgeladen. Ohne solche
  Perioden entsteht kein Marker und die Vorschau wird wie gewohnt hochgeladen.

### Geschlossene Portalvorschauen

Die PR-Prüfung vermerkt die hochgeladene Versionskennung vor dem HTTP-Test im Bot-Kommentar.
So bleibt sie auch nach einem fehlgeschlagenen Erreichbarkeitstest für die Bereinigung verfügbar.
Für die Zugangsbeschränkung gilt die Access-Richtlinie des Workers. In **Workers & Pages →
ostrecht-portal → Access** umfasst **Previews only** die Versionsvorschauen. Die Freigabe lässt
sich mit einem für die Richtlinie nicht zugelassenen Zugang prüfen. [Cloudflare Access für einen Worker](https://developers.cloudflare.com/workers/configuration/cloudflare-access/#protect-one-worker)

Beim Schließen des PR und nach dem erfolgreichen Main-Release seines Merge-Commits prüft
`preview-cleanup.yml` die Versionskennungen im Vorschaukommentar von `github-actions[bot]`.
Für jede Version des Workers `ostrecht-portal` prüft der Job das aktuelle Deployment (auch
bei anteiliger Auslieferung) und die PR-Kennzeichnung der Version. Alte Uploads lassen sich
über die exakte Kennung im Bot-Kommentar und ihre `APP_ENV=preview`-Bindung prüfen.
Eine belegbar fehlende Version ist bereits bereinigt. Eine aktive Version und die von
Cloudflare geschützte neueste Version (HTTP 409, Code 10339) bleiben mit Begründung
im Kommentar. Ein API-, Berechtigungs- oder Zuordnungsfehler lässt den Job fehlschlagen
und erhält die Kennung für den nächsten Versuch.

Bleibt nach dem Release eine Version vorgemerkt, lässt sich die Bereinigung nach einem
weiteren Upload gezielt wiederholen. Im Workflow „Geschlossene Portalvorschau bereinigen“
auf `main` die Nummer des geschlossenen PR angeben. Das Token benötigt auf dem angegebenen
Cloudflare-Konto **Workers Scripts Write**. Für den Bot-Kommentar braucht der Workflow
`pull-requests: write`. [Cloudflare-Version löschen](https://developers.cloudflare.com/api/resources/workers/subresources/beta/subresources/workers/subresources/versions/methods/delete/)

Actions-Caches eines PR-Branches sind nur für diesen Branch sichtbar; `main` liest eigene und
Standardbranch-Caches. Nach dem Merge einer Änderung an den Seed-Eingaben projiziert `main` deshalb
einmal neu und speichert den Snapshot für alle folgenden Läufe und Branches.

## Cloudflare-Plan und D1-Grenzen

Konto und Datenbanken laufen auf **Workers Paid**. Der Nachweis kommt ohne Blick in die Abrechnung
aus: `npx wrangler d1 info ostrecht-recht` nennt die geschriebenen Zeilen der letzten 24 Stunden,
und der kostenlose Plan begrenzt sie hart auf 100.000 je Tag. Messung vom 6. September 2026:
1.636.372 gelesene und 638.256 geschriebene Zeilen, Datenbankgröße 323 MB (Staging ebenso). Eine
einzige Vollprojektion schreibt mehr als das Vierfache des kostenlosen Tageskontingents; sie wäre
dort nicht durchführbar.

Die für den Betrieb maßgeblichen Grenzen (Stand 6. September 2026, Cloudflare-Dokumentation zu D1
und Workers):

| Grenze | Workers Free | Workers Paid | Bezug zum Betrieb |
| --- | --- | --- | --- |
| Geschriebene Zeilen | 100.000 je Tag | 50 Mio. je Monat enthalten, darüber 1,00 $ je Mio. | Vollprojektion vom 3. September 2026: 465.926 Zeilen |
| Gelesene Zeilen | 5 Mio. je Tag | 25 Mrd. je Monat enthalten, darüber 0,001 $ je Mio. | Vollprojektion: 103.403 Zeilen; ein Seitenaufruf liest wenige |
| Datenbankgröße | 500 MB | 10 GB | Produktion und Staging je 323 MB |
| Speicher je Konto | 5 GB | 5 GB enthalten, darüber 0,75 $ je GB-Monat, höchstens 1 TB | zwei Datenbanken, zusammen unter 1 GB |
| Abfragen je Worker-Aufruf | 50 | 1.000 | Normseite mit Fassungen, Historie und Bezügen |
| CPU-Zeit je Anfrage | 10 ms | 30 s voreingestellt, bis 5 min | Rendern großer Normen mit vielen Einheiten |
| Time Travel | 7 Tage | 30 Tage | Rückholfenster nach einer fehlerhaften Projektion |

Die enthaltenen 50 Mio. geschriebenen Zeilen je Monat entsprechen rund hundert Vollprojektionen des
Bestands; der Regelbetrieb schreibt inkrementell und bleibt weit darunter. Das automatische Profil
`incremental` in `data/recht/d1-sync-budgets.json` begrenzt keine Lese- oder Schreibzeilen.
Vollprojektion, Recovery und gezielte Sonderläufe behalten ihre eigenen Budgetgrenzen.

Ein Wechsel des Plans ist eine Kosten- und keine technische Entscheidung: er wird ausdrücklich
veranlasst, nie beiläufig im Zuge eines Releases. Fiele das Konto auf den kostenlosen Plan zurück,
scheiterte zuerst die Vollprojektion am Tageskontingent und danach das Rendern großer Normen an der
CPU-Zeit; beides erscheint als Fehler des Workflows `d1_sync` beziehungsweise als 5xx der Normseite.

## D1-Release-Gate

Ein grüner Pull Request muss nach dem Merge einen grünen Main-Workflow ergeben. Ändert ein PR die
Projektionsidentität, gibt es drei Fälle:

| Fall | Erkennung | Weg |
| --- | --- | --- |
| Inhalte (Normen, Verkündungen, Stichtag, Normbezüge von Themen/Presse) | `d1_token_check`: inkrementell | nichts zu tun; `d1_sync` schreibt inkrementell mit verifizierter Basis |
| Projektionslogik ohne Schemaänderung | `d1_token_check`: Remote-State Exit 3 → Äquivalenznachweis | automatisch: Nachweis `identity` (nur Identität und Metadaten, ohne korpusweite Ableitungsberechnung) oder `incremental` (nachgewiesener Umfang, z. B. abgeleitete Daten und Suchdokumente aller Normen, gegebenenfalls zusätzlich bis zu 250 durch die Logik abweichende Normen vollständig) → grün; Nachweis `full` (abweichende Tabellen werden genannt) → wie Schemaänderung |
| Schemaänderung (`data/recht/d1/`) oder Nachweis `full` | `d1_token_check` rot | Zielprojektion vor dem Merge herstellen, nie danach (unten) |
| Große Inhaltsänderung mit verifiziertem inkrementellem Umfang | `d1_sync` schreibt den geprüften Umfang ohne Zeilenbudget | kein zusätzlicher Freigabelauf allein wegen der Bestandsgröße |

Das automatische Profil `incremental` enthält kein Lese- oder Schreibbudget. Das gilt auch für
umfangreiche Inhaltskorrekturen und nachgewiesene inkrementelle Änderungen der Projektionslogik.
Die Prüfung des Basiszustands, der Äquivalenznachweis und das Release-Gate für echte
Vollprojektionen bleiben unverändert. Eine markierte Recovery verwendet das begrenzte Profil
`recovery`. Für bewusst begrenzte manuelle Läufe stehen die übrigen Profile und explizite
`--max-rows-read`/`--max-rows-written` weiterhin zur Verfügung.

Der Nachweis ist keine Annahme: er projiziert Basis und Ziel vollständig (Seed-Cache oder lokale
Projektion), vergleicht alle Tabellen semantisch (`scripts/lib/d1-projection-compare.mjs`) und
bindet das Ergebnis an Basis- und Ziel-Commit, alte und neue Identität, Scope, Comparator-Version
und den nachgewiesenen Umfang; der Sync prüft jede Bindung, bevor er statt der Vollprojektion
schreibt. Einen frei setzbaren Bypass gibt es nicht. Lokal:

```sh
npm run norms:runtime:d1-prove -- --base origin/main            # Nachweis für HEAD, Ergebnis in .cache/d1-equivalence/
npm run norms:runtime:d1-sync -- --remote-state --git-diff origin/main HEAD --budget incremental --equivalence-proof .cache/d1-equivalence/proof-<…>.json
```

Ist eine Vollprojektion tatsächlich nötig (Schema, Nachweis `full`), wird die Zielprojektion vor
dem Merge hergestellt:

1. Migration und Projektion zuerst lokal (`--local --apply-schema`, `d1-verify --fts-integrity`).
2. Staging auf den Zielstand bringen (`--full --budget full --database ostrecht-recht-staging`,
   Migration zuerst), `d1-verify --fts-integrity`, Staging-Worker deployen und die Kernrouten
   prüfen.
3. Produktion außerhalb der Nutzungszeiten mit demselben Lauf auf den Zielstand bringen und
   verifizieren; der alte Worker liest die neue Projektion bis zum Deployment nur, wenn die
   Datenform nach Expand/Contract abwärtskompatibel ist.
4. `d1_token_check` erneut starten: er meldet No-op. Erst dann mergen; `d1_sync` auf `main` ist
   ein No-op, das Deployment folgt ohne manuellen Reparaturschritt.

Ein Squash-Merge behält die Projektionsidentität des PR-Heads, weil sie nur aus Dateiinhalten
berechnet wird.

## CI-Laufzeitumgebung

Alle GitHub-hosted Linux-Jobs verwenden explizit `ubuntu-26.04`. Ein Wechsel des beweglichen
Labels `ubuntu-latest` ändert dadurch die Release-Umgebung nicht unbemerkt. Node.js wird über
`actions/setup-node` installiert; die Workflows hängen nicht von der vorinstallierten Node-Version
ab. Der `node_modules`-Cache unterscheidet Linux-Distribution und Versionsnummer zusätzlich zu
Architektur, Node-Version und Lockdatei. Native Abhängigkeiten werden damit weder zwischen
Ubuntu-Versionen noch zwischen Host und abweichendem Container wiederverwendet.

Die Screenshot-Suite bleibt im exakt zur Lockdatei passenden Playwright-Container mit
`-noble` (Ubuntu 24.04), auch auf einem Ubuntu-26.04-Host. Diese feste Rendering-Umgebung gehört
zu den Linux-Baselines. Playwright wird exakt versioniert; vor einem Update muss das passende
`v<Version>-noble`-Image für die Runner-Architektur veröffentlicht sein. Ein npm-Release allein
ist dafür kein Nachweis. Ein Wechsel auf `-resolute` ist eine eigenständige Änderung mit Sichtprüfung
und neuem striktem Vergleich; ein Runner-Upgrade ist dafür kein Anlass. PR- und
Release-Smokes verwenden denselben Noble-Container mit vorinstalliertem Chromium und der
Node-Version aus `mise.toml`. Der eigenständige wöchentliche Vollbestand-Smoke prüft
Chromium zusätzlich direkt auf dem Ubuntu-26.04-Host.

## D1-Seed-Cache

Der lokale D1-Seed ist ein SQLite-Snapshot mit deterministischem Fingerabdruck
(`scripts/d1-runtime-seed.mjs`, Details in `docs/REVOSAX_BULK_IMPORT.md`):

| Fall | Ablauf |
| --- | --- |
| Cache-Treffer | Fingerabdruck bestimmen → Snapshot wiederherstellen → Manifest, Tabellen, Identität, Scope, `sync_state`, Zähler und FTS5-Integrität prüfen → in Miniflare einsetzen → Wrangler liest die Identität → Smoke. Keine Projektion. |
| Cache-Miss | Fingerabdruck bestimmen → genau eine Projektion (`node:sqlite`) → dieselbe Verifikation → Snapshot im Cache speichern → einsetzen → Smoke. |

Der Fingerabdruck ändert sich nur, wenn Projektionscode (Code-Abschluss des Syncs), Migrationen,
Rechtsbestand, Portalgrundlagen, Stichtag, Seed-Werkzeuge oder die Versionen von wrangler,
miniflare und workerd sich ändern; CSS, Komponenten, Darstellungslogik außerhalb des Abschlusses
(Herkunftsbadges in `norms/origin-presentation.ts`, Zielbezeichnungen in `config/site.ts`,
Datumsformat in `norms/display.ts`), Tests oder Dokumentation ändern ihn nicht. `npm run norms:runtime:d1-seed-fingerprint -- --json
--ref <Commit>` bestimmt ihn für einen Basis-Commit (Cache-Schlüssel des Äquivalenznachweises). Der Job-Summary jedes
Laufs zeigt Status (`restored`/`built`), Projektions-, Verifikations- und Einsetzdauer sowie die
Laufzeiten von Build, Verifikation, A11y und Browser. Der Workflow `OstRecht-Vollbestand-Smoke`
läuft wöchentlich und manuell mit demselben Cache; `refresh_seed` erzwingt die Projektion.

Laufzeitziele (Richtwerte, keine harten Grenzen):

| Szenario | Ziel |
| --- | --- |
| Pull Request, reine Oberfläche (Fixture, kritische Screenshots) | unter 10 Minuten bis zu den Pflichtchecks |
| Pull Request mit Inhalts- oder Laufzeitänderung (Korpus-Tests, Vollbestand) | unter 15 Minuten bis zu den Pflichtchecks |
| Pull Request mit Äquivalenznachweis (`d1_token_check`) | Nachweis unter 20 Minuten, kein Pflichtcheck |
| Release auf `main`, Fixture | unter 20 Minuten bis zum Deployment |
| Release auf `main`, Vollbestand mit Cache-Treffer | Seed unter 1 Minute; Gesamtlauf unter 25 Minuten |
| Release auf `main`, Vollbestand mit Cache-Miss | Projektion parallel zum Build; Gesamtlauf unter 30 Minuten |
| Release auf `main` mit Äquivalenznachweis | `d1_sync` unter 25 Minuten; kein produktiver Rebuild bei gleichen Daten |

## Fassungs-PDF im Worker

`/norm/<slug>/version/<versionId>/fassung.pdf` erzeugt die Portalfassung einer Fassung bei der
Anfrage im Worker (`apps/recht/src/lib/pdf/`, kein Buildartefakt, keine Abhängigkeit, keine
zusätzliche Bindung). Die Antwort wird über `caches.default` am Rand zwischengespeichert; der
Schlüssel enthält den Wert der Metadatenzeile `projection_fingerprint` aus `law_runtime_meta`
(Dateivariante: `files`), sodass jeder Sync den Zwischenspeicher entwertet und geänderte
Bezeichnungen oder Vollzitate nie veraltet ausgeliefert werden. Ohne Cache-API – `astro dev` ohne
Wrangler – wird jede Anfrage neu erzeugt. Kopfzeilen der Antwort: `application/pdf`,
`Content-Disposition: inline`, `Cache-Control: public, max-age=300, s-maxage=86400`, `ETag` aus
Fingerabdruck und Fassungskennung sowie `X-Robots-Tag: noindex` (die erzeugten Dateien gehören
nicht in den Suchindex und stehen nicht in der Sitemap).

Betriebswerte (lokal gemessen, Node 22): eine Fassung mittlerer Größe unter 5 ms; eine
synthetische Fassung in der Größenordnung der größten realen Fassung (1,3 Mio. Zeichen, 7.840
Blöcke) 383 Seiten, 387 KiB, rund 180 ms Laufzeit und 240 ms CPU. Das liegt weit unter dem
CPU-Limit des belegten Workers-Paid-Plans; eine Obergrenze für Seitenzahlen ist deshalb nicht
gesetzt. Fehlt `CompressionStream`, bleiben die Inhaltsströme ungepackt und die Datei wächst
etwa um den Faktor drei.

## Datenform der D1-Projektion ändern (Expand/Contract)

Die Projektion nach Cloudflare D1 läuft vor dem Worker-Deployment; für die Dauer bis zum
Deployment liest der bereits veröffentlichte Worker die neue Projektion. Ein Worker, der neue
Felder oder Formate noch nicht kennt, zeigt in diesem Fenster fehlende Werte. Deshalb gilt für jede
Änderung an Suchdokumenten, Metadatenzeilen, Spalten oder JSON-Feldern der Projektion:

1. **Expand:** Der Worker versteht alte und neue Datenform; neue Felder werden additiv gelesen,
   fehlende Werte fail-safe dargestellt (Beispiel: unbekannte Rechtsherkunft wird als „Herkunft
   ungeklärt“ gezeigt, `apps/recht/src/scripts/search-page.ts`). Beispiel aus der Suche: die
   Treffereinheiten tragen ihre Überschrift nicht mehr im Text (`collectBodyContent`), und je
   geltender Fassung kommt eine Metadateneinheit hinzu. Der Worker schneidet einen noch
   gespeicherten Überschriftvorspann zur Laufzeit ab (`buildSearchSnippet`) und kommt ohne die
   Metadateneinheit aus – nur der Suchbereich „Nur nach Metadaten und Fundstellen“ und die
   Fundstellensuche über Verkündungsaliasse greifen erst nach der Vollprojektion. Der
   Antwortvertrag von `/api/suche.json` ist gleichzeitig gewechselt: die Suchseite hängt `v=2`
   an ihre Anfrage und behandelt eine Antwort ohne `hits` als Ladefehler mit einer Wiederholung,
   damit bis zu zehn Minuten alte Cache-Antworten nie in die neue Seite laufen.
2. **Migrate:** Die Projektion wird auf die neue Form umgestellt (bei Umbenennungen als
   Übergangsprojektion, die alte und neue Felder parallel schreibt). Schema-Migrationen zuerst
   lokal, dann Staging, dann Produktion.
3. **Contract:** Erst nach erfolgreichem Rollout beider Seiten wird die Altkompatibilität entfernt.

Ein Release darf nie gleichzeitig eine neue Datenform einführen und einen Worker voraussetzen, der
sie erst mit demselben Release lesen kann. Der Vollbestand-Smoke prüft den neuen Worker gegen die
neue Projektion, nicht den alten Worker; die Übergangsregel ersetzt er nicht.

## Fehlerklasse bestimmen

| Fehlerklasse | Erkennbar an | Nächster Schritt |
| --- | --- | --- |
| Inhalt oder Wissenshub | `content:check`, Normaudit, Knowledge-Check oder generierte Dateien schlagen fehl | Daten und Quelle im PR korrigieren; Validator nicht abschwächen |
| Dokumentation | `docs:check` meldet fehlende kanonische Dokumente, tote Links oder erledigte TODO-Einträge | Verweise korrigieren, Erledigtes entfernen |
| Typen oder Build | `astro check`, Unit-Test oder Build schlägt fehl | Fehler im selben Branch reproduzieren und über Korrektur-PR beheben |
| npm audit | Befund ab Stufe `high` | Abhängigkeit aktualisieren; eine vorübergehend nicht behebbare Ausnahme mit Advisory, Nutzung, Risiko und Prüftermin in `TODO.md` |
| npm audit (Registry) | Wrapper meldet nach drei Versuchen „Registry nicht erreichbar“ | Lauf erneut starten; kein Codefehler |
| D1-Seed | Seed-Verifikation lehnt einen Snapshot ab | Snapshot wird verworfen und neu projiziert; bei wiederholter Ablehnung Seed-Werkzeuge und Migrationen prüfen |
| Browser oder Barrierefreiheit | Link-, SEO-, Accessibility- oder Browser-Test schlägt fehl | betroffene Route und Viewport aus dem Testbericht prüfen |
| Visuelle Regression | `visual` schlägt fehl | Testbericht (Artefakt `visual-report`) sichten; bei beabsichtigter Änderung Linux-Baselines erneuern (`npm run test:visual:update:linux -- --site law`, ohne Docker Workflow „Screenshot-Baselines erneuern“ und `npm run test:visual:baselines:apply -- --run <Lauf-ID>`), sichten und committen, nie stillschweigend |
| D1-Sync | Remote-State meldet Release-Gate (Nachweis `full` oder Schema), Recovery-Budget überschritten oder Basis nicht verifiziert | D1-Release-Gate vor dem Merge ausführen (Vollprojektion zuerst gegen Staging); Workflow erst nach No-op mergen |
| Cloudflare-Upload | alle Prüfungen grün, aber `deploy` schlägt fehl | Token, Account-ID, Worker-Konfiguration und Wrangler-Ausgabe prüfen; keine lokale Ersatzveröffentlichung |
| Nachkontrolle | Workflow grün, aber Commitkennung oder Route stimmt nicht | letzte tatsächlich ausgelieferte Kennung feststellen und Deployment erst nach Ursachenklärung erneut anstoßen |

## Testkategorien und lokale Prüfschleifen

Jeder Test hat genau eine Verantwortung; derselbe Sachverhalt wird nicht auf mehreren Ebenen
wiederholt:

| Kategorie | Ort | Zweck | läuft |
| --- | --- | --- | --- |
| schnell / Unit | `tests/*.test.{ts,mjs}` | reine Funktionen, Parser, Scope, Fingerabdruck, Abschluss, Nachweisbindung, Store- und Projektionsverhalten auf dem synthetischen Bestand (`tests/helpers/fixture-corpus.ts`) – kein Vollbestand, kein Worker | bei jeder Codeänderung, lokal in Sekunden (`npm run test:fast`) |
| Korpus | `tests/corpus/` | Abnahmefälle der Projektionsidentität auf dem Fixture, Seed-Werkzeug gegen die lokale D1, Referenz- und Empfehlungsindex auf einer Stichprobe | bei Projektions-, Laufzeit- und Schemaänderungen, wöchentlich (`npm run test:corpus`) |
| Content-Audit | `content:check` (Import-Audit, REVOSax-Audit, Konsolidierung, Schemas, Metadaten, Ableitungen, Reststellen, Themen, Wissenshub, Haushalt), `test:links:run`, `test:seo:run` | generische Invarianten des gesamten Rechtsbestands: Quellenhashes, Referenzen, Gültigkeitsintervalle, Vollzitate, Herkunft, keine Import-Artefakte | bei Inhalts- und Pipeline-Änderungen, wöchentlich; Links und SEO nach jedem Build |
| Laufzeit / Browser | `tests/browser-smoke.spec.ts`, `tests/holdings-navigator.spec.ts` | echte Nutzerwege gegen den gebauten Worker; Erwartungen aus Such-API, Vorschlägen, Verkündungsindex und ausgelieferten Daten (`tests/helpers/law-runtime.ts`). Dazu die Zählkonsistenz der Suche: die Überschrift nennt `total`, angezeigte und verbleibende Treffer ergeben zusammen dieselbe Zahl, je Suchzustand geht genau eine Anfrage hinaus, und die Verzeichniszahlen (`/gesetze/`, `/verordnungen/`, `/verwaltungsvorschriften/`, `/foerderrichtlinien/`, Herkunftsübersicht des A–Z) stimmen mit `total` derselben Grundmenge überein | Pflichtcheck (Fixture), wöchentlich Vollbestand |
| Barrierefreiheit | `tests/accessibility.spec.ts` | axe und Fokusindikator auf Seitenrollen (Normseite je Herkunft, Vergleich, Historie, Suche, Verkündung, Fehlerseite) | Pflichtcheck |
| Visual | `tests/visual.spec.ts` | Layout und Design (kritisch / breit) einschließlich horizontalem Überlauf, keine funktionalen Assertions | bei Oberflächenänderungen |
| Vollbestand | `full_corpus_smoke`, Workflow „OstRecht-Vollbestand-Smoke und Korpus-Audit“ | Datenintegrität, Suche und D1 über den echten Bestand; vollständige Content-Audits und Korpus-Tests | bei relevanten Änderungen, wöchentlich, manuell, vor größeren Releases |
| Browsermatrix | `test:browsers:run` | Browser-Smoke und Beteiligungsnavigator in Firefox und WebKit | manuell |
| Gezielte Browserprüfung | `test:browsers:compat` auf vorhandenem Build, im CI mit dem Fixture | Haupt- und Mobilnavigation, Escape und Fokus, Dossier- und Rechtsgruppennavigation, Fachanwendungs-Sprungziele, Suchfilter und Normgliederung in Firefox und WebKit | bei Oberflächenänderungen im PR und lokal |

Jeder Test schützt eine dauerhafte Invariante des aktuellen Systems, keinen historischen
Einzelstand:

- **Verhaltensinvarianten** (Unit, Browser, Barrierefreiheit) laufen auf bewusst gebauten
  Fixtures oder zur Laufzeit abgeleiteten Daten. Kein Funktionstest nennt den Titel, die Abkürzung
  oder eine Fundstelle einer realen Norm; eine redaktionelle Korrektur oder Umbenennung einer Norm
  bricht keinen Unit-, Browser- oder Screenshot-Test. Das D1-Testfixture der Browser-,
  Barrierefreiheits- und Screenshot-Tests ist derselbe synthetische Bestand wie in den Unit-Tests
  (`tests/helpers/fixture-corpus.ts`; Manifest `data/recht/runtime-fixture.json` mit Rollen,
  Fassungskennungen, Verkündungsrollen und Suchwörtern, das `tests/runtime-fixture-manifest.test.ts`
  gegen den Builder hält). Die Specs lesen Rollen statt Slugs (`tests/helpers/law-runtime.ts`:
  `fixtureRole`, `fixtureVersion`, `fixturePublication`, `fixtureSearchWord`); fehlt eine Rolle, ist
  das Fixture zu ergänzen, nicht der Test.
- **Inhaltsinvarianten** (Quellen unverändert, Referenzen aufgelöst, Intervalle lückenlos,
  Vollzitate ausgeschrieben, Herkunft widerspruchsfrei, keine Import-Artefakte, keine
  Sachsen-Reststellen) prüfen die Content-Audits generisch über den gesamten Bestand – nicht als
  Einzeltests auf bekannte Werte.
- **Historische Einmaltests** (Import- und Migrationsschritte, konkrete Reihenfolgen eines
  Releases, Wortlaut einzelner Berichtigungen) werden nicht dauerhaft mitgeführt; Git enthält die
  Geschichte. Wer einen solchen Fall absichern will, formuliert ihn als generische Invariante oder
  prüft ihn manuell mit den Audits.

Für eine Änderung an einer einzelnen Norm laufen dadurch: die Content-Audits (rund eine Minute
über den Bestand, keine Tests auf bekannte Werte), der D1-Sync für die betroffene Norm, die
Browser- und Barrierefreiheits-Smokes gegen das Fixture – und nicht die Korpus-Tests. Die
vollständigen Audits und Korpus-Tests laufen bei Import-, Schema- und Projektionslogik, wöchentlich
und manuell vor größeren Releases.

Lokale Befehle (jede Website wird höchstens einmal gebaut; die `*:run`-Varianten arbeiten auf dem
vorhandenen Build):

```sh
npm run test:fast     # Typen nicht enthalten: reine Unit-Tests in Sekunden
npm run test:pr       # Typen, schnelle Unit-Tests, ein Build, Links, SEO, A11y- und Browser-Smoke (Fixture), kritische Screenshots
npm run test:full     # zusätzlich docs:check, content:check, Korpus-Tests, breite Screenshot-Inventur
SITE_TARGETS=law npm run test:pr   # nur OstRecht in den Build-nachgelagerten Prüfungen
```

`test:pr`, `test:full`, `test:visual` und `test:a11y` bauen mit `HAUSHALT_VORSCHAU=1` (nicht
freigegebene Haushaltsperioden mit `noindex` und Vorschauhinweis); `links:check`, `seo:check` und
`test:browsers` bauen in Produktionsform. `deploy:assets:check` umfasst den Freigabe-Guard
`scripts/check-haushalt-release.mjs` (`docs/HAUSHALT.md`).

`test:pr` setzt `OSTRECHT_D1_FIXTURE` auf das Testfixture; ein kleiner Oberflächen-Change
projiziert weder den Vollbestand noch erzeugt er Hunderte Screenshots. Die Komfortbefehle
`links:check`, `seo:check`, `test:a11y`, `test:browsers` und `test:visual` bauen selbst und sind für
Einzelaufrufe gedacht, nicht für Sammelprüfungen.

## Screenshot-Suite

Die Screenshot-Suite prüft Layout und Design – CSS-Regressionen, falsche Abstände, verschwundene
Elemente, Überläufe, kaputte Breakpoints –, nichts, was Browser-Smoke, Barrierefreiheitstest oder
die Messungen am Ende von `tests/visual.spec.ts` bereits sehen.

**Ein Bild prüft eine visuelle Rolle, nicht einen bestimmten Inhalt.** Drei Regierungsmitglieder,
fünf Haushaltsseiten oder sieben Normseiten zeigen dieselbe Rolle mit anderen Daten; sie erzeugen
keine zusätzliche Regressionsdeckung, nur Bilder, die bei jeder Inhaltspflege veralten. Wer ein
Motiv aufnimmt, benennt deshalb, welche eigene visuelle Regression nur dieses Bild zeigt. Was der
Aufbau leistet – Überlauf, Schrifttokens, Rasterspalten, sichtbare Navigation, Fokus, Anker,
Blätterung –, gehört in eine Messung oder einen DOM-Test, nicht zusätzlich in ein Pixelbild.

Viewports: `desktop-wide` (1440) und `mobile-390` als Standard, `desktop-schmal` (1152 = 72 rem) nur
für Motive mit eigenem Verhalten im Band 64–80 rem (zweizeiliger Kopf beider Websites, zweispaltiger
Normarbeitsbereich). Ein Tablet-Viewport existiert nicht: bei 768 px sind beide Köpfe im
Menüzustand, das Bild wiederholte `mobile-390`.

Zwei Stufen (`tests/visual.spec.ts`):

- **visual-critical** (`npm run test:visual:critical`, Tag `@critical`): die Auswahl für Pull
  Requests – je Website Rahmen, Suche und eine Rolle mit eigenem Verhalten im schmalen Band.
- **visual-extended** (`npm run test:visual:extended`): alle Motive. Läuft **ausschließlich**
  geplant (wöchentlich) und manuell über `visual-extended.yml`, nicht im Deploy: ein veraltetes
  Bild ist kein Grund, den Release-Workflow rot zu färben.

Kanonische Plattform ist Linux: versioniert sind nur `-linux.png`-Baselines aus dem
Playwright-Container. Auf macOS laufen dieselben Tests funktional (Seitenaufbau, Überlauf,
Interaktion) ohne Pixelvergleich; `OSTRECHT_VISUAL_STRICT=1` erzwingt ihn. Die OstRecht-Motive
zeigen den synthetischen Fixture-Bestand. Beide Screenshot-Befehle wählen ihn auch lokal aus,
einschließlich der letzten Stufe von `test:full`. Die vorangehenden Browser- und
Barrierefreiheitstests laufen weiterhin standardmäßig am Vollbestand. Die Baselines ändern sich mit dem Builder
`tests/helpers/fixture-corpus.ts` (dann einmal erneuern), nicht mit redaktionellen Änderungen unter
`content/normen`. Bei einer beabsichtigten
Oberflächenänderung wird die Suite zunächst rot – das ist ihr Zweck; die Baselines werden dann mit
einem Vorgang erneuert:

```sh
npm run test:visual:update:linux -- --site law                   # Docker: Container wie in CI, Build, Fixture-Seed, Update, strikter Vergleich
npm run test:visual:update:linux -- --site portal --critical      # nur die kritische Suite
npm run test:visual:update:linux -- --grep "Komponenten-Basislinien: norm"   # einzelne Tests
```

Ohne Docker: Workflow „Screenshot-Baselines erneuern“ (Website, Suite, Muster wählbar; prüft die
Auswahl direkt strikt gegen die neuen Baselines), danach
`npm run test:visual:baselines:apply -- --run <Lauf-ID>`. In beiden Fällen bleiben Sichtprüfung
und Commit bewusst manuell; die normale PR-CI aktualisiert nie Baselines. Instabile Screenshots
werden über Wartebedingungen, blockierte externe Requests, feste Schriften und gezielte Masken
stabilisiert – nicht über eine größere Pixeltoleranz (`maxDiffPixelRatio` 0,005 bleibt).

## Letzten ausgelieferten Commit feststellen

Die HTML-Seiten tragen `meta[name="build-commit"]`; alle ausgelieferten Routen tragen zusätzlich
`X-Portal-Commit`:

```sh
curl -fsSI https://freistaat-ostdeutschland.de/ | sed -n '/^x-portal-commit:/Ip'
curl -fsS https://freistaat-ostdeutschland.de/ | grep -o 'meta name="build-commit" content="[0-9a-f]\{40\}"'
curl -fsSI https://recht.freistaat-ostdeutschland.de/ | sed -n '/^x-portal-commit:/Ip'
curl -fsS https://recht.freistaat-ostdeutschland.de/ | grep -o 'meta name="build-commit" content="[0-9a-f]\{40\}"'
```

Für jedes Ziel liegt unter `/build-info.json` das Manifest mit Commit, Build-ID,
UTC-Erzeugungszeit und redaktionellem Stichtag. OstRecht nennt zusätzlich den Fingerabdruck
der erwarteten Vollprojektion, soweit ihr Code-Abschluss bestimmbar ist.
`/api/projektionsstand.json` liefert den Fingerabdruck der abgeschlossenen Vollprojektion aus D1.
Bei einer fehlenden oder laufenden Projektion antwortet die Route mit HTTP 503.

Die Produktionsnachkontrolle vergleicht das Manifest mit dem heruntergeladenen Freigabeartefakt,
die Kennungen in den Routenheadern mit dem HTML und bei OstRecht einmalig den aktuellen
D1-Stand mit der erwarteten Projektion. Spätere reine Datensyncs haben einen eigenen Lebenszyklus.
Je Ziel enthält das Actions-Artefakt `release-evidence-<Lauf>-<Versuch>` den geprüften Build,
das Ergebnis und den Zeitpunkt der Beobachtung. Die Aufbewahrung beträgt 90 Tage.
Bei gesetztem `SOURCE_DATE_EPOCH` verwendet ein lokaler Build die angegebene Unix-Zeit.

Für einen späteren Vergleich kann `EXPECTED_PORTAL_BUILD` oder `EXPECTED_LAW_BUILD` auf
das freigegebene Manifest oder den zugehörigen Nachweis zeigen. Die Prüfung verwendet den
Stichtag aus diesem Artefakt. Beispiel für einen Portalvergleich mit dem lokalen Git-Stand:

```sh
PORTAL_SITE_URL=https://freistaat-ostdeutschland.de LAW_SITE_URL=https://recht.freistaat-ostdeutschland.de \
DEPLOY_TARGETS=portal EXPECTED_PORTAL_BUILD=/pfad/zum/nachweis/portal.json \
REPOSITORY_COMMIT="$(git rev-parse HEAD)" npm run test:deployment:production
```

`expected` bestätigt die Freigabe. `repository-pending` bestätigt dieselbe Freigabe und
kennzeichnet einen nachweislich jüngeren Repository-Commit. `deployment-incomplete` meldet
eine unerreichbare Route oder einen erkennbaren Vorgängerbuild. `inconsistent` meldet
widersprüchliche Kennungen oder Daten. Die beiden letzten Zustände haben Exitcode 1.
Für Abstammungsvergleiche müssen beide Commits in der lokalen Git-Historie vorliegen.
`VERIFY_RELEASE_PROJECTION=1` schaltet den Vergleich mit der aktuellen D1-Projektion hinzu.

## Korrektur und Wiederanlauf

1. Fehler lokal mit dem betroffenen Repositorybefehl reproduzieren.
2. Korrektur in einem neuen oder bestehenden Pull Request vornehmen.
3. Vollständige für den Änderungstyp relevante CI abwarten.
4. Korrektur nach `main` übernehmen; der normale Main-Workflow veröffentlicht sie.
5. Einen abgebrochenen Lauf nur dann erneut starten, wenn die Ursache außerhalb des Codes lag und
   unverändert behoben ist, etwa ein vorübergehender Cloudflare- oder Registry-Ausfall.

Produktionsdateien, Worker-Versionen und Content werden nicht direkt in Cloudflare korrigiert.
Dadurch bleibt jeder ausgelieferte Stand einem Git-Commit zuordenbar.

## Nachkontrolle

In Produktion führt der Workflow `npm run test:deployment:production` aus; manuell:

```sh
PORTAL_SITE_URL=https://freistaat-ostdeutschland.de \
LAW_SITE_URL=https://recht.freistaat-ostdeutschland.de \
EXPECTED_COMMIT=<vollständiger-commit> \
npm run test:deployment:production
```

Bei einem `shared`-Lauf müssen die folgenden Routen dieselbe vollständige Kennung liefern und
erfolgreich antworten:

```text
/
/recht/
/sitemap.xml
/robots.txt

https://recht.freistaat-ostdeutschland.de/
https://recht.freistaat-ostdeutschland.de/suche/
https://recht.freistaat-ostdeutschland.de/norm/erstes-gesetz-zur-grossen-staatsreform/
https://recht.freistaat-ostdeutschland.de/verkuendungen/
https://recht.freistaat-ostdeutschland.de/sitemap.xml
https://recht.freistaat-ostdeutschland.de/robots.txt
```

Zusätzlich kurz prüfen: Startseite, Themenübersicht und aktuelles Leitthema; Rechtssuche und eine
geltende Normfassung auf OstRecht; `robots.txt`, Sitemap und Suchindex beider Origins; einen alten
Portalpfad unter `/recht/norm/...` auf den permanenten Cross-Origin-Redirect; auf Mobilbreite
Navigation, Suche und Einwilligungsentscheidung; dass keine Webanalyse ohne Zustimmung geladen
wird. Bei `portal`- oder `law`-Läufen beschränkt sich die automatische Nachkontrolle auf das
jeweilige Ziel (`DEPLOY_TARGETS=portal|law` für einen manuellen Einzelcheck).

## Pflege- und Releaseregeln

Diese Punkte sind wiederkehrende Pflegeanforderungen, keine erledigbaren Aufgaben:

- Der redaktionelle Stichtag bleibt ein fachlich gepflegter Wert in
  `packages/shared/src/config/editorial.json`. Er wird nur vorwärts fortgeschrieben
  (`npm run norms:advance-reference-date -- --to <Datum> --write`; eine Rückdatierung lehnt das
  Werkzeug fail-closed ab) und zieht die Statusfelder betroffener Normen mit. Beim Fortschreiben
  werden Termine, Stellen, Hervorhebungen, Verfahren, Normfassungen, Regierungszuordnungen,
  Gebietsstände, Timeline und Suchindex gemeinsam geprüft. Für D1 ist die Stichtagsänderung kein
  Full-Trigger.
- Hervorhebungen auf Startseite und Themenübersicht sind redaktionelle Entscheidungen in den
  Themendaten (`highlightFrom`/`highlightUntil`); sie werden nicht gesetzt oder verlängert, um ein
  Layout zu füllen. Die Startseite ist für eine, zwei und drei aktive Hervorhebungen gestaltet;
  `content/portal/topic-coverage.json` legt die Mindestzahl fest.
- Vor jeder Produktionsfreigabe erfolgt zusätzlich zu den automatisierten Prüfungen ein kurzer
  manueller Tastatur- und Screenreader-Test sowie eine Sichtprüfung der festgelegten Mobil-,
  Tablet- und Desktopbreiten.
- Nach abgeschlossenen Arbeiten werden `README.md`, `CONTENT.md`, `CONTENT_GAPS.md`, `TODO.md`,
  `DESIGN.md`, `docs/` und `knowledge/` auf veraltete Aussagen geprüft; Erledigtes wird entfernt,
  nicht archiviert. Generierte Dateien (`knowledge/generated/`, `data/recht/consolidation-report.md`)
  werden nur durch die Build-Befehle aktualisiert; `npm run docs:check` prüft Links und Struktur.
- Dependabot öffnet wöchentlich reviewpflichtige Pull Requests für npm- und Actions-Updates. Ein
  hoher oder kritischer Auditbefund wird behoben, bevor die Änderung nach `main` gelangt.
  Major-Upgrades von Astro, Cloudflare-Adapter, Wrangler oder Playwright benötigen die vollständige
  Testmatrix einschließlich Build, Vollbestand-, Browser-, Accessibility- und Visual-Tests; ein
  Wrangler- oder Miniflare-Upgrade ändert den Seed-Fingerabdruck und erzeugt einmalig einen neuen
  Seed.
