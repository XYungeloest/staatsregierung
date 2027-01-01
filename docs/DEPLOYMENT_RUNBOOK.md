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
`norms/diff-render.ts`) ist Oberfläche. Fehlt ein sicherer Abschluss, zählen mögliche Codeabhängigkeiten
unter `scripts/`, `packages/` und `apps/` vorsorglich zur Projektion und zum Vollbestand.
Bei D1-Bedarf bricht `classify` in CI dann vor der Freigabe ab.

| Scope | Typische Pfade | Produktion |
| --- | --- | --- |
| `docs-only` | Root-Dokumentation und `docs/` | keine |
| `ci-only` | Tests, Workflows, Validatoren, Audits, Importer, `Gesetze/`, `data/recht/`, interne Knowledge-Daten | kein Worker-Upload, D1-Freigabe bei entsprechendem Bedarf |
| `portal` | `apps/portal/`, portalbezogene Inhalte, Kreisreform, Normen und Verkündungen | Staatsportal, für Rechtsdaten zusätzlich D1-Sync |
| `law` | `apps/recht/`, `packages/recht-*`, `public/assets/recht/`, `public/_redirects` | nur OstRecht |
| `shared` | `packages/shared/`, gemeinsame Buildskripte, Root-Konfiguration, gemeinsame Abhängigkeiten, `public/_headers` | beide Anwendungen |

Das Staatsportal erzeugt seine Weiterleitungen selbst. OstRecht kopiert `public/_redirects`
und die PDF-Beilagen aus `content/haushalt/2027-2028/verkuendung/` laut `verkuendung.json`.
Das Manifest und die PDF-Pfade betreffen beide Builds und beide Worker, auch bei Löschungen.
Andere Haushaltsdateien betreffen nur das Portal. Statische Dateien lösen keinen D1-Sync aus.

Die Ausgaben trennen Build, Typen, Browser, Barrierefreiheit, Vollbestand, D1-Abgleich und
Veröffentlichung. Gemischte Diffs vereinigen den Bedarf. Umbenennungen zählen als Abgang und
Zugang. Eine leere oder unbekannte Zuordnung verlangt die umfassende Prüfung. Die Jobübersicht
nennt die Gründe. Lokal mit ausgechecktem Ziel und bekannter Basis prüfen.

```sh
base=$(git merge-base origin/main HEAD)
git diff --no-renames --name-only -z "$base" HEAD |
  SCOPE_BASE="$base" SCOPE_HEAD="$(git rev-parse HEAD)" node scripts/classify-change-scope.mjs --stdin
```

| Änderung | Prüfung im PR |
| --- | --- |
| Dokumentation, Wissenshub | Lokale Links und Befehle, beim Hub auch Generierung, Diff und Konsistenz. Keine Website. |
| Portaltexte und Bilder | `content:portal`, betroffener Build, Assets, Links, SEO. Presse und Themen können abgeleitete D1-Bezüge ändern. |
| Kleine Normeinpflege | `content:check`, PDF-Zuordnung und tatsächliche Rechtsdaten im lokalen Seed. Normdateien betreffen den Portalindex und D1, neue öffentliche Rechts-PDFs auch den Rechtsbuild. |
| Interaktion, Layout und CSS | Typen, schnelle Tests, Chromium samt Layout und Barrierefreiheit der betroffenen Anwendung. Bei browserkritischen Änderungen zusätzlich gezielte Firefox- und WebKit-Fälle. |
| Gemeinde- und Haushaltssuche | Die lokalen Skripte wählen am Portal die Fachgruppe `kreisreform` bzw. `haushalt`. Sie benötigen keinen Rechtsbestand. |
| Rechts- und übergreifende Suche, Parser, Laufzeit, Projektion, Schema, Abhängigkeiten | Passende Unit-, Korpus- und Suchtests, Vollbestand mit Verifikation und gezielten Browserwegen. Bei gemeinsamem Code beide Anwendungen. Schemaänderungen bleiben manuell. |
| CI und Tests | Tests der Werkzeuge und der geänderten Testwege. Build nur bei Bedarf. |

