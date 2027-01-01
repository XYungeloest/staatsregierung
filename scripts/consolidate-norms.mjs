#!/usr/bin/env node

import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

import { parsePublicationHtml } from './lib/norm-html-parser.mjs';
import { publicationParserOptions } from './lib/norm-parser-contract.mjs';
import { sha256, applyPatchRecipe, previousIsoDate, repealStatusAt, resolveSunsetDates, sunsetStatusAt } from './lib/consolidation-engine.mjs';
import { parseRevosaxSnapshot } from './lib/revosax-parser.mjs';
import { historicalBaselineCitation } from './lib/revosax-citation.mjs';
import { adaptBodyBlocks, adaptSaxonText, literalAmendmentStrings } from './lib/revosax-ost-adapter.mjs';
import { createSourceTextLoader } from './audit-ost-residuals.mjs';
import { fsnReferenceIndex, resolveIdentityFields, retainFsnNumber, splitParentheticalTitle } from './lib/norm-title-rules.mjs';

/**
 * Rechtsüberleitung des konsolidierten Ergebnisses. Die Patch-Rezepte werden auf den
 * unveränderten sächsischen Ausgangstext angewendet (ihre Hashes und Erwartungswerte
 * beziehen sich auf die amtliche Quelle); erst das Ergebnis – alle Fassungen, die
 * Historie und die redaktionellen Metadaten – wird mit demselben Adapter wie der
 * REVOSax-Vollbestand nach Ostdeutschland übergeleitet. Provenienzfelder
 * (sourceReferences, sourceNotes, enactingBody) bleiben unverändert; geschützte
 * Fundstellenkürzel (SächsGVBl., SächsABl., …) behält der Adapter bei. Texte, die ein Rezept
 * wörtlich aus der ostdeutschen Änderungsquelle einsetzt, sind Wortlaut des ostdeutschen
 * Normgebers und bleiben unverändert (`preserveByVersion`: versionId → Set, siehe
 * literalAmendmentStrings).
 */
export function applyRechtsueberleitung({ meta, history, versions }, { adapt = true, preserveByVersion } = {}) {
  // Ohne `adapt` bleibt der Wortlaut unverändert; nur die Datensatzform ist dieselbe wie bei
  // übergeleiteten Zielen (gleiche Schlüsselreihenfolge, keine Byte-Diffs bestehender Fassungen).
  const adaptText = (value) => (adapt && typeof value === 'string' ? adaptSaxonText(value) : value);
  const adaptBlocks = (body, preserve) => (adapt ? adaptBodyBlocks(body, { preserve }) : body);
  const adaptedVersions = versions.map((version) => ({
    ...version,
    ...(version.title !== undefined ? { title: adaptText(version.title) } : {}),
    ...(version.shortTitle !== undefined ? { shortTitle: adaptText(version.shortTitle) } : {}),
    ...(version.abbr !== undefined ? { abbr: adaptText(version.abbr) } : {}),
    ...(version.summary !== undefined ? { summary: adaptText(version.summary) } : {}),
    citation: adaptText(version.citation),
    changeNote: adaptText(version.changeNote),
    body: adaptBlocks(version.body, preserveByVersion?.get(version.versionId)),
  }));
  const adaptedMeta = {
    ...meta,
    title: adaptText(meta.title),
    shortTitle: adaptText(meta.shortTitle),
    ...(meta.abbr !== undefined ? { abbr: adaptText(meta.abbr) } : {}),
    keywords: [...new Set((meta.keywords ?? []).map(adaptText))],
    summary: adaptText(meta.summary),
    initialCitation: adaptText(meta.initialCitation),
    ...(meta.predecessor ? { predecessor: adaptText(meta.predecessor) } : {}),
    ...(meta.successor ? { successor: adaptText(meta.successor) } : {}),
  };
  const adaptedHistory = {
    ...history,
    entries: history.entries.map((entry) => ({
      ...entry,
      title: adaptText(entry.title),
      citation: adaptText(entry.citation),
      ...(entry.note !== undefined ? { note: adaptText(entry.note) } : {}),
    })),
  };
  return { meta: adaptedMeta, history: adaptedHistory, versions: adaptedVersions };
}

/**
 * Die Rechtsüberleitung ist auf übernommenes sächsisches Recht gemünzt. Sie wird nur auf
 * Ziele angewandt, deren Ausgangsfassung aus einem REVOSax-Snapshot stammt; eine redaktionell
 * versionierte eigene Ausgangsfassung (existingVersionSeed) bleibt unverändert, weil der
 * Adapter dort Eigennamen überschriebe (Bezirk „Sachsen“ → „Ostdeutschland“).
 */
const VERSION_IDENTITY_FIELDS = ['title', 'shortTitle', 'abbr'];

/**
 * Eine gespeicherte Fassung trägt ihre eigene, redaktionell gepflegte Bezeichnung (`preserved`:
 * die vorhandenen Felder aus title, shortTitle und abbr). Die Bezeichnung steht unabhängig davon,
 * ob die Fassung schon gespeichert war, direkt hinter versionId; sonst ordnet ein zweiter
 * Schreiblauf die Schlüssel einer neu erzeugten Fassung um. Nach dem Zusammenführen wird die
 * Bezeichnung wie beim Erzeugen aufgelöst: Ein neu berechneter Kurztitel, der den gespeicherten
 * Titel wiederholt, oder eine nicht mehr passende Abkürzung entfällt. Mit `stored` (die Fassung ist
 * bereits gespeichert) gelten ausschließlich die gespeicherten Bezeichnungsfelder; ein Schreiblauf
 * ergänzt dort keine neu berechnete Kurzbezeichnung oder Abkürzung.
 */
export function mergeStoredVersionIdentity(version, preserved = {}, sourceReferences = undefined, { stored = false } = {}) {
  // Eine bereits gespeicherte Fassung behält genau ihre Bezeichnungsfelder; neu berechnete
  // Kurzbezeichnungen oder Abkürzungen kommen nur in neu entstehende Fassungen.
  const generated = stored
    ? Object.fromEntries(Object.entries(version).filter(([field]) => !VERSION_IDENTITY_FIELDS.includes(field)))
    : version;
  const identityOrder = Object.fromEntries(VERSION_IDENTITY_FIELDS
    .filter((field) => preserved[field] !== undefined || generated[field] !== undefined)
    .map((field) => [field, undefined]));
  const merged = {
    versionId: version.versionId,
    ...identityOrder,
    ...generated,
    ...(sourceReferences ? { sourceReferences } : {}),
    ...preserved,
  };
  const resolved = resolveIdentityFields(merged);
  for (const field of VERSION_IDENTITY_FIELDS) {
    if (resolved[field] === undefined || resolved[field] === '') delete merged[field];
  }
  return merged;
}

