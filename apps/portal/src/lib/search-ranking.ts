import { normalizeSearchValue, pressIdentifierQuery } from '@ostrecht/shared/lib/portal/search-text.ts';

export { normalizeSearchValue };

/** Portalsuche mit Wortgrenzen und Abschnittszielen. Der Rechtsindex bleibt separat ladbar. */
export type SearchArea = 'portal' | 'law';

export interface SearchTarget {
  anchor: string;
  question: string;
  keywords?: string[];
  /** Benannter Untereintrag. Kontextbegriffe allein dürfen ihn nicht auswählen. */
  subject?: string;
  /** Jahr, auf das sich die Auskunft dieses Angebots bezieht. */
  year?: number;
  excerpt: string;
}

export interface RankableEntry {
  targets?: SearchTarget[];
  id: string;
  title: string;
  aliases?: string[];
  /** Vollständige Bezeichnungen für den zentralen Einstieg in ein Anliegen. */
  intents?: string[];
  /** Belegte Ergänzungen eines Anliegens, etwa die Orte einer Gebietsauswahl. */
  intentContext?: string;
  titleNumbers?: string[];
  description: string;
  url: string;
  text: string;
  typeLabel: string;
  date?: string;
  landing?: boolean;
}

export interface ScoredEntry<T extends RankableEntry = RankableEntry> {
  entry: T;
  area: SearchArea;
  score: number;
  /** Die ganze Anfrage passt zu einer Bezeichnung oder einer redaktionellen Frage. */
  precise: boolean;
  question?: string;
  /** Wo der Treffer herkommt; steuert, ob ein Ausschnitt aus dem Volltext gezeigt wird. */
  matchedIn: 'title' | 'description' | 'text' | 'section';
}

/**
 * Normalisierter Text mit Rückabbildung auf den Originaltext.
 *
 * `normalizeSearchValue` ändert die Länge: `ß` wird zu `ss`, ein zerlegter Umlaut verliert sein
 * kombinierendes Zeichen. Wer eine Fundstelle im normalisierten Text sucht und ihren Index auf den
 * Originaltext anwendet, markiert deshalb die falsche Stelle. Diese Abbildung nennt zu jedem
 * normalisierten Zeichen den Originalbereich, aus dem es entstanden ist.
 *
 * `starts[i]` ist der Beginn dieses Bereichs, `ends[i]` sein Ende (ausschließlich). Beide sind
 * nötig, weil die Abbildung in beide Richtungen mehrstellig ist: `ß` → `ss` ist eins zu zwei,
 * `u` + U+0308 → `u` ist zwei zu eins. Ein normalisierter Bereich [a, b) wird deshalb zu
 * `{ start: starts[a], end: ends[b - 1] }` – nie zu `starts[b]`, das wäre der Anfang des
 * folgenden Bereichs. Der zusätzliche letzte Eintrag beider Felder ist die Textlänge.
 */
export interface NormalizedIndex {
  value: string;
  starts: number[];
  ends: number[];
}

const COMBINING_MARK = /^\p{M}$/u;
/**
 * Kleiner Zwischenspeicher der Clusternormalisierung. Deutscher Fließtext besteht aus wenigen
 * hundert verschiedenen Zeichen; ohne ihn kostete jede Fundstelle vier String-Operationen je
 * Zeichen statt je Zeichenart.
 */
const clusterCache = new Map<string, string>();

function codePointWidth(text: string, at: number): number {
  return (text.codePointAt(at) ?? 0) > 0xffff ? 2 : 1;
}

function codePointAt(text: string, at: number): string {
  return String.fromCodePoint(text.codePointAt(at) ?? 0);
}

function normalizeCluster(cluster: string): string {
  const cached = clusterCache.get(cluster);
  if (cached !== undefined) return cached;
  const value = normalizeSearchValue(cluster);
  if (clusterCache.size < 4096) clusterCache.set(cluster, value);
  return value;
}

