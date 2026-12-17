import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';

export const PDF_AUDIT_VERIFIED_AT = '2026-08-28';

// Historische Originale, deren intern überlieferter Dateiname die amtliche
// Reihenbezeichnung verkürzt. Die Zuordnung bleibt klein, explizit und wird
// nur akzeptiert, wenn genau diese Datei tatsächlich im Quellenbestand liegt.
export const HISTORICAL_PDF_FILE_MAP = {
  'OGVBl.|2025|8': 'GVBl. 2025 Nr. 8.pdf',
  'OGVBl.|2026|12': 'GVBl. 2026 Nr. 12.pdf',
};

// Ausgabe 2/2026 trägt im erhaltenen Original noch die alte Kopfbezeichnung
// OABl. Die fachlich geklärte Dokumentidentität ist trotzdem ausschließlich
// die StAnzO.-Ausgabe; andere OABl.-Jahre und -Nummern bleiben eigenständig.
export const PUBLICATION_IDENTITY_ALIASES = {
  'OABl.|2026|2': 'StAnzO.|2026|2',
};

export const HISTORICAL_PUBLICATION_PAGE_RANGE_MAP = {
  // Das Altmetadatum „1-7“ widersprach dem sechsseitigen Original. Inhalts-
  // verzeichnis und Druckseiten des PDFs weisen die Richtlinie auf S. 2–6 aus.
  'StAnzO.|2026|5': '2–6',
};

// Öffentlicher Name eines Ausgaben-PDFs ist der Slug der Ausgabe. Der interne Quellenname
// bleibt unverändert (er belegt die Herkunft); die ausgelieferte Adresse enthält damit
// weder Leerzeichen noch Punkte und ist ohne Kodierung zitierbar.
export function publicationPdfFileName(slug) {
  return `${slug}.pdf`;
}

export function publicationPdfPublicPath(slug) {
  return `/assets/recht/${publicationPdfFileName(slug)}`;
}

export function canonicalPublicationIdentity(publication, year, issue) {
  const identity = `${publication}|${year}|${String(issue).replace(/^0+(?=\d)/u, '')}`;
  return PUBLICATION_IDENTITY_ALIASES[identity] ?? identity;
}

export function publicationIdentityKey(publication, year, issue) {
  return canonicalPublicationIdentity(publication, year, issue);
}

export function publicationIdentityFromPdfFileName(fileName) {
  const normalized = String(fileName).normalize('NFC');
  const standard = normalized.match(/^(OABl|OGVBl|OVertrBl|StAnzO)\.?\s*(\d{4})\s*Nr\.?\s*(\d+)\.pdf$/iu);
  if (standard) {
    const publication = {
      oabl: 'OABl.', ogvbl: 'OGVBl.', overtrbl: 'OVertrBl.', stanzo: 'StAnzO.',
    }[standard[1].toLocaleLowerCase('de')];
    return publicationIdentityKey(publication, Number(standard[2]), standard[3]);
  }
  const gmbl = normalized.match(/^GMBl[-.\s]*(\d+)[-.\s]*(\d{4})\.pdf$/iu);
  return gmbl ? publicationIdentityKey('GMBl.', Number(gmbl[2]), gmbl[1]) : null;
}

export function pdfPageCount(bytes) {
  const buffer = Buffer.from(bytes);
  const pdf = buffer.toString('latin1');
  const pages = (text) => (text.match(/\/Type\s*\/Page\b/gu) ?? []).length;
  let count = pages(pdf);
  // PDF ab 1.5 kann Seitenobjekte in Objektströmen ablegen. Nur diese
  // dekomprimieren, keine Bild-, Schrift- oder Seiteninhaltsströme.
  for (const match of pdf.matchAll(/<<([^<>]*\/Type\s*\/ObjStm\b[^<>]*)>>\s*stream\r?\n/gu)) {
    const dict = match[1];
    const length = Number(dict.match(/\/Length\s+(\d+)\b(?!\s+\d+\s+R\b)/u)?.[1]);
    const start = match.index + match[0].length;
    if (!length || !/\/Filter\s*\/FlateDecode\b/u.test(dict) || !/^\s*endstream\b/u.test(pdf.slice(start + length))) {
      throw new Error('Nicht unterstützter PDF-Objektstrom bei der Seitenzählung');
    }
    const objects = inflateSync(buffer.subarray(start, start + length), { maxOutputLength: 16 * 1024 * 1024 });
    count += pages(objects.toString('latin1'));
  }
  if (count < 1) throw new Error('PDF-Seitenzahl konnte nicht aus den Seitenobjekten ermittelt werden');
  return count;
}