/**
 * Bezeichnung einer Fassung. Nach einer amtlichen Neufassung der Bezeichnung (renameLaw) lautet der
 * verkündete Wert oft „Langtitel (Kurzbezeichnung – Abkürzung)“; die Fassung führt dann den
 * Langtitel als Titel und die Klammerbestandteile als Kurzbezeichnung und Abkürzung. Die
 * Quellenkonfiguration ergänzt nur, was die Klammer nicht nennt. Eine einteilige Klammer bleibt
 * Titelbestandteil, weil sie in amtlichen Titeln oft dazugehört.
 */
export function versionIdentityFields(title, { renamed = false, resultShortTitle, resultAbbr } = {}) {
  const split = renamed ? splitParentheticalTitle(title) : { separator: null };
  if (split.separator !== 'dash') return resolveIdentityFields({ title, shortTitle: resultShortTitle, abbr: resultAbbr });
  return resolveIdentityFields({
    title: split.title,
    shortTitle: split.shortTitle ?? resultShortTitle,
    abbr: split.abbr ?? resultAbbr,
  });
}

/**
 * Bezeichnung einer neu entstehenden Folgefassung. Nach einer amtlichen Neufassung (renameLaw)
 * gilt der verkündete Titel (versionIdentityFields); sonst der konfigurierte Ergebnistitel oder,
 * ohne ihn, die Bezeichnung der zuletzt übernommenen Fassung. Ergibt sich daraus als Titel nur die
 * konfigurierte Kurzbezeichnung (Ergebnistitel gleich resultShortTitle oder eine Neufassung allein
 * der Kurzbezeichnung), behält die Fassung den Langtitel der vorangehenden Fassung
 * (`previousTitle`, bei gespeicherten Fassungen deren gespeicherter Titel) und führt die
 * Kurzbezeichnung als eigenes Feld. Der interne Zustand, gegen den Zielhashes und
 * renameLaw.expectedOld prüfen, bleibt davon unberührt (`stateTitle`).
 */
export function followUpVersionIdentity(stateTitle, {
  renamed = false, snapshotIdentity, previousTitle, resultTitle, resultShortTitle, resultAbbr,
} = {}) {
  if (!renamed && !resultTitle) return snapshotIdentity;
  const fields = renamed
    ? versionIdentityFields(stateTitle, { renamed: true, resultShortTitle, resultAbbr })
    : resolveIdentityFields({ title: resultTitle, shortTitle: resultShortTitle, abbr: resultAbbr });
  const longTitle = previousTitle ?? (renamed ? undefined : snapshotIdentity?.title);
  if (!resultShortTitle || fields.title !== resultShortTitle || !longTitle || longTitle === resultShortTitle) return fields;
  return resolveIdentityFields({ title: longTitle, shortTitle: resultShortTitle, abbr: fields.abbr ?? resultAbbr });
}

const SUNSET_DECISIONS_FILE = 'data/recht/revosax-sunset-decisions.json';

/**
 * Befristung im übernommenen Text eines Konsolidierungsziels (resolution sunset-applies in
 * data/recht/revosax-sunset-decisions.json, Zuordnung über slug). Der Schlüssel muss eine der
 * REVOSax-Fassungen bezeichnen, aus denen das Ziel aufgebaut ist; sonst ist die Zuordnung offen.
 */
export function targetSunsetDecision(slug, source, decisions = {}) {
  const matches = Object.entries(decisions)
    .filter(([, decision]) => decision.slug === slug && decision.resolution === 'sunset-applies');
  if (matches.length === 0) return null;
  if (matches.length > 1) throw new Error(`${slug}: mehr als eine Befristungsentscheidung (${matches.map(([key]) => key).join(', ')})`);
  const [key, decision] = matches[0];
  const snapshotIds = [source, ...(source?.adoptedSources ?? [])]
    .map((entry) => entry?.baselineUrl?.match(/\/vorschrift\/([\d.]+)$/u)?.[1])
    .filter(Boolean);
  if (!snapshotIds.includes(key)) {
    throw new Error(`${slug}: Befristungsentscheidung ${key} bezeichnet keine REVOSax-Fassung des Konsolidierungsziels`);
  }
  return { key, ...decision };
}

function* bodyTexts(blocks = []) {
  for (const block of blocks) {
    for (const field of ['title', 'text']) if (typeof block[field] === 'string') yield block[field];
    if (Array.isArray(block.children)) yield* bodyTexts(block.children);
  }
}

const normalizeSpace = (value) => String(value).normalize('NFC').replace(/\s+/gu, ' ').trim();

/** Historieneinträge, die eine Befristungsentscheidung erzeugt hat (werden bei jedem Lauf neu gebildet). */
export function isSunsetHistoryEntry(entry) {
  return entry.type === 'repeal' && entry.affectingVersionId === null && !entry.relatedNorm &&
    typeof entry.note === 'string' && entry.note.includes(SUNSET_DECISIONS_FILE);
}

/**
 * Wendet eine Befristung aus dem übernommenen Text auf die letzte Folgefassung an: validTo und
 * isCurrent der letzten Fassung, Status und expiryDate der Norm sowie ein Historieneintrag am
 * ersten Tag ohne Geltung (Außerkrafttretensregel, resolveSunsetDates). Fail-closed: Die Befristung muss
 * wörtlich im Text der letzten Fassung stehen (eine ostdeutsche Änderung kann sie gestrichen oder
 * verlängert haben), und keine Änderung darf nach dem letzten Geltungstag wirksam werden.
 */