Für weniger als 25 berührte Normverzeichnisse und Ausgaben prüft `scripts/check-changed-law.mjs`
die betroffenen Normen einschließlich Ausgabeneinträgen, Metadaten, Historien, Zeiträumen,
Fundstellen und Suchdokumenten mit dem regulären Seed-Generator in einem temporären Verzeichnis.
Für normlose Ausgaben wird das echte Verkündungsregister geprüft. Die technisch benötigte
Hilfsnorm wird getrennt ausgewiesen. Für entfernte Normen und Ausgaben belegt `classify`
die gelöschten Dateien im Git-Diff und bestimmt den Löschumfang mit der Sync-Logik.
Verbliebene Normordner, verwaiste Ausgabenverweise und unbelegt fehlende Ziele sperren die
Prüfung. Bei Umbenennung durchläuft der neue Slug die reguläre Seed-Prüfung. Ab der Schwelle oder
bei zusätzlichem Laufzeitrisiko übernimmt der Vollbestand. Eine reine Stichtagsänderung prüft
auch Inkrafttreten, Suche und Haushaltsfreigabe. Zusätzliche literale Ausgabeneinträge im
Importer sind nur bei nachweislich unverändertem übrigen Programm Daten. Ohne verlässlichen
Git-Vergleich oder Syntaxbaum gilt der Parser als geändert.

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
classify ─┬─ build ───────────────┬─ runtime_smoke ── bei Bedarf d1_sync ── deploy
          └─ d1_seed bei Bedarf ──┘