export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function resolvePublicationPdf({
  publication,
  year,
  issue,
  htmlFileName,
  configuredPdfFileName,
  pdfFileNames,
  sourceReferences = [],
}) {
  const available = new Set(pdfFileNames);
  const identity = publicationIdentityKey(publication, year, issue);
  const explicit = [
    configuredPdfFileName,
    HISTORICAL_PDF_FILE_MAP[identity],
    ...sourceReferences
      .map((reference) => reference.localSource)
      .filter((source) => /\.pdf$/iu.test(String(source ?? '')))
      .map((source) => String(source).split('/').at(-1)),
  ].filter((fileName) => fileName && available.has(fileName));
  if (explicit.length > 0) return { fileName: [...new Set(explicit)][0], strategy: 'explicit' };

  const exact = String(htmlFileName ?? '').replace(/\.html$/iu, '.pdf');
  if (exact && available.has(exact)) return { fileName: exact, strategy: 'exact-basename' };

  const candidates = pdfFileNames.filter((fileName) => publicationIdentityFromPdfFileName(fileName) === identity);
  if (candidates.length === 1) return { fileName: candidates[0], strategy: 'publication-identity' };
  if (candidates.length > 1) return { fileName: null, strategy: 'ambiguous', candidates };
  return { fileName: null, strategy: 'missing', candidates: [] };
}

export function pageRangeForPublication(publication, pageCount) {
  const starts = (publication.entries ?? []).flatMap((entry) => {
    const value = entry.pages ?? entry.startPage;
    const first = String(value ?? '').match(/^\d+/u)?.[0];
    return first ? [Number(first)] : [];
  });
  const start = starts.length > 0 ? Math.min(...starts) : 1;
  return `${start}${start === pageCount ? '' : `–${pageCount}`}`;
}

export function publicationSourceReferences({
  htmlFileName,
  htmlBytes,
  pdfFileName,
  pdfBytes,
  pageRange,
  verifiedAt = PDF_AUDIT_VERIFIED_AT,
  // Liegt weder eine HTML- noch eine andere Transkription derselben Ausgabe vor, ist das PDF
  // die einzige amtliche Quelle: Es trägt die Angaben des Datensatzes selbst und kontrolliert
  // keine abgeleitete Fassung.
  soleSource = false,
}) {
  const htmlSource = htmlFileName ? `Gesetze/${htmlFileName}` : null;
  if (soleSource && htmlSource) throw new Error(`${pdfFileName}: einzige Quelle trotz HTML-Fassung ${htmlFileName}`);
  const references = [];
  if (htmlSource && htmlBytes) {
    references.push({
      kind: 'structured-html-transcription',
      label: 'Vollständige strukturtragende HTML-Fassung der amtlichen Ausgabe',
      availability: 'versioned',
      localSource: htmlSource,
      sha256: sha256(htmlBytes),
      mediaType: 'text/html',
      ...(pageRange ? { pageRange } : {}),
      verifiedAt,
      sourceRole: 'structure-bearing',
    });
  }
  if (pdfFileName && pdfBytes) {
    references.push({
      kind: 'primary-pdf',
      label: soleSource ? 'Amtliche Veröffentlichungsfassung' : 'Amtliche visuelle Veröffentlichungsfassung',
      availability: 'versioned',
      localSource: `Gesetze/${pdfFileName}`,
      sha256: sha256(pdfBytes),
      mediaType: 'application/pdf',
      pageCount: pdfPageCount(pdfBytes),
      ...(pageRange ? { pageRange } : {}),
      verifiedAt,
      sourceRole: soleSource ? 'structure-bearing' : 'visual-control',
      ...(htmlSource ? { derivedSource: htmlSource } : {}),
    });
  }
  return references;
}

const TRANSCRIPTION_KINDS = new Set([
  'structured-html-transcription',
  'legacy-markdown-transcription',
  'supplementary-markdown-transcription',
  'structured-docx-source',
]);

/** Führt die Ausgabe neben dem PDF eine Transkription? Sonst ist das PDF die einzige Quelle. */
export function hasPublicationTranscription(references = [], htmlFileName = null) {
  return Boolean(htmlFileName) || (references ?? []).some((reference) => TRANSCRIPTION_KINDS.has(reference?.kind));
}