export function applyConsolidationSunset({ versions, finalBody, recipes = [] }, decision, { referenceDate, slug }) {
  const { expiryDate, historyDate } = resolveSunsetDates(decision, `${slug}: Befristungsentscheidung ${decision.key ?? ''}`.trim());
  const last = versions.at(-1);
  if (expiryDate < last.validFrom) {
    throw new Error(`${slug}: Befristung ${expiryDate} endet vor dem Beginn der letzten Fassung ${last.validFrom}`);
  }
  const late = recipes.find((recipe) => recipe.effectiveDate > expiryDate);
  if (late) throw new Error(`${slug}: Änderung ${late.amendmentAct} wird nach dem Außerkrafttreten ${historyDate} wirksam`);
  const basis = normalizeSpace(decision.basis ?? '');
  if (!basis || ![...bodyTexts(finalBody)].some((text) => normalizeSpace(text).includes(basis))) {
    throw new Error(`${slug}: Befristung „${decision.basis ?? ''}“ steht nicht wörtlich im Text der letzten Fassung`);
  }
  const status = sunsetStatusAt(expiryDate, referenceDate);
  const repealed = status === 'repealed';
  last.validTo = expiryDate;
  last.isCurrent = !repealed;
  return {
    status,
    expiryDate,
    historyEntry: {
      date: historyDate,
      type: 'repeal',
      title: repealed
        ? 'Außer Kraft getreten durch Befristung im übernommenen Text.'
        : 'Tritt durch Befristung im übernommenen Text außer Kraft.',
      citation: last.citation,
      affectingVersionId: null,
      note: `Befristung nach ${decision.basisLocation ?? 'Schlussbestimmung'} der übernommenen Fassung: „${decision.basis}“ Entscheidung dokumentiert in ${SUNSET_DECISIONS_FILE}.`,
    },
  };
}

/**
 * Bezeichnung einer Ausgangs- oder Zusatzfassung aus dem REVOSax-Snapshot. Die Überschrift der
 * Seite (`sourceTitle`) ist oft nur die Kurzbezeichnung; maßgeblich ist der Langtitel der
 * Kennzeile mit Kurzbezeichnung und Abkürzung als eigenen Feldern. Der interne Zustand, gegen den
 * renameLaw.expectedOld prüft, bleibt davon unberührt (`sourceTitle`).
 */
export function snapshotVersionIdentity(parsed, { resultShortTitle, resultAbbr } = {}) {
  return resolveIdentityFields({
    title: parsed.longTitle ?? parsed.sourceTitle,
    shortTitle: resultShortTitle ?? parsed.shortTitle,
    abbr: resultAbbr ?? parsed.abbr,
  });
}

/**
 * Metadaten der ändernden oder aufhebenden Vorschrift nach einer Konsolidierung. Eine Änderung
 * macht sie zur Änderungsvorschrift. Eine reine Aufhebung (repealsLaw), etwa die Schlussbestimmung
 * „gleichzeitig tritt … außer Kraft“ einer neuen Stammvorschrift, lässt ihren Normtyp unberührt.
 * Dasselbe gilt für eine Teilaufhebung (`partialRepeal`), etwa „gleichzeitig treten die Ziffern …
 * außer Kraft“: Ein solches Rezept darf nur Aufhebungsoperationen enthalten.
 */
const PARTIAL_REPEAL_OPERATIONS = new Set(['repealProvision', 'deleteProvision']);

export function affectingActMetadata(act, slug, recipe) {
  if (recipe.partialRepeal && !(recipe.operations ?? []).every((operation) => PARTIAL_REPEAL_OPERATIONS.has(operation.op))) {
    throw new Error(`${recipe.amendmentAct ?? act.slug}: Teilaufhebung (partialRepeal) darf nur repealProvision oder deleteProvision enthalten`);
  }
  return {
    ...act,
    type: recipe.repealsLaw || recipe.partialRepeal ? act.type : 'aenderungsvorschrift',
    affectedNorms: [...new Set([...(act.affectedNorms ?? []), slug])],
  };
}

/**
 * Bezeichnung einer übernommenen Zusatzfassung. Trägt ihr REVOSax-Snapshot dieselbe Kennzeile wie
 * die vorangehende Quelle, ist sie nur ein späterer Textstand ohne neue Bezeichnung: Sie führt die
 * Bezeichnung der vorangehenden Fassung fort (einschließlich einer redaktionell gepflegten). Erst eine
 * geänderte Kennzeile, etwa eine Neubekanntmachung, bringt die Bezeichnung des Snapshots.
 */
export function adoptedVersionIdentity({ previousParsed, adoptedParsed, previousIdentity, snapshotIdentity }) {
  const kennzeile = (parsed) => JSON.stringify([parsed?.sourceTitle, parsed?.longTitle, parsed?.shortTitle, parsed?.abbr]);
  if (!previousParsed || !previousIdentity?.title || kennzeile(previousParsed) !== kennzeile(adoptedParsed)) return snapshotIdentity;
  return {
    title: previousIdentity.title,
    ...(previousIdentity.shortTitle ? { shortTitle: previousIdentity.shortTitle } : {}),
    ...(previousIdentity.abbr ? { abbr: previousIdentity.abbr } : {}),
  };
}

export function usesRechtsueberleitung(source) {
  return Boolean(source?.snapshot || (source?.adoptedSources ?? []).some((entry) => entry.snapshot));
}

const ROOT = process.cwd();
const editorialConfig = await readJson(resolve(ROOT, 'packages/shared/src/config/editorial.json'));
const args = process.argv.slice(2);
const valueAfter = (flag) => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
};
const target = valueAfter('--target');
const all = args.includes('--all');
const write = args.includes('--write');
const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain && (target ? 1 : 0) + (all ? 1 : 0) !== 1) {
  throw new Error('Genau eines von --target <slug> oder --all ist erforderlich.');
}

async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}