```

1. `classify` bestimmt Ziele und Prüfungen aus dem tatsächlichen Diff und dem mit esbuild
   ermittelten Code-Abschluss. Bei einem Push sucht der Job den zugehörigen gemergten PR aus
   demselben Repository. Ein bestandener `quality`-Job des erfolgreichen PR-Workflows kann
   die Quellprüfungen für diesen Merge belegen. Dafür müssen Basis-Commit, Git-Baum des
   geprüften Checkouts einschließlich Lockdatei, Prüflogik und Workflows sowie Prüfziele
   und Umfang einschließlich Rechtsauswahl übereinstimmen. GitHub muss den passenden
   Prüfvermerk und alle benötigten Jobs im letzten erfolgreichen Prüfversuch bestätigen.
   Der reine Schließlauf bleibt außen vor. Ein fehlgeschlagener erforderlicher Job sperrt
   die Freigabe. Ein fehlender oder unpassender Nachweis löst die erneute Prüfung aus.
2. `build` prüft die Abhängigkeiten bei jedem Release aktuell mit `npm audit` (ab `high`).
   Ohne passenden PR-Nachweis, bei API-Fehler oder manuellem Start führt die gemeinsame
   Action `.github/actions/source-checks` alle für den Scope
   angeforderten Quellprüfungen aus. Einen benötigten Release-Build erzeugt `main` selbst mit den
   Ziel-Origins und der Haushaltsfreigabe. Assets, Links, SEO und Laufzeit-Smokes prüfen
   dieses Artefakt. Das PR-Artefakt gehört ausschließlich zur Vorschau.
3. `d1_seed` läuft bei `run_full_corpus_smoke` parallel zu einem benötigten Build. Seed-Fingerabdruck
   bestimmen, Snapshot aus dem Actions-Cache (`d1-seed-<Fingerabdruck>`) wiederherstellen und
   verifizieren; ohne Treffer genau eine Projektion, danach Snapshot im Cache speichern.
4. `runtime_smoke` prüft die Kennungen und die unverzichtbaren Nutzerwege am Release-Build.
   Bei OstRecht verifiziert der Job die lokale Projektion mit FTS-Integritätsprüfung. Ohne
   PR-Nachweis laufen zusätzlich die ausgewählten Browser- und Barrierefreiheitsprüfungen.
   `d1_sync` und `deploy` setzen eine erfolgreiche Laufzeitprüfung voraus.
5. `d1_sync` läuft bei `run_d1_check` auch mit gültigem PR-Nachweis. Bei Schemaänderungen
   prüft er ausschließlich die abgeschlossene Zielprojektion. Das gilt auch für gemischte Diffs.
   Ein reiner Schemadiff baut und prüft OstRecht, veröffentlicht aber keinen Worker.
   Bei `run_d1_sync` verwendet der Job den geprüften Bereich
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

Bei `docs-only` endet der Lauf nach `docs_check`, bei `ci-only` gibt es keine Worker-Veröffentlichung.
Ein geänderter Projektionscode kann unabhängig davon einen geprüften D1-Abgleich verlangen.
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

Die Pflichtkontexte sind `classify`, `quality`, `accessibility_smoke` und `browser_smoke`.
`quality` prüft auch reine Dokumentation. Die Browserprüfungen laufen nur bei ausgewählten
Zielen und verwenden den einmal gebauten PR-Stand. Bei `run_d1_check` sperrt ein fehlender,
übersprungener oder fehlgeschlagener `d1_token_check` zusätzlich den Pflichtkontext
`browser_smoke` und die Vorschau. Ohne UI-Bedarf startet der Pflichtjob in diesem Fall
nur für die Fehlermeldung. Forks erhalten keine Secrets und können die Fernprüfung nicht ersetzen. Bei `run_full_corpus_smoke` erstellt oder prüft
`d1_seed` parallel den vollständigen Seed. `full_corpus_smoke` prüft Integrität, Suche,
Zähler, Versionen und Verkündungsverweise gegen diesen Bestand. Der wöchentliche und manuell
startbare Workflow `full-corpus-smoke.yml` ergänzt das um den Korpusaudit.

Für die folgenden Jobs gelten zusätzliche Bedingungen.

- Bei `run_d1_check=true` und `run_d1_sync=false` vergleicht `d1_token_check` die gespeicherte
  Vollprojektion (`full`, `complete`) direkt mit dem Fingerabdruck des PR-Mergebaums.
  Ein passender Vorgänger reicht nicht. Staging-Schreibprobe, Äquivalenzpfad und Sync entfallen.
- Bei `run_d1_sync` verwendet `d1_token_check` dieselbe D1-Basissuche wie `main`, dann `--remote-state` für den ausgecheckten PR-Mergebaum gegen Produktion (Identität, gespeicherte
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
| Schemaänderung (`data/recht/d1/`) oder Nachweis `full` | `d1_token_check` sperrt bis zum Nachweis des Zielstands | Zielprojektion vor dem Merge herstellen, nie danach (unten) |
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

PR und Release verwenden den zur Lockdatei passenden Playwright-Container `v<Version>-noble`.
Prüfe vor jedem Update die Verfügbarkeit für die Runner-Architektur. Der periodische
Vollbestandslauf verwendet Chromium auf dem Ubuntu-Host.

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
--ref <Commit>` bestimmt ihn für einen Basis-Commit (Cache-Schlüssel des Äquivalenznachweises). Die Jobübersichten nennen
den Seed-Status und die jeweils gemessenen Laufzeiten. Der Workflow `full-corpus-smoke.yml`
läuft wöchentlich und manuell mit demselben Cache. `refresh_seed` erzwingt die Projektion.

Laufzeitziele (Richtwerte, keine harten Grenzen):