/**
 * Normalisiert zeichenweise und merkt sich dabei die Herkunft. Ein Cluster ist eine Basis mit
 * allen unmittelbar folgenden kombinierenden Zeichen: Die kanonische Ordnung von NFD sortiert nur
 * innerhalb einer solchen Folge um, deshalb liefert die Normalisierung eines Clusters dasselbe
 * Ergebnis wie die Normalisierung des ganzen Textes. Wo das ausnahmsweise nicht gilt (die
 * kontextabhängige Kleinschreibung des griechischen Schluss-Sigma), fällt es dem Vergleich mit
 * `normalizeSearchValue` in `findTermRanges` auf.
 */
export function normalizeWithIndex(original: string): NormalizedIndex {
  const pieces: string[] = [];
  const starts: number[] = [];
  const ends: number[] = [];
  let at = 0;
  while (at < original.length) {
    let next = at;
    // Verwaiste kombinierende Zeichen am Textanfang gehören zum folgenden Cluster.
    while (next < original.length && COMBINING_MARK.test(codePointAt(original, next))) next += codePointWidth(original, next);
    if (next < original.length) next += codePointWidth(original, next);
    while (next < original.length && COMBINING_MARK.test(codePointAt(original, next))) next += codePointWidth(original, next);
    const piece = normalizeCluster(original.slice(at, next));
    for (let index = 0; index < piece.length; index += 1) {
      starts.push(at);
      ends.push(next);
    }
    pieces.push(piece);
    at = next;
  }
  starts.push(original.length);
  ends.push(original.length);
  return { value: pieces.join(''), starts, ends };
}

/**
 * Alle Fundstellen der Begriffe als Bereiche im **Originaltext**, sortiert und verschmolzen.
 * Weicht die clusterweise Normalisierung ausnahmsweise von der Normalisierung des ganzen Textes
 * ab, gibt es keine Bereiche: eine fehlende Markierung ist besser als eine falsche.
 */
export function findTermRanges(text: string, terms: string[]): Array<{ start: number; end: number }> {
  if (!text || terms.length === 0) return [];
  const index = normalizeWithIndex(text);
  if (index.value !== normalizeSearchValue(text)) return [];
  const found: Array<{ start: number; end: number }> = [];
  // Bei gebeugten Formen und Umschriften den Originalbereich des Wortes verwenden.
  const keys = new Set(terms.map(wordKey));
  for (const match of index.value.matchAll(/[\p{L}\p{N}]+/gu)) {
    if (keys.has(wordKey(match[0]))) {
      found.push({ start: index.starts[match.index], end: index.ends[match.index + match[0].length - 1] });
    }
  }
  for (const term of terms) {
    // Kurze Kürzel nicht mitten im Wort markieren (z. B. HO in Hochschule).
    if (term.length <= 2 || /\d/u.test(term) || ['pos', 'eos', 'bus', 'krank', 'staatssekretar'].includes(wordKey(term))) continue;
    let at = index.value.indexOf(term);
    while (at >= 0) {
      found.push({ start: index.starts[at], end: index.ends[at + term.length - 1] });
      at = index.value.indexOf(term, at + term.length);
    }
  }
  found.sort((left, right) => left.start - right.start || left.end - right.end);
  const merged: Array<{ start: number; end: number }> = [];
  for (const range of found) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end) last.end = Math.max(last.end, range.end);
    else merged.push({ ...range });
  }
  return merged;
}

const stopWords = new Set((
  'ich mich mir mein meine meinen meiner meinem meines wir uns unser unsere unseren unserer unserem unseres ' +
  'ihr ihre ihren sie sich du dein deine ' +
  'das der dem den des die ein eine einer einen einem eines und oder aber auch wenn bei an am im in aus um fur von vom ' +
  'zu zum zur mit auf nach vor als es ist sind war sein hat haben bin wird werden gibt kann muss soll ' +
  'wie wo was wer wann welche welchen welcher welchem welches mache machen tun bekomme bekommen gehort ' +
  'habe hast hatte hatten werde wirst wurde wurden bist seid darf konnte konnten sollte sollten'
).split(' '));