/** Bezeichnungsfelder einer gespeicherten Fassung; null, wenn die Fassung neu entsteht. */
async function existingVersionMetadata(normDirectory, versionId) {
  try {
    const existing = await readJson(join(normDirectory, 'versions', `${versionId}.json`));
    return Object.fromEntries(['title', 'shortTitle', 'abbr']
      .filter((field) => existing[field] !== undefined)
      .map((field) => [field, existing[field]]));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

/** Die redaktionell gepflegte Fundstellennummer einer gespeicherten Fassung überlebt die Neuerzeugung. */
async function existingVersionSourceReferences(normDirectory, versionId) {
  try {
    const existing = await readJson(join(normDirectory, 'versions', `${versionId}.json`));
    return fsnReferenceIndex(existing.sourceReferences ?? []);
  } catch (error) {
    if (error.code === 'ENOENT') return new Map();
    throw error;
  }
}

async function writeJson(path, value) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

async function versionRecordsThrough(normDirectory, validFrom) {
  const directory = join(normDirectory, 'versions');
  const versions = await Promise.all((await readdir(directory))
    .filter((file) => file.endsWith('.json'))
    .map((file) => readJson(join(directory, file))));
  return versions
    .filter((version) => version.validFrom <= validFrom)
    .sort((left, right) => left.validFrom.localeCompare(right.validFrom));
}

function uniqueSourceReferences(references) {
  const seen = new Set();
  return references.filter((reference) => {
    const key = JSON.stringify(reference);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function recipeFiles(slug) {
  const directory = resolve(ROOT, 'data/recht/amendments');
  const files = [];
  for (const act of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
    if (!act.isDirectory()) continue;
    const candidate = join(directory, act.name, `${slug}.json`);
    try {
      await readFile(candidate);
      files.push(candidate);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  return files;
}

async function amendmentActText(slug) {
  const versionsDirectory = resolve(ROOT, 'content/normen', slug, 'versions');
  const files = (await readdir(versionsDirectory)).filter((file) => file.endsWith('.json')).sort();
  if (files.length === 0) throw new Error(`${slug}: gespeicherte Änderungsvorschrift besitzt keine Fassung`);
  return (await Promise.all(files.map((file) => readFile(join(versionsDirectory, file), 'utf8')))).join('\n');
}

function normalizeEvidenceText(value) {
  return String(value)
    .normalize('NFKC')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/[:.]$/u, '');
}

async function parseAdoptedSource(slug, source) {
  if (!source.id || !source.versionDate || !source.citation || !source.changeNote) {
    throw new Error(`${slug}: Zusatzquelle benötigt id, versionDate, citation und changeNote`);
  }
  const evidence = source.adoptionEvidence;
  if (!evidence?.amendmentAct || !evidence.sourceProvision || !evidence.text) {
    throw new Error(`${slug}/${source.id}: überprüfbare adoptionEvidence fehlt`);
  }
  const actText = await amendmentActText(evidence.amendmentAct);
  if (!normalizeEvidenceText(actText).includes(normalizeEvidenceText(evidence.text))) {
    throw new Error(`${slug}/${source.id}: Adoptionsbeleg stimmt nicht mit ${evidence.amendmentAct} überein`);
  }
  const snapshot = await readFile(resolve(ROOT, source.snapshot), 'utf8');
  const parsed = parseRevosaxSnapshot(snapshot, { url: source.baselineUrl });
  if (parsed.sourceValidFrom !== source.sourceValidFrom || parsed.sourceValidTo !== source.sourceValidTo) {
    throw new Error(`${slug}/${source.id}: Gültigkeitsintervall weicht vom Snapshot ab`);
  }
  if (source.versionDate < parsed.sourceValidFrom ||
      (parsed.sourceValidTo && source.versionDate > parsed.sourceValidTo)) {
    throw new Error(`${slug}/${source.id}: Snapshot galt nicht am angegebenen Versionsdatum`);
  }
  return { source, parsed };
}

function snapshotReference(source) {
  return {
    kind: 'revosax-snapshot',
    label: source.sourceValidTo
      ? `Amtliche REVOSax-Fassung, gültig ${source.sourceValidFrom} bis ${source.sourceValidTo}`
      : `Amtliche REVOSax-Fassung, gültig ab ${source.sourceValidFrom}`,
    availability: 'versioned',
    localSource: source.snapshot,
    url: source.baselineUrl,
    retrievedAt: source.retrievedAt,
    sha256: source.sourceSha256,
    lawId: source.revosaxLawId,
    sourceValidFrom: source.sourceValidFrom,
    ...(source.sourceValidTo ? { sourceValidTo: source.sourceValidTo } : {}),
  };
}

function applyEditorialSourceResolutions(slug, parsed, resolutions = []) {
  const body = structuredClone(parsed.body);
  const walk = (blocks, visitor) => {
    for (const block of blocks) {
      visitor(block);
      if (block.children) walk(block.children, visitor);
    }
  };
  for (const resolution of resolutions) {
    if (resolution.operation !== 'relabelProvision') {
      throw new Error(`${slug}: unbekannte redaktionelle Quellenauflösung ${resolution.operation}`);
    }
    const matches = [];
    walk(body, (block) => {
      if (block.type === resolution.target.type &&
          block.label === resolution.target.label &&
          block.title === resolution.target.title) matches.push(block);
    });
    if (matches.length !== 1) {
      throw new Error(`${slug}/${resolution.id}: ${matches.length} statt genau einer Quelleneinheit gefunden`);
    }
    matches[0].label = resolution.resolvedLabel;
  }
  return { ...parsed, body };
}

function publicEditorialResolutions(source) {
  return [...(source.editorialResolutions ?? []), ...(source.editorialSourceResolutions ?? [])]
    .map(({ id, status, decisionDate, issue, publishedText, resolvedApplication, rationale, evidence }) => ({
      id,
      status,
      decisionDate,
      issue,
      publishedText,
      resolvedApplication,
      rationale,
      evidence,
    }));
}

function historyEntryKey(entry) {
  return JSON.stringify([
    entry.date,
    entry.type,
    entry.title,
    entry.citation,
    entry.note,
    entry.affectingVersionId,
    entry.relatedNorm,
  ]);
}

// Ändert sich der Text bereits am ersten Geltungstag, ist die gespeicherte Lesefassung
// selbst das Ergebnis. Der Ausgangswortlaut kommt bei jedem Lauf aus dem geprüften Original.
export function publicationSeed(seed, meta, html) {
  const { publicationFile, sourceSha256 } = seed;
  const references = (meta.sourceReferences ?? []).filter((reference) =>
    reference.localSource === publicationFile || reference.derivedSource === publicationFile);
  if (sha256(html) !== sourceSha256 || !references.some((reference) =>
    reference.localSource === publicationFile && reference.sha256 === sourceSha256)) {
    throw new Error(`${meta.slug}: Ausgangsquelle stimmt nicht mit dem geprüften HTML überein`);
  }
  const file = publicationFile.split('/').at(-1);
  const parsed = parsePublicationHtml(file, html, publicationParserOptions(file));
  if (parsed.title !== meta.title || parsed.publicationDate !== meta.publicationDate ||
      parsed.documentDate !== meta.documentDate || !parsed.body?.length) {
    throw new Error(`${meta.slug}: Ausgangsquelle gehört nicht zur Stammnorm`);
  }
  return { body: parsed.body, citation: meta.initialCitation, sourceReferences: references };
}

export async function buildConsolidation(slug, config, sunsetDecisions = {}, incoming = null) {
  const source = config.targets[slug];
  if (!source) throw new Error(`${slug}: Quellenkonfiguration fehlt`);
  const normDirectory = resolve(ROOT, 'content/normen', slug);
  const publicationFile = source.existingVersionSeed?.publicationFile;
  let existingVersionSeed = null;
  let existingSeedMeta = null;
  if (source.existingVersionSeed) {
    const versionId = source.existingVersionSeed.versionId;
    if (!versionId) throw new Error(`${slug}: bestehender Fassungs-Seed benötigt versionId`);
    [existingVersionSeed, existingSeedMeta] = await Promise.all([
      readJson(join(normDirectory, 'versions', `${versionId}.json`)),
      readJson(join(normDirectory, 'meta.json')),
    ]);
    // Der Geltungsbeginn einer eigenen ostdeutschen Stammfassung kann nach ihrer Fassungskennung
    // liegen (verkündet am 23. März, in Kraft am 25. März). Er wird dann ausdrücklich genannt und
    // muss mit der gespeicherten Fassung übereinstimmen; ohne Angabe gilt die Kennung als Beginn.
    const expectedValidFrom = source.existingVersionSeed.validFrom ?? versionId;
    if (existingVersionSeed.versionId !== versionId || existingVersionSeed.validFrom !== expectedValidFrom) {
      throw new Error(`${slug}: bestehender Fassungs-Seed ${versionId} ist nicht als passende Ausgangsfassung gespeichert`);
    }
    if (publicationFile) {
      const original = publicationSeed(source.existingVersionSeed, existingSeedMeta,
        await readFile(resolve(ROOT, publicationFile), 'utf8'));
      if (incoming && (incoming.versionId !== versionId || incoming.validFrom !== expectedValidFrom ||
          sha256(incoming.body) !== sha256(original.body))) {
        throw new Error(`${slug}: importierte Erstfassung weicht vom geprüften Ausgangstext ab`);
      }
      existingVersionSeed = { versionId, validFrom: expectedValidFrom, ...original };
    }
  }
  let baselineSource = source;
  let baselineVersionDate = source.baselineSnapshotDate ?? config.baselineSnapshotDate;
  let rawParsed;
  let seededAdoptedSourceId = null;
  if (source.snapshot && source.sourceSha256) {
    const snapshot = await readFile(resolve(ROOT, source.snapshot), 'utf8');
    rawParsed = parseRevosaxSnapshot(snapshot, { url: source.baselineUrl });
  } else if (existingVersionSeed) {
    baselineVersionDate = existingVersionSeed.validFrom;
    rawParsed = {
      sourceTitle: existingVersionSeed.title ?? existingSeedMeta.title,
      shortTitle: existingVersionSeed.shortTitle ?? existingSeedMeta.shortTitle,
      abbr: existingVersionSeed.abbr ?? existingSeedMeta.abbr,
      documentDate: existingSeedMeta.documentDate,
      body: existingVersionSeed.body,
      sourceNotes: existingVersionSeed.sourceNotes,
    };
  } else {
    const seed = [...(source.adoptedSources ?? [])]
      .filter((entry) => entry.snapshot && entry.sourceSha256)
      .sort((left, right) => left.versionDate.localeCompare(right.versionDate))[0];
    if (!seed) throw new Error(`${slug}: geprüfter REVOSax-Ausgangssnapshot fehlt`);
    const adopted = await parseAdoptedSource(slug, seed);
    baselineSource = seed;
    baselineVersionDate = seed.versionDate;
    seededAdoptedSourceId = seed.id;
    rawParsed = adopted.parsed;
  }
  const parsed = applyEditorialSourceResolutions(slug, rawParsed, source.editorialSourceResolutions);
  const baselineCitation = existingVersionSeed
    ? existingVersionSeed.citation
    : historicalBaselineCitation({
      pageFullCitation: parsed.pageFullCitation ?? parsed.fullCitation,
      sourceValidTo: baselineSource.sourceValidTo,
      // Maßgeblich ist der übernommene Rechtsstand am Tag der Ausgangsfassung, nicht das Ende des
      // REVOSax-Fassungszeitraums: Spätere sächsische Änderungsgesetze gehören nicht ins Zitat.
      citationValidAt: baselineVersionDate,
      baselineCitation: source.baselineCitation,
      sourceCitation: baselineSource.citation,
      context: slug,
    });
  let recipes = await Promise.all((await recipeFiles(slug)).map(async (path) => ({
    ...await readJson(path),
    __file: path.replace(`${ROOT}/`, ''),
  })));
  recipes.sort((left, right) =>
    left.effectiveDate.localeCompare(right.effectiveDate) ||
    (left.sameDayOrder ?? 0) - (right.sameDayOrder ?? 0) ||
    left.__file.localeCompare(right.__file)
  );
  const blockedAt = config.blockedTargets?.[slug]?.effectiveDate;
  if (blockedAt) {
    recipes = recipes.filter((recipe) => recipe.effectiveDate < blockedAt);
  }
  if (existingVersionSeed) {
    if (publicationFile) {
      const first = recipes[0];
      if (first?.effectiveDate !== baselineVersionDate || first.repealsLaw ||
          (first.versionId ?? first.effectiveDate) !== existingVersionSeed.versionId) {
        throw new Error(`${slug}: Änderung der Erstfassung benötigt denselben Geltungsbeginn und dieselbe Kennung`);
      }
    } else {
      recipes = recipes.filter((recipe) => recipe.effectiveDate > baselineVersionDate);
    }
  }
  // Ein gesperrtes Ziel (Quellenkonflikt ab einem Datum) darf ohne nutzbare Rezepte allein
  // aus der Ausgangsfassung bestehen; sonst sind Rezepte Pflicht.
  if (recipes.length === 0 && !blockedAt) throw new Error(`${slug}: keine redaktionell geprüften Patch-Rezepte vorhanden`);
  const recipeGroups = Object.values(Object.groupBy(recipes, (recipe) => recipe.effectiveDate));
  for (const group of recipeGroups) {
    if (group.length < 2) continue;
    const orders = group.map((recipe) => recipe.sameDayOrder);
    if (orders.some((order) => !Number.isInteger(order)) || new Set(orders).size !== orders.length) {
      throw new Error(
        `${slug}: mehrere Änderungen am ${group[0].effectiveDate} benötigen eindeutige ganzzahlige sameDayOrder-Werte`,
      );
    }
  }

  let meta;
  let existingHistory;
  let metaExisted = true;
  try {
    [meta, existingHistory] = await Promise.all([
      readJson(join(normDirectory, 'meta.json')),
      readJson(join(normDirectory, 'history.json')),
    ]);
  } catch (error) {
    if (error.code !== 'ENOENT' || !source.createMeta) throw error;
    metaExisted = false;
    meta = {
      id: slug,
      slug,
      title: parsed.longTitle ?? parsed.sourceTitle,
      shortTitle: parsed.shortTitle,
      ...(parsed.abbr ? { abbr: parsed.abbr } : {}),
      shortTitleSource: 'official',
      ...source.createMeta,
      keywords: [...new Set([...(source.createMeta.keywords ?? []), parsed.sourceTitle, parsed.abbr].filter(Boolean))],
      initialCitation: baselineCitation,
      predecessor: null,
      successor: null,
      status: 'in-force',
      ...((source.documentDate ?? parsed.documentDate)
        ? { documentDate: source.documentDate ?? parsed.documentDate }
        : {}),
      ...(source.createMeta.effectiveDate ? { effectiveDate: source.createMeta.effectiveDate } : {}),
      sourceReferences: [snapshotReference(baselineSource)],
    };
    existingHistory = { initialVersionId: null, entries: [] };
  }
  // Titel, Kurzbezeichnung und Abkürzung gehören zur redaktionellen Metadatenebene. Steht ein
  // Stammnormdatensatz, gewinnt er; die Quellenkonfiguration legt die Identität nur bei der
  // Neuanlage an. Das Titelmodell entscheidet, ob Kurzbezeichnung und Abkürzung überhaupt bestehen.
  const identity = resolveIdentityFields({
    title: (metaExisted ? meta.title : undefined) ?? source.resultTitle ?? parsed.longTitle ?? parsed.sourceTitle,
    shortTitle: (metaExisted ? meta.shortTitle : undefined) ?? source.resultShortTitle,
    abbr: (metaExisted ? meta.abbr : undefined) ?? source.resultAbbr,
  });
  // Die redaktionell gepflegte Fundstellennummer überlebt die Neuerzeugung der Quellenangabe.
  const previousSnapshotReferences = fsnReferenceIndex((metaExisted ? meta.sourceReferences ?? [] : [])
    .filter((reference) => reference.kind === 'revosax-snapshot'));
  let state = { title: parsed.sourceTitle, body: parsed.body };
  // Angezeigte Bezeichnung bis zu einer amtlichen Neufassung (renameLaw): Langtitel der zuletzt
  // übernommenen REVOSax-Fassung; bei einer eigenen Ausgangsfassung deren gespeicherter Titel.
  let snapshotIdentity = existingVersionSeed
    ? resolveIdentityFields({ title: parsed.sourceTitle, shortTitle: source.resultShortTitle, abbr: source.resultAbbr })
    : snapshotVersionIdentity(parsed, source);
  const identityRecord = (fields) => ({
    title: fields.title,
    ...(fields.shortTitle ? { shortTitle: fields.shortTitle } : {}),
    ...(fields.abbr ? { abbr: fields.abbr } : {}),
  });
  const versions = existingVersionSeed
    ? await versionRecordsThrough(normDirectory, baselineVersionDate)
    : [{
      versionId: baselineVersionDate,
      validFrom: baselineVersionDate,
      validTo: null,
      isCurrent: false,
      citation: baselineCitation,
      changeNote: seededAdoptedSourceId
        ? baselineSource.changeNote
        : `Ausgangsfassung zum Rechtsüberleitungsstichtag ${baselineVersionDate}: übernommener Rechtsstand dieses Tages.`,
      sourceReferences: [snapshotReference(baselineSource)],
      sourceNotes: parsed.sourceNotes,
      ...identityRecord(snapshotIdentity),
      body: state.body,
    }];
  if (publicationFile) {
    if (versions.length !== 1 || versions[0].versionId !== existingVersionSeed.versionId) {
      throw new Error(`${slug}: keine eindeutige Erstfassung`);
    }
    versions.pop();
  }
  const historyEntries = existingVersionSeed
    ? []
    : [{
      date: baselineVersionDate,
      type: 'initial',
      title: 'Vollständige Ausgangsfassung zum verbindlichen Stichtag.',
      citation: baselineCitation,
      affectingVersionId: baselineVersionDate,
    }];
  const adoptedSources = await Promise.all(
    (source.adoptedSources ?? [])
      .filter((entry) => entry.id !== seededAdoptedSourceId)
      .sort((left, right) => left.versionDate.localeCompare(right.versionDate))
      .map((entry) => parseAdoptedSource(slug, entry)),
  );
  let previousParsed = existingVersionSeed ? null : parsed;
  for (const adopted of adoptedSources) {
    if (adopted.source.versionDate <= versions.at(-1).validFrom) {
      throw new Error(`${slug}/${adopted.source.id}: Zusatzquelle liegt nicht nach der vorherigen Fassung`);
    }
    if (recipes[0] && adopted.source.versionDate >= recipes[0].effectiveDate) {
      throw new Error(`${slug}/${adopted.source.id}: Zusatzquelle liegt nicht vor der ersten ostdeutschen Änderung`);
    }
    state = { title: adopted.parsed.sourceTitle, body: adopted.parsed.body };
    snapshotIdentity = snapshotVersionIdentity(adopted.parsed, source);
    const adoptedIdentity = adoptedVersionIdentity({
      previousParsed,
      adoptedParsed: adopted.parsed,
      previousIdentity: await existingVersionMetadata(normDirectory, versions.at(-1).versionId) ?? identityRecord(versions.at(-1)),
      snapshotIdentity: identityRecord(snapshotIdentity),
    });
    previousParsed = adopted.parsed;
    versions.push({
      versionId: adopted.source.id,
      validFrom: adopted.source.versionDate,
      validTo: null,
      isCurrent: false,
      citation: adopted.source.citation,
      changeNote: adopted.source.changeNote,
      sourceReferences: [snapshotReference(adopted.source)],
      sourceNotes: adopted.parsed.sourceNotes,
      ...adoptedIdentity,
      body: state.body,
    });
    historyEntries.push({
      date: adopted.source.versionDate,
      type: 'notice',
      title: adopted.source.changeNote,
      citation: adopted.source.citation,
      note: `${adopted.source.adoptionEvidence.amendmentAct}, ${adopted.source.adoptionEvidence.sourceProvision}`,
      affectingVersionId: adopted.source.id,
    });
  }
  let repealRecipe = null;
  let renamed = false;
  // Wörtlich aus ostdeutschen Änderungsquellen eingesetzte Texte gelten ab ihrer Fassung fort.
  const sourceLetters = createSourceTextLoader(ROOT);
  const preserveByVersion = new Map();
  let preserved = new Set();
  // Angezeigter Titel der jeweils vorangehenden Fassung; eine gespeicherte Fassung zählt mit ihrem
  // gespeicherten Titel (siehe followUpVersionIdentity).
  const displayedTitle = async (version) =>
    (await existingVersionMetadata(normDirectory, version.versionId))?.title ?? version.title;
  let previousTitle = versions.length ? await displayedTitle(versions.at(-1)) : undefined;

  for (const group of recipeGroups) {
    const effectiveDate = group[0].effectiveDate;
    const versionIds = new Set(group.map((recipe) => recipe.versionId ?? effectiveDate));
    if (versionIds.size !== 1) {
      throw new Error(`${slug}: Änderungen am ${effectiveDate} verweisen auf verschiedene Folgefassungen`);
    }
    const versionId = [...versionIds][0];
    if (group.some((recipe) => recipe.repealsLaw) && group.length !== 1) {
      throw new Error(`${slug}: vollständige Aufhebung am ${effectiveDate} darf nicht mit weiteren Änderungen gruppiert werden`);
    }

    for (const recipe of group) {
      state = applyPatchRecipe(state, recipe);
      preserved = new Set([...preserved, ...await literalAmendmentStrings(recipe, sourceLetters)]);
      if (recipe.repealsLaw) {
        if (!state.repealed) throw new Error(`${slug}: Aufhebungsrezept markiert die Norm nicht als aufgehoben`);
        if (repealRecipe) throw new Error(`${slug}: mehr als eine vollständige Aufhebung konfiguriert`);
        repealRecipe = recipe;
      } else if (repealRecipe) {
        throw new Error(`${slug}: Änderung nach vollständiger Aufhebung ist unzulässig`);
      }
      historyEntries.push({
        date: effectiveDate,
        type: recipe.repealsLaw ? 'repeal' : 'amendment',
        title: recipe.changeNote,
        citation: recipe.amendmentCitation,
        affectingVersionId: recipe.repealsLaw ? null : versionId,
        relatedNorm: recipe.amendmentAct,
      });
    }

    if (!group[0].repealsLaw) {
      // Die konfigurierte Bezeichnung gilt nur bis zu einer amtlichen Neufassung der Bezeichnung
      // (renameLaw); danach führt die Fassung den verkündeten Titel.
      if (group.some((recipe) => recipe.operations?.some((operation) => operation.op === 'renameLaw'))) renamed = true;
      if (source.resultTitle && !renamed) state.title = source.resultTitle;
      const identityOfVersion = followUpVersionIdentity(state.title, {
        renamed,
        snapshotIdentity,
        previousTitle,
        resultTitle: source.resultTitle,
        resultShortTitle: source.resultShortTitle,
        resultAbbr: source.resultAbbr,
      });
      preserveByVersion.set(versionId, preserved);
      versions.push({
        versionId,
        validFrom: effectiveDate,
        validTo: null,
        isCurrent: false,
        citation: group.at(-1).resultCitation,
        changeNote: group.map((recipe) => recipe.changeNote).join(' '),
        sourceReferences: [
          ...(publicationFile && effectiveDate === baselineVersionDate ? existingVersionSeed.sourceReferences : []),
          ...group.flatMap((recipe) => recipe.sourceReferences ?? []),
        ],
        title: identityOfVersion.title,
        ...(identityOfVersion.shortTitle ? { shortTitle: identityOfVersion.shortTitle } : {}),
        ...(identityOfVersion.abbr ? { abbr: identityOfVersion.abbr } : {}),
        body: state.body,
      });
      previousTitle = await displayedTitle(versions.at(-1));
    }
  }
  versions.forEach((version, index) => {
    const next = versions[index + 1];
    version.validTo = next
      ? previousIsoDate(next.validFrom)
      : repealRecipe
        ? previousIsoDate(repealRecipe.effectiveDate)
        : null;
    version.isCurrent = !next && (!repealRecipe || repealRecipe.effectiveDate > editorialConfig.referenceDate);
  });
  const sunsetDecision = targetSunsetDecision(slug, source, sunsetDecisions);
  if (sunsetDecision && repealRecipe) {
    throw new Error(`${slug}: Befristungsentscheidung ${sunsetDecision.key} und vollständige Aufhebung schließen sich aus`);
  }
  const sunset = sunsetDecision
    ? applyConsolidationSunset({ versions, finalBody: state.body, recipes }, sunsetDecision, {
      referenceDate: editorialConfig.referenceDate,
      slug,
    })
    : null;
  if (sunset) historyEntries.push(sunset.historyEntry);
  // Ein redaktionell belegtes Außerkrafttreten der Metadatenebene (meta.expiryDate, etwa aus einer
  // befristeten Verkündung) begrenzt auch die neu erzeugte letzte Fassung.
  if (!sunset && !repealRecipe && meta.expiryDate) versions.at(-1).validTo = meta.expiryDate;

  const updatedMeta = {
    ...meta,
    // Die öffentliche Normbezeichnung gehört zur redaktionellen Metadatenebene.
    // Der REVOSax-Ausgangstitel darf sie bei einer erneuten Konsolidierung nicht überschreiben.
    title: identity.title,
    ...(identity.shortTitle ? { shortTitle: identity.shortTitle } : {}),
    ...(identity.abbr ? { abbr: identity.abbr } : {}),
    initialCitation: existingVersionSeed ? meta.initialCitation : baselineCitation,
    ...((source.documentDate ?? parsed.documentDate)
      ? { documentDate: source.documentDate ?? parsed.documentDate }
      : {}),
    type: meta.type,
    status: repealRecipe
      ? repealStatusAt(repealRecipe.effectiveDate, editorialConfig.referenceDate)
      : sunset?.status ?? meta.status,
    ...(repealRecipe ? { expiryDate: previousIsoDate(repealRecipe.effectiveDate) } : {}),
    ...(sunset ? { expiryDate: sunset.expiryDate } : {}),
    affectedByNorms: [...new Set([...(meta.affectedByNorms ?? []), ...recipes.map((recipe) => recipe.amendmentAct)])],
    sourceReferences: uniqueSourceReferences([
      ...(existingVersionSeed
        ? (meta.sourceReferences ?? [])
        : [retainFsnNumber(snapshotReference(baselineSource), previousSnapshotReferences)]),
      ...adoptedSources.map(({ source: adoptedSource }) =>
        retainFsnNumber(snapshotReference(adoptedSource), previousSnapshotReferences)),
      ...recipes.flatMap((recipe) => recipe.sourceReferences ?? []),
    ]),
    editorialResolutions: publicEditorialResolutions(source).length
      ? publicEditorialResolutions(source)
      : meta.editorialResolutions,
  };
  // Eine vom Titelmodell verworfene Bezeichnung darf nicht über den Spread von `meta` stehen bleiben.
  if (!identity.shortTitle) delete updatedMeta.shortTitle;
  if (!identity.abbr) delete updatedMeta.abbr;
  if (source.dropAbbr) delete updatedMeta.abbr;
  for (const field of ['documentDate', 'publicationDate', 'effectiveDate', 'expiryDate']) {
    if (updatedMeta[field] === null) delete updatedMeta[field];
  }
  if (publicEditorialResolutions(source).length === 0) delete updatedMeta.editorialResolutions;
  // Hinweise zu Zusatzquellen werden aus der Konfiguration neu erzeugt (Wortlaut kann sich ändern).
  const adoptedVersionIds = new Set(adoptedSources.map(({ source: adoptedSource }) => adoptedSource.id));
  const retainedHistoryEntries = existingHistory.entries.filter((entry) =>
    (existingVersionSeed || entry.type !== 'initial')
    && !isSunsetHistoryEntry(entry)
    && !recipes.some((recipe) => recipe.amendmentAct === entry.relatedNorm)
    && !(entry.type === 'notice' && adoptedVersionIds.has(entry.affectingVersionId))
  );
  const retainedHistoryKeys = new Set(retainedHistoryEntries.map(historyEntryKey));
  const history = {
    ...existingHistory,
    initialVersionId: existingVersionSeed ? existingHistory.initialVersionId : baselineVersionDate,
    entries: [
      ...retainedHistoryEntries,
      ...historyEntries.filter((entry) => !retainedHistoryKeys.has(historyEntryKey(entry))),
    ].sort((left, right) => left.date.localeCompare(right.date)),
  };

  const affectedActs = [];
  for (const recipe of recipes) {
    const actPath = resolve(ROOT, 'content/normen', recipe.amendmentAct, 'meta.json');
    const act = await readJson(actPath);
    affectedActs.push({ path: actPath, value: affectingActMetadata(act, slug, recipe) });
  }

  const versionsWithMetadata = await Promise.all(versions.map(async (version) => {
    const preserved = await existingVersionMetadata(normDirectory, version.versionId);
    const previousReferences = await existingVersionSourceReferences(normDirectory, version.versionId);
    const sourceReferences = version.sourceReferences?.map((reference) => retainFsnNumber(reference, previousReferences));
    return mergeStoredVersionIdentity(version, preserved ?? {}, sourceReferences, { stored: preserved !== null });
  }));
  // Rechtsüberleitung erst auf dem konsolidierten Ergebnis (siehe applyRechtsueberleitung) und
  // nur für Fassungen mit REVOSax-Provenienz; eigene ostdeutsche Vorschriften behalten ihre
  // Eigennamen (siehe usesRechtsueberleitung).
  const transitioned = applyRechtsueberleitung(
    { meta: updatedMeta, history, versions: versionsWithMetadata },
    { adapt: usesRechtsueberleitung(source), preserveByVersion },
  );
  return { transitioned, affectedActs };
}

async function consolidate(slug, config, sunsetDecisions) {
  const { transitioned, affectedActs } = await buildConsolidation(slug, config, sunsetDecisions);
  const normDirectory = resolve(ROOT, 'content/normen', slug);
  console.log(`${slug}: ${transitioned.versions.length} vollständige Fassungen (${transitioned.versions.map((version) => version.validFrom).join(', ')})`);
  if (!write) {
    console.error('Prüflauf: Schreiben erfordert --write.');
    return;
  }
  await Promise.all([
    writeJson(join(normDirectory, 'meta.json'), transitioned.meta),
    writeJson(join(normDirectory, 'history.json'), transitioned.history),
    ...transitioned.versions.map((version) => writeJson(join(normDirectory, 'versions', `${version.versionId}.json`), version)),
    ...affectedActs.map(({ path, value }) => writeJson(path, value)),
  ]);
}

const config = isMain ? await readJson(resolve(ROOT, 'data/recht/consolidation-sources.json')) : null;
const sunsetDecisions = isMain
  ? (await readJson(resolve(ROOT, SUNSET_DECISIONS_FILE)).catch((error) => {
    if (error.code === 'ENOENT') return { decisions: {} };
    throw error;
  })).decisions ?? {}
  : {};
if (isMain && target && config.blockedTargets?.[target] && !config.blockedTargets[target].effectiveDate) {
  throw new Error(`${target}: Konsolidierung gesperrt – ${config.blockedTargets[target].reason}`);
}
if (!isMain) {
  // nur importiert (Tests)
} else if (!all) {
  await consolidate(target, config, sunsetDecisions);
} else {
  const blocked = Object.keys(config.targets).filter((slug) => config.blockedTargets?.[slug]);
  if (blocked.length) console.error(`Gesperrte Ziele werden höchstens bis vor den Konflikt fortgeschrieben: ${blocked.join(', ')}`);
  for (const [slug, source] of Object.entries(config.targets)) {
    if (config.blockedTargets?.[slug] && !config.blockedTargets[slug].effectiveDate) continue;
    // Eigene Stammfassungen laufen gezielt über --target, außer wenn für die Änderung
    // am ersten Geltungstag das unveränderte HTML als Quelle hinterlegt ist.
    if (!source.existingVersionSeed?.publicationFile && !usesRechtsueberleitung(source)) {
      console.error(`${slug}: kein REVOSax-Ausgangssnapshot, Konsolidierung übersprungen`);
      continue;
    }
    const availableRecipes = await Promise.all((await recipeFiles(slug)).map(async (path) => await readJson(path)));
    const usableRecipes = config.blockedTargets?.[slug]?.effectiveDate
      ? availableRecipes.filter((recipe) => recipe.effectiveDate < config.blockedTargets[slug].effectiveDate)
      : availableRecipes;
    if (usableRecipes.length === 0 && !config.blockedTargets?.[slug]?.effectiveDate) {
      console.error(`${slug}: keine Änderungsrezepte, Konsolidierung übersprungen`);
      continue;
    }
    await consolidate(slug, config, sunsetDecisions);
  }
}