| Szenario | Ziel |
| --- | --- |
| Redaktion / kleine Normeinpflege | 2 bis 3 / 3 bis 5 Minuten |
| PR mit UI-Änderung / tiefer technischer Änderung | 4 bis 6 / 8 bis 12 Minuten |
| Pull Request mit Äquivalenznachweis (`d1_token_check`) | Nachweis unter 20 Minuten, bei D1-Bedarf verpflichtend |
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
| D1-Sync | Remote-State meldet Release-Gate (Nachweis `full` oder Schema), Recovery-Budget überschritten oder Basis nicht verifiziert | D1-Release-Gate vor dem Merge ausführen (Vollprojektion zuerst gegen Staging); Workflow erst nach No-op mergen |
| Cloudflare-Upload | alle Prüfungen grün, aber `deploy` schlägt fehl | Token, Account-ID, Worker-Konfiguration und Wrangler-Ausgabe prüfen; keine lokale Ersatzveröffentlichung |
| Nachkontrolle | Workflow grün, aber Commitkennung oder Route stimmt nicht | letzte tatsächlich ausgelieferte Kennung feststellen und Deployment erst nach Ursachenklärung erneut anstoßen |

## Testkategorien und lokale Prüfschleifen

Wähle die kleinste Prüfung, die den betroffenen Weg abdeckt. Prüfe jede unabhängige Wirkung
einer gemischten Änderung. Inhaltliche Regeln gehören in allgemeine Audits. Unit-Tests unter
`tests/` arbeiten mit synthetischen Daten, Korpustests unter `tests/corpus/` mit dem Bestand.
Browsererwartungen stammen aus Laufzeitdaten oder Rollen aus `data/recht/runtime-fixture.json`.
Eine neue Veröffentlichung ist für sich allein kein Anlass für einen neuen Funktionstest.

| Befehl | Verwendung |
| --- | --- |
| `npm run docs:check` | Dokumente, interne Verweise und dokumentierte Befehle |
| `npm run content:portal` | Bilder, Beteiligungen, Organisation, Inhalte und Themen |
| `npm run content:check` | Zusätzlich strikter Import, Quellen, Konsolidierung, Ableitungen, Wissenshub und Haushalt |
| `npm run test:fast` / `npm run test:corpus` | Schnelle isolierte Regeln / Integration am Bestand |
| `npm run test:pr` | Typen, schnelle Tests und ein Build je Anwendung mit Links, SEO, kurzem Chromium-Kern, Layout und Barrierefreiheit am synthetischen Fixture |
| `npm run test:full` | Ohne `OSTRECHT_D1_FIXTURE`. Dokumentation, Inhalt, Typen, Unit- und Korpustests, beide Builds, Links, SEO, breite Barrierefreiheit und Chromium-Fachfälle sowie die gezielten Firefox- und WebKit-Wege |

Beide Sammelbefehle setzen beim Bauen `HAUSHALT_VORSCHAU=1`. Die Freigabeprüfung kontrolliert
den vorgesehenen Modus. Verwende niemals ein solches Artefakt für die Veröffentlichung.
Zum Wiederverwenden eines vorhandenen Builds dienen `npm run test:links:run`,
`npm run test:seo:run`, `npm run test:a11y:ci` (Kern) und `npm run test:a11y:run` (breit).
Mit `SITE_TARGETS=portal` oder `SITE_TARGETS=law` begrenzt man die Prüfung auf ein gebautes Ziel.
Bei belegten Ports andere Werte für `OSTRECHT_PORTAL_PORT` und `OSTRECHT_LAW_PORT` wählen.
Playwright startet eigene Server, damit der Datenbestand eindeutig bleibt.

- `npm run test:browsers:ci` führt Kern und Layoutmessungen aus. Der Linkcheck prüft auch
  Suchfragen am gebauten Portalindex und die Abschnittsziele im ausgelieferten HTML.
- `npm run test:browsers:details` führt alle Chromium-Fachfälle der gewählten Anwendungen aus.
  `SITE_TARGETS=portal BROWSER_GROUPS=kreisreform npm run test:browsers:details` prüft nur
  die Kreisreform. Mit `-- --list` sieht man die wirksame Auswahl ohne Serverstart.