// Prüfdaten dürfen bei einer Neuableitung nie hinter einen bereits dokumentierten
// Stand zurückfallen: Trägt der Bestand für dieselbe Datei (gleicher Pfad und –
// falls beidseitig vorhanden – gleicher Hash) ein späteres verifiedAt, bleibt es
// erhalten. Sonst würde jeder Sync-Lauf das Audit-Datum auf die Konstante zurücksetzen.
export function preserveVerifiedAt(references, existingReferences = []) {
  const existing = (existingReferences ?? []).filter((reference) => reference?.localSource && reference.verifiedAt);
  return (references ?? []).map((reference) => {
    if (!reference?.localSource) return reference;
    const match = existing.find((candidate) =>
      candidate.localSource === reference.localSource &&
      (!candidate.sha256 || !reference.sha256 || candidate.sha256 === reference.sha256)
    );
    if (!match) return reference;
    if (reference.verifiedAt && reference.verifiedAt >= match.verifiedAt) return reference;
    return { ...reference, verifiedAt: match.verifiedAt };
  });
}

// Eine vom Abgleich erzeugte Normreferenz zeigt auf die Ausgabedatei selbst und leitet sich
// höchstens aus deren HTML-Fassung ab (Form aus publicationSourceReferences).
function isIssueSyncReference(reference, { htmlSource, pdfSource }) {
  if (reference?.kind === 'structured-html-transcription') {
    return Boolean(htmlSource) && reference.localSource === htmlSource && !reference.derivedSource;
  }
  if (reference?.kind === 'primary-pdf') {
    return reference.localSource === pdfSource && (reference.derivedSource ?? null) === htmlSource;
  }
  return false;
}

// Redaktionell gepflegte Belege derselben Ausgabe: eine eigene Transkription, die aus dem
// Ausgaben-PDF abgeleitet ist, oder ein PDF-Beleg, der auf eine solche Transkription verweist.
function isCuratedIssueReference(reference, sources) {
  if (!['structured-html-transcription', 'structured-docx-source', 'primary-pdf'].includes(reference?.kind)) return false;
  if (isIssueSyncReference(reference, sources)) return false;
  return reference.localSource === sources.pdfSource || reference.derivedSource === sources.pdfSource;
}

/**
 * Schreibt die Quellenangaben einer in der Ausgabe verkündeten Norm fort. Belegt die Norm die
 * Ausgabe bereits redaktionell – an der Norm oder an einer ihrer Fassungen –, bleiben diese
 * Angaben maßgeblich; der Abgleich ergänzt dann weder die Gesamtausgabe als zweite
 * strukturtragende Quelle noch ändert er geprüfte Seitenbereiche. Nur ein geänderter Dateihash
 * des Ausgaben-PDFs wird nachgetragen. Sonst ersetzt er die Referenzen derselben Ausgabe.
 */
export function syncNormIssueSourceReferences(existingReferences, {
  issueReferences,
  htmlFileName,
  pdfFileName,
  retainLegacyMarkdown = false,
  versionReferences = [],
}) {
  const references = existingReferences ?? [];
  const sources = {
    htmlSource: htmlFileName ? `Gesetze/${htmlFileName}` : null,
    pdfSource: `Gesetze/${pdfFileName}`,
  };
  if ([...references, ...versionReferences].some((reference) => isCuratedIssueReference(reference, sources))) {
    const pdf = (issueReferences ?? []).find((reference) => reference.kind === 'primary-pdf');
    return references.map((reference) =>
      pdf && reference.kind === 'primary-pdf' && reference.localSource === sources.pdfSource &&
      reference.sha256 && reference.sha256 !== pdf.sha256
        ? { ...reference, sha256: pdf.sha256, pageCount: pdf.pageCount }
        : reference
    );
  }
  return [
    ...(issueReferences ?? []),
    ...retainUnrelatedPublicationSourceReferences(references, { htmlFileName, pdfFileName, retainLegacyMarkdown }),
  ];
}

export function retainUnrelatedPublicationSourceReferences(references, {
  htmlFileName,
  pdfFileName,
  retainLegacyMarkdown = false,
} = {}) {
  return (references ?? []).filter((reference) => {
    const sourceFileName = reference.localSource ? reference.localSource.split('/').at(-1) : null;
    if (reference.kind === 'primary-pdf' && sourceFileName === pdfFileName) return false;
    if (reference.kind === 'structured-html-transcription' && sourceFileName === htmlFileName) return false;
    if (reference.kind === 'legacy-markdown-transcription' && !retainLegacyMarkdown) return false;
    return !(
      reference.kind === 'original' &&
      reference.availability === 'not-versioned' &&
      /(?:Original|PDF)/iu.test(reference.label ?? '')
    );
  });
}