// Erst bei schwachen Treffern aus der Frage lösen. „Kommen“ und „gehören“ können
// auch in einer gesuchten Überschrift stehen, „Kind“ oder „erster“ bleiben Sachbegriffe.
const questionWords = new Set((
  'komme kommst kommt kommen gehore gehorst gehoren gelange gelangt gelangen erreiche erreicht erreichen ' +
  'liegt liegen fuhrt fuhren eigentlich denn genau bitte nun zwischen worin wohin uber ' +
  'ab gilt gelten etwas schon bereits moglich'
).split(' '));

export function toSearchTerms(query: string): string[] {
  const tokens = normalizeSearchValue(query).replace(/\bselbst[-‑ ](?=stae?ndig)/gu, 'selbst')
    .match(/[\p{L}\p{N}]+/gu) ?? [];
  return [...new Set(tokens.filter((word) => !stopWords.has(word)))];
}

// Nur Wortformen zusammenführen, keine Teilwortsuche nach Kürzeln wie HO und POS.
function wordKey(word: string): string {
  return word.replace(/ae/g, 'a').replace(/oe/g, 'o').replace(/ue/g, 'u')
    .replace(/^selbststandig/u, 'selbstandig')
    .replace(/^selbstandig(?:e|en|er|em|es|keit)$/u, 'selbstandig')
    .replace(/^krank(?:heit|heitsfall|e|en)?$/u, 'krank')
    .replace(/^(?:hilfen|hilft|helf(?:e|en))$/u, 'hilfe')
    .replace(/^wechsel[nt]$/u, 'wechsel')
    .replace(/^wege$/u, 'weg')
    .replace(/^find(?:e|en|et|est)$/u, 'finden')
    .replace(/^jahrig(?:e|en|er|em|es)$/u, 'jahrig')
    .replace(/^mietregeln$/u, 'mietregel')
    .replace(/^(partnerschaft|frist)en$/u, '$1')
    .replace(/^letzt(?:e|en|er|es|em)$/u, 'letzt')
    .replace(/^verpass(?:e|t|te|ten|tem|ter|tes|en)?$/u, 'verpass')
    .replace(/^meld(?:e|et|en|ung)$/u, 'melden')
    .replace(/^ander(?:t|n|ung|ungen)$/u, 'andern')
    .replace(/^unterscheid(?:e|et|en)$/u, 'unterschied')
    .replace(/^staatsrat(?:s|es)$/u, 'staatsrat')
    .replace(/^staatssekretariat(?:e|en)$/u, 'staatssekretariat')
    .replace(/^kind(?:er|ern|es)$/u, 'kind')
    .replace(/^bezirk(?:e|en|s|es)$/u, 'bezirk')
    .replace(/abschlusse$/u, 'abschluss')
    .replace(/^staatssekretar(?:e|en|in|innen)?$/u, 'staatssekretar')
    .replace(/^(miete|stelle|versorgungslucke)n$/u, '$1');
}

function words(value: string) {
  return toSearchTerms(value).map(wordKey);
}

// Diese Wortformen verbinden ein Anliegen mit seinem Angebot. Sie erweitern
// weder den Volltext noch die Suche nach Dokumenttiteln und Fundstellen.
function actionKey(key: string) {
  if (key === 'beantrage') return 'beantragen';
  if (key === 'stipendien') return 'stipendium';
  return key;
}

function actionWords(value: string) {
  return words(value).map(actionKey);
}

function nameKey(value: string) {
  return normalizeSearchValue(value).trim().replace(/[?!]+$/u, '');
}