- `npm run test:browsers:search` wählt `@suche`. `npm run test:browsers:compat` prüft
  `@kompatibilitaet` in Firefox und WebKit, `npm run test:browsers:run` zusätzlich Chromium.
- `SITE_TARGETS=law npm run test:browsers:corpus` prüft `@bestand` am vollständigen lokalen
  Worker ohne `OSTRECHT_D1_FIXTURE`. `npm run test:browsers:release` prüft `@release`.

`scripts/lib/browser-groups.mjs` ordnet jeder Gruppe die gleichnamige Spec in
`tests/details/`, ihre Anwendung und die Produktpfade zu. Bei Mischänderungen vereinigt
`classify` die Gruppen je Pfad. Unklare Änderungen erfassen alle Gruppen der betroffenen
Anwendungen. Die kommagetrennte Liste `detail_groups` gehört zum PR-Nachweis. Ohne Gruppen
entfällt der Fachschritt. Für Firefox und WebKit begrenzt `compat_groups` die Auswahl auf die
Kompatibilitätsziele. `BROWSER_GROUPS=core-only` lässt dort nur den Kern laufen, etwa bei
rein dekorativen Karten. Leere, unbekannte oder zur Anwendung unpassende Filter sind Fehler.
Ohne passenden PR-Nachweis läuft die Auswahl am Release-Build erneut. Bei gemeinsamem
Vollbestand übernimmt der Korpuslauf dort die `@bestand`-Fälle genau einmal.

### Lokale Sichtprüfung

Starte die betroffene Anwendung, etwa `node scripts/serve-site.mjs apps/portal/dist/client 4321`
oder `node scripts/serve-law-worker.mjs --port 4322`. Öffne Desktop- und Mobilansicht, bediene
die Seite und betrachte die Bilder selbst. Beispiel für eine temporäre Aufnahme im zweiten Terminal

```sh
bilder=$(mktemp -d)
npx playwright screenshot --viewport-size="390,844" http://127.0.0.1:4321/ "$bilder/mobil.png"
npx playwright screenshot --viewport-size="1440,940" http://127.0.0.1:4321/ "$bilder/desktop.png"
```

Bei langen Texten, Zoom, schmalen Zwischenbreiten und offenen Menüs besonders auf Überdeckung,
Umbruch, Fokus und Erreichbarkeit achten. Vor einer ersten Viewportmessung weder fokussieren
noch scrollen. Nach Korrekturen erneut prüfen. GitHub Actions vergleicht keine Bilddateien.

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
- Prüfe bei sichtbaren Änderungen die betroffenen Wege vor der Produktionsfreigabe zusätzlich
  mit Tastatur und Screenreader sowie auf typischen Mobil- und Desktopbreiten. Bei reiner
  Redaktion genügt die gezielte Sichtkontrolle bei konkretem Darstellungsrisiko.
- Nach abgeschlossenen Arbeiten werden `README.md`, `CONTENT.md`, `CONTENT_GAPS.md`, `TODO.md`,
  `DESIGN.md`, `docs/` und `knowledge/` auf veraltete Aussagen geprüft; Erledigtes wird entfernt,
  nicht archiviert. Generierte Dateien (`knowledge/generated/`, `data/recht/consolidation-report.md`)
  werden nur durch die Build-Befehle aktualisiert; `npm run docs:check` prüft Links und Struktur.
- Dependabot öffnet wöchentlich reviewpflichtige Pull Requests für npm- und Actions-Updates. Ein
  hoher oder kritischer Auditbefund wird behoben, bevor die Änderung nach `main` gelangt.
  Major-Upgrades von Astro, Cloudflare-Adapter, Wrangler oder Playwright benötigen die vollständige
  Testmatrix einschließlich Build, Vollbestand, Browsern und Barrierefreiheit. Ein
  Wrangler- oder Miniflare-Upgrade ändert den Seed-Fingerabdruck und erzeugt einmalig einen neuen
  Seed.
