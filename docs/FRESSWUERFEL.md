# Fresswürfel-Maskottchenwettbewerb

Der Wettbewerb ist abgeschlossen. Formular, Einreichungsschnittstelle und die teilbare
Sichtungsansicht sind entfernt; das Portal bindet keine Wettbewerbsspeicher mehr. Bis zum Ablauf
der Löschfrist besteht nur noch der Löschbetrieb für die gespeicherten Einreichungen.

## Ergebnisseite

Adresse: `/themen/fresswuerfel-maskottchen/` (statisch). Daten: `content/kampagnen/fresswuerfel.json`
mit `result` (`title`, `description`, belegter Veröffentlichungstag `publishedOn`, optional
`explanation` und `image` mit `src`, `alt`, `width`, `height`), `privacyContact` und
`retentionDays`. Die Prüfung steht in `apps/portal/src/lib/fresswuerfel/config.ts`; unbekannte
Felder brechen den Build ab. Die Themenübersicht, das Thema „Öffentliche Wirtschaft und
Strukturwandel“, Portalsuche und Sitemap führen die Seite dauerhaft. `reportedEvents` mit
`kind: "campaign-result"` belegen das Ergebnis über `result.publishedOn`.

Der Datenschutzabschnitt `/service/datenschutz/#fresswuerfel` nennt Löschfrist und Kontakt aus
derselben Datei.

## Löschbetrieb bis zum Fristende

Gespeicherte Einreichungen liegen getrennt vom Portal:

| Umgebung | D1 | Privater R2-Speicher |
| --- | --- | --- |
| Produktion | `ostrecht-fresswuerfel` | `ostrecht-fresswuerfel-skizzen` |
| Staging | `ostrecht-fresswuerfel-staging` | `ostrecht-fresswuerfel-skizzen-staging` |

Keine öffentlichen R2-Domains, kein r2.dev-Zugriff, keine öffentlichen Leseendpunkte.
Schema: `data/fresswuerfel/schema.sql` und `data/fresswuerfel/002-skizzen.sql`.

Der tägliche Löschworker `ostrecht-fresswuerfel-cleanup` (Konfiguration
`apps/portal/wrangler.fresswuerfel-cleanup.jsonc`, Code `apps/portal/src/workers/fresswuerfel-cleanup.ts`)
läuft um 02:17 UTC und entfernt abgelaufene Originale und Sichtungsvorschauen vor den zugehörigen
D1-Datensätzen sowie alte Rate-Limit-Kennungen. Wiederholungen sind sicher. `deploy:portal` und
`deploy:portal:staging` veröffentlichen ihn mit. R2 hat zusätzlich eine 90-Tage-Lebenszyklusregel
für `originals/`. Einreichungsschluss war der 18. November 2026; die letzten Einreichungen werden
damit am 16. Februar 2027 gelöscht. Danach folgt der Rückbau laut `TODO.md`.

Löschwünsche und manuelle Läufe gehen nur über einen berechtigten Cloudflare-Zugang:

```sh
node scripts/fresswuerfel.mjs list --remote
node scripts/fresswuerfel.mjs delete --number FW-… --remote
node scripts/fresswuerfel.mjs purge --remote
```

Standardkonfiguration ist die des Löschworkers; für staging `--env staging` ergänzen, ein
abweichender Bucket über `--bucket`. `list` zeigt maximal 100 gültige Einreichungen. `delete`
entfernt Original, Vorschau und Datensatz. Keine Kontaktdaten oder Originale in Git, Tickets oder
öffentliche Dokumentation übernehmen.

## Prüfung

```sh
node --experimental-strip-types --test tests/fresswuerfel.test.ts
npm run check:portal
npm run build:portal
```

Der Unit-Test prüft die Ergebnisdaten und den Löschlauf gegen echtes SQLite.
