#!/usr/bin/env node

import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';

import {
  HISTORICAL_PUBLICATION_PAGE_RANGE_MAP,
  hasPublicationTranscription,
  pageRangeForPublication,
  pdfPageCount,
  preserveVerifiedAt,
  publicationIdentityKey,
  publicationPdfFileName,
  publicationPdfPublicPath,
  publicationSourceReferences,
  resolvePublicationPdf,
  retainUnrelatedPublicationSourceReferences,
  syncNormIssueSourceReferences,
} from './lib/publication-pdf.mjs';

const ROOT = process.cwd();
const write = process.argv.includes('--write');
const publicationRoot = resolve(ROOT, 'content/verkuendungen');
const normRoot = resolve(ROOT, 'content/normen');
const sourceRoot = resolve(ROOT, 'Gesetze');
const publicRoot = resolve(ROOT, 'public/assets/recht');
// Neu verknüpfte Quellen gelten zum redaktionellen Stichtag als geprüft; ein bereits
// dokumentiertes Prüfdatum bleibt unverändert (preserveVerifiedAt).
const { referenceDate } = JSON.parse(await readFile(resolve(ROOT, 'packages/shared/src/config/editorial.json'), 'utf8'));

async function writeJson(path, value) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

async function versionSourceReferences(normSlug) {
  const versionRoot = join(normRoot, normSlug, 'versions');
  const fileNames = await readdir(versionRoot).catch((error) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const versions = await Promise.all(fileNames.filter((name) => name.endsWith('.json')).map(async (name) =>
    JSON.parse(await readFile(join(versionRoot, name), 'utf8'))));
  return versions.flatMap((version) => version.sourceReferences ?? []);
}

function isCorrectlyLinked(publication, pdfFileNames) {
  const reference = (publication.sourceReferences ?? []).find((entry) =>
    entry.kind === 'primary-pdf' && entry.availability === 'versioned');
  if (!reference?.localSource || !publication.pdf) return false;
  const fileName = basename(reference.localSource);
  return pdfFileNames.includes(fileName) && publication.pdf === publicationPdfPublicPath(publication.slug);
}

const [publicationFiles, sourceFiles] = await Promise.all([
  readdir(publicationRoot),
  readdir(sourceRoot),
]);
const pdfFileNames = sourceFiles.filter((fileName) => /\.pdf$/iu.test(fileName));
const htmlFileNames = new Set(sourceFiles.filter((fileName) => /\.html$/iu.test(fileName)));
const statistics = {
  publications: 0,
  withHtml: 0,
  withPdfInSource: 0,
  correctlyLinkedBefore: 0,
  newlyLinked: 0,
  stillWithoutPdf: 0,
  ambiguous: [],
  newlyLinkedFiles: [],
  missing: [],
};

for (const fileName of publicationFiles.filter((name) => name.endsWith('.json')).sort()) {
  const path = join(publicationRoot, fileName);
  const publication = JSON.parse(await readFile(path, 'utf8'));
  statistics.publications += 1;
  const existingHtmlSource = (publication.sourceReferences ?? [])
    .map((reference) => reference.localSource)
    .find((source) => /\.html$/iu.test(String(source ?? '')) && htmlFileNames.has(basename(source)));
  const conventionalHtml = `${publication.title}.html`;
  const htmlFileName = existingHtmlSource
    ? basename(existingHtmlSource)
    : htmlFileNames.has(conventionalHtml) ? conventionalHtml : null;
  if (htmlFileName) statistics.withHtml += 1;
  const resolved = resolvePublicationPdf({
    publication: publication.publication,
    year: publication.year,
    issue: publication.issue,
    htmlFileName,
    pdfFileNames,
    sourceReferences: publication.sourceReferences,
  });
  const correctBefore = isCorrectlyLinked(publication, pdfFileNames);
  if (correctBefore) statistics.correctlyLinkedBefore += 1;
  if (!resolved.fileName) {
    statistics.stillWithoutPdf += 1;
    if (resolved.strategy === 'ambiguous') statistics.ambiguous.push({ slug: publication.slug, candidates: resolved.candidates });
    else statistics.missing.push(publication.slug);
    continue;
  }
  statistics.withPdfInSource += 1;
  const [pdfBytes, htmlBytes] = await Promise.all([
    readFile(join(sourceRoot, resolved.fileName)),
    htmlFileName ? readFile(join(sourceRoot, htmlFileName)) : null,
  ]);
  const pageCount = pdfPageCount(pdfBytes);
  const identity = publicationIdentityKey(publication.publication, publication.year, publication.issue);
  const correctedEntryRange = HISTORICAL_PUBLICATION_PAGE_RANGE_MAP[identity];
  const correctedEntries = correctedEntryRange && publication.entries?.length === 1
    ? publication.entries.map((entry) => ({ ...entry, pages: correctedEntryRange, startPage: undefined }))
    : publication.entries;
  const publicationWithCorrectedEntries = { ...publication, entries: correctedEntries };
  const hasEntryPage = (publicationWithCorrectedEntries.entries ?? []).some((entry) =>
    entry.pages ?? entry.startPage
  );
  const existingPageRange = (publication.sourceReferences ?? []).find((reference) =>
    ['structured-html-transcription', 'legacy-markdown-transcription', 'primary-pdf'].includes(reference.kind) &&
    reference.pageRange
  )?.pageRange;
  const pageRange = hasEntryPage
    ? pageRangeForPublication(publicationWithCorrectedEntries, pageCount)
    : existingPageRange ?? pageRangeForPublication(publicationWithCorrectedEntries, pageCount);
  const verifiedAt = (publication.sourceReferences ?? [])
    .find((reference) =>
      ['structured-html-transcription', 'primary-pdf'].includes(reference.kind) &&
      reference.verifiedAt
    )?.verifiedAt ?? referenceDate;
  const soleSource = !hasPublicationTranscription(publication.sourceReferences, htmlFileName);
  const modernReferences = preserveVerifiedAt(publicationSourceReferences({
    htmlFileName,
    htmlBytes,
    pdfFileName: resolved.fileName,
    pdfBytes,
    pageRange,
    verifiedAt,
    soleSource,
  }), publication.sourceReferences);
  const updated = {
    ...publicationWithCorrectedEntries,
    pdf: publicationPdfPublicPath(publication.slug),
    sourceReferences: [
      ...modernReferences,
      ...retainUnrelatedPublicationSourceReferences(publication.sourceReferences, {
        htmlFileName,
        pdfFileName: resolved.fileName,
        retainLegacyMarkdown: !htmlFileName,
      }),
    ],
  };
  if (!correctBefore) {
    statistics.newlyLinked += 1;
    statistics.newlyLinkedFiles.push({ slug: publication.slug, pdf: resolved.fileName, strategy: resolved.strategy });
  }
  if (write) {
    await writeJson(path, updated);
    await mkdir(publicRoot, { recursive: true });
    await copyFile(join(sourceRoot, resolved.fileName), join(publicRoot, publicationPdfFileName(publication.slug)));
    for (const entry of correctedEntries ?? []) {
      if (!entry.normSlug) continue;
      const metaPath = join(normRoot, entry.normSlug, 'meta.json');
      try {
        const meta = JSON.parse(await readFile(metaPath, 'utf8'));
        const entryRange = entry.pages ?? entry.startPage ?? pageRange;
        // Das Prüfdatum der Ausgabe wird übernommen; ein späteres, bereits an der Norm
        // dokumentiertes Prüfdatum derselben Datei bleibt erhalten.
        const normReferences = preserveVerifiedAt(publicationSourceReferences({
          htmlFileName,
          htmlBytes,
          pdfFileName: resolved.fileName,
          pdfBytes,
          pageRange: entryRange,
          verifiedAt,
          soleSource,
        }), meta.sourceReferences);
        await writeJson(metaPath, {
          ...meta,
          sourceReferences: syncNormIssueSourceReferences(meta.sourceReferences, {
            issueReferences: normReferences,
            htmlFileName,
            pdfFileName: resolved.fileName,
            retainLegacyMarkdown: !htmlFileName,
            versionReferences: await versionSourceReferences(entry.normSlug),
          }),
        });
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
  }
}

console.log(JSON.stringify(statistics, null, 2));
if (!write) console.error('Prüflauf: Schreiben mit --write.');