const indexed = new WeakMap<RankableEntry, ReturnType<typeof prepare>>();
function prepare(entry: RankableEntry) {
  const names = [entry.title, ...(entry.aliases ?? [])];
  return {
    exact: names.map(nameKey),
    intents: entry.intents?.map(actionWords),
    context: entry.intentContext ? new Set(actionWords(entry.intentContext)) : undefined,
    names: names.map(words),
    description: words(entry.description),
    text: words(entry.text),
    targets: (entry.targets ?? []).map((target) => ({
      target,
      subject: target.subject && actionWords(target.subject),
      question: actionWords(target.question),
      terms: actionWords([target.question, ...(target.keywords ?? []), target.year].join(' ')),
      direct: (target.keywords ?? []).map(actionWords).filter((term) => term.length === 1).flat(),
    })),
  };
}

function contains(tokens: string[], term: string) {
  if (tokens.includes(term)) return true;
  if (term.length < 5 || term === 'krank' || /\d/u.test(term)) return false;
  return tokens.some((word) => word.startsWith(term)
    && !(term === 'staatssekretar' && word.startsWith('staatssekretariat')));
}

function hasPhrase(name: string[], keys: string[]) {
  return name.some((word, offset) => word === keys[0] && keys.every((key, i) => key === name[offset + i]));
}

function bestTarget(targets: ReturnType<typeof prepare>['targets'], keys: string[]) {
  if (!keys.length) return;
  let best: SearchTarget | undefined;
  let weight = 0;
  let wrongYear = false;
  for (const { target, subject, question, terms, direct } of targets) {
    if (subject && !subject.every(word => keys.includes(word))) continue;
    if (keys.length === 1 && !direct.includes(keys[0])) continue;
    // Ein Jahr aus dem Begleittext belegt keinen Aufruf des benannten Programms.
    // Auch Fragezusätze dürfen diesen Streutreffer nicht wieder zulassen.
    if (subject && target.year && keys.some(key => /^\d{4}$/u.test(key) && key !== String(target.year))) {
      if (keys.every(key => /^\d{4}$/u.test(key) || key === 'jahr' || questionWords.has(key) || contains(terms, key))) wrongYear = true;
      continue;
    }
    if (!keys.every((key) => contains(terms, key))) continue;
    // Eine zusammenhängende Frage schlägt über mehrere Stichwörter verteilte Begriffe.
    const match = 1 + keys.filter((key) => question.includes(key)).length + (hasPhrase(question, keys) ? keys.length : 0);
    // Das namentlich gesuchte Angebot geht der Sammelfrage vor.
    const sameLevel = Boolean(subject) === Boolean(best?.subject);
    if (sameLevel ? match > weight : Boolean(subject)) {
      best = target;
      weight = match;
    }
  }
  return best ?? (wrongYear ? null : undefined);
}

export function scoreEntry(entry: RankableEntry, area: SearchArea, terms: string[], query: string): ScoredEntry | null {
  return scoreCandidate(entry, area, [...new Set(terms.map(wordKey))], nameKey(query));
}

function scoreCandidate(entry: RankableEntry, area: SearchArea, keys: string[], query: string): ScoredEntry | null {
  // Sekundärzitate im Text identifizieren weder die eigene Ausgabe noch die PM.
  const identifier = query.startsWith('pm') && pressIdentifierQuery(query);
  if (identifier && !entry.aliases?.some((alias) => nameKey(alias) === identifier)) return null;
  const issue = /^[a-z]+\.? \d{4} nr\.? \d+[a-z]?$/u.test(query);
  if (issue && area === 'law' && entry.typeLabel === 'Verkündung'
    && query.replaceAll('.', '') !== nameKey(entry.description).replaceAll('.', '')) return null;
  let index = indexed.get(entry);
  if (!index) {
    index = prepare(entry);
    indexed.set(entry, index);
  }
  // Jahr und Nummer müssen im selben Zitat vorkommen, auch auf Themenseiten.
  if (issue && area === 'portal' && ![...index.names, index.description, index.text].some(field => hasPhrase(field, keys))) return null;
  const number = entry.titleNumbers && /^(?:titel )?(\d{3}) ?(\d{2})$/u.exec(query);
  if (number && entry.titleNumbers!.includes(number[1] + number[2])) {
    return {
      area, score: 300, precise: true, matchedIn: 'section',
      question: `Titel ${number[1]} ${number[2]} · ${entry.title}`,
      entry: { ...entry, url: `${entry.url}#titel-${number[1]}${number[2]}` },
    };
  }
  // Bei benannten Aktionen zählen alle Sachwörter, unabhängig von Bindestrich und Reihenfolge.
  const action = index.intents || index.targets.length ? keys.map(actionKey) : keys;
  const intent = index.intents?.some(label => label.length > 0 && label.every(word => action.includes(word))
    && action.every(word => label.includes(word) || index.context?.has(word)));
  const exact = Boolean(query) && (intent || index.exact.includes(query));
  if (!keys.length && !exact) return null;
  const target = query === index.exact[0] ? undefined : bestTarget(index.targets, action);
  if (target === null && !exact) return null;
  let nameHits = 0;
  let descriptionHits = 0;
  let textHits = 0;
  for (const key of keys) {
    if (index.names.some((name) => contains(name, key))) nameHits++;
    else if (contains(index.description, key)) descriptionHits++;
    else if (contains(index.text, key)) textHits++;
  }
  // Ein einzelnes zufälliges Wort genügt bei mehrteiligen Anliegen nicht.
  const hits = nameHits + descriptionHits + textHits;
  // Bei einer Fundstelle sind Jahr und Nummer nicht austauschbar.
  const required = keys.some((key) => /\d/u.test(key)) ? keys.length : Math.max(2, Math.ceil(keys.length * .75));
  if (!exact && !target && hits < Math.min(keys.length, required)) return null;
  const phrase = index.names.some((name) => hasPhrase(name, keys));
  // Ein einzelnes verbleibendes Wort muss eine eigene Bezeichnung sein, z. B. „Bezirk“.
  const named = keys.length === 1 ? index.names.some((name) => name.length === 1 && name[0] === keys[0]) : phrase;
  // Ein exakter Dokumenttitel bleibt vor dem Einstieg, dieser vor einem bloßen Alias.
  const score = (exact && query === index.exact[0] ? 310 : intent ? 270 : exact ? 220 : target ? 120 : phrase ? 60 : 0)
    + 22 * nameHits + 9 * descriptionHits + 4 * textHits
    + (area === 'portal' ? (entry.landing ? 18 : 12) : 0);
  return {
    entry: target ? { ...entry, url: `${entry.url}#${target.anchor}`, description: target.excerpt } : entry,
    area, score, precise: exact || named || Boolean(target), question: target?.question,
    matchedIn: target ? 'section' : exact || nameHits ? 'title' : descriptionHits ? 'description' : 'text',
  };
}

export function rankEntries(
  portal: RankableEntry[],
  law: RankableEntry[],
  query: string,
  { sort = 'relevance' as 'relevance' | 'latest' } = {},
): ScoredEntry[] {
  const keys = [...new Set(words(query))];
  const name = nameKey(query);
  const portalHits = new Map<string, ScoredEntry>();
  for (const entry of portal) {
    const hit = scoreCandidate(entry, 'portal', keys, name);
    if (hit) portalHits.set(entry.id, hit);
  }
  // Auch eine gefüllte Liste kann nur aus Streufunden bestehen. Im bereits gefilterten
  // Portal dann ausschließlich vollständige Bezeichnungen und Abschnittsziele ergänzen.
  // Ein später eintreffender Rechtsindex darf diese Entscheidung nicht beeinflussen.
  if (!Array.from(portalHits.values()).some((hit) => hit.precise)) {
    const core = keys.filter((key) => !questionWords.has(key)
      && !(key === 'jahr' && /\bim jahr \d{4}\b/u.test(name))
      && !(key === 'beantragen' && keys.includes('etwas'))
      && !(key === 'gleiche' && /\bwie\b/u.test(name))
      && !(key === 'wende' && /\bmich\b/u.test(name)));
    if (core.length && core.length < keys.length) {
      for (const entry of portal) {
        const hit = scoreCandidate(entry, 'portal', core, name);
        if (hit?.precise) portalHits.set(entry.id, hit);
      }
    }
  }
  const scored = [...portalHits.values()];
  for (const entry of law) {
    const hit = scoreCandidate(entry, 'law', keys, name);
    if (hit) scored.push(hit);
  }

  return scored.sort((left, right) => {
    if (sort === 'latest') {
      const byDate = (right.entry.date ?? '').localeCompare(left.entry.date ?? '');
      if (byDate !== 0) return byDate;
    }
    return right.score - left.score || left.entry.title.localeCompare(right.entry.title, 'de');
  });
}

export interface SearchSnippet {
  text: string;
  /** Zeichenbereiche des Ausschnitts, die einen Suchbegriff enthalten. */
  marks: Array<{ start: number; end: number }>;
}

/**
 * Ausschnitt um die erste Fundstelle im Volltext. Er beginnt und endet an Wortgrenzen, ist auf
 * `limit` Zeichen begrenzt und markiert jeden Suchbegriff darin. Ohne Fundstelle bleibt er leer –
 * die Suchseite zeigt dann die Kurzbeschreibung.
 *
 * Alle Indexrechnungen laufen in den Koordinaten des Originaltextes (`findTermRanges`). Nur so
 * stimmen Fenstergrenzen und Markierungen zusammen: Fundstellen im normalisierten Text und
 * Wortgrenzen im Original sind zwei verschiedene Koordinatensysteme, sobald ein `ß` oder ein
 * zerlegter Umlaut im Spiel ist.
 */
export function buildSnippet(text: string, terms: string[], limit = 220): SearchSnippet | null {
  if (!text || terms.length === 0) return null;
  const hits = findTermRanges(text, terms);
  if (hits.length === 0) return null;
  const first = hits[0];

  let start = Math.max(0, first.start - Math.floor(limit / 3));
  let end = Math.min(text.length, start + limit);
  // Passt die erste Fundstelle nicht mehr ins Fenster, wird das Fenster an ihr Ende gelegt;
  // die Länge bleibt dabei begrenzt.
  if (first.end > end && first.end - first.start <= limit) {
    end = Math.min(text.length, first.end);
    start = Math.max(0, end - limit);
  }
  if (start > 0) {
    const space = text.indexOf(' ', start);
    if (space >= 0 && space < first.start) start = space + 1;
  }
  if (end < text.length) {
    const space = text.lastIndexOf(' ', end);
    if (space > first.end) end = space;
  }
  const cutLeft = start > 0;
  const cutRight = end < text.length;
  // Randweißraum gehört aus dem Fenster genommen, nicht nachträglich abgeschnitten: ein Schnitt
  // am fertigen Ausschnitt verschöbe jede Markierung.
  while (start < end && /\s/u.test(text[start])) start += 1;
  while (end > start && /\s/u.test(text[end - 1])) end -= 1;

  const prefix = cutLeft ? '… ' : '';
  const suffix = cutRight ? ' …' : '';
  const marks: Array<{ start: number; end: number }> = [];
  for (const hit of hits) {
    // Nur vollständig sichtbare Fundstellen werden markiert; ein halbes Wort am Rand nicht.
    if (hit.start < start || hit.end > end) continue;
    marks.push({ start: prefix.length + hit.start - start, end: prefix.length + hit.end - start });
  }
  return { text: `${prefix}${text.slice(start, end)}${suffix}`, marks };
}
