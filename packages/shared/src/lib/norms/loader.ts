import type { Dirent } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  ContentValidationError,
  parseNormHistory,
  parseNormMeta,
  parseNormVersion,
  validateNormRecord,
  type NormHistory,
  type NormMeta,
  type NormRecord,
  type NormVersion,
} from '@ostrecht/shared/lib/norms/schema.ts';
import { validateVersionIntervals } from '@ostrecht/shared/lib/norms/versions.ts';
import { resolveRepositoryRoot } from '@ostrecht/shared/lib/repository-root.ts';

const CONTENT_ROOT = join(resolveRepositoryRoot(), 'content', 'normen');

// Pro Norm laufen Metadaten, Verlauf und Fassungen gleichzeitig. Den gesamten
// Bestand in Eingabereihenfolge lesen, ohne Tausende Dateien auf einmal zu öffnen.
async function ladeBestand<T>(slugs: string[], lesen: (slug: string) => Promise<T>): Promise<T[]> {
  const daten: T[] = [];
  const block = 24;
  for (let i = 0; i < slugs.length; i += block) {
    daten.push(...await Promise.all(slugs.slice(i, i + block).map(lesen)));
  }
  return daten;
}

async function readJsonFile(filePath: string): Promise<unknown> {
  try {
    const raw = await readFile(filePath, 'utf8');
    return JSON.parse(raw) as unknown;
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new ContentValidationError(`${filePath}: enthält ungültiges JSON`);
    }

    throw error;
  }
}

async function listDirectories(directoryPath: string): Promise<string[]> {
  try {
    const entries = await readdir(directoryPath, { withFileTypes: true });

    return entries
      .filter((entry: Dirent) => entry.isDirectory())
      .map((entry: Dirent) => entry.name)
      .sort((left: string, right: string) => left.localeCompare(right));
  } catch (error) {
    const nodeError = error as NodeJS.ErrnoException;
    if (nodeError.code === 'ENOENT') {
      return [];
    }

    throw error;
  }
}

async function listJsonFiles(directoryPath: string): Promise<string[]> {
  try {
    const entries = await readdir(directoryPath, { withFileTypes: true });

    return entries
      .filter((entry: Dirent) => entry.isFile() && entry.name.endsWith('.json'))
      .map((entry: Dirent) => entry.name)
      .sort((left: string, right: string) => left.localeCompare(right));
  } catch (error) {
    const nodeError = error as NodeJS.ErrnoException;
    if (nodeError.code === 'ENOENT') {
      return [];
    }

    throw error;
  }
}

export function getNormContentRoot(): string {
  return CONTENT_ROOT;
}

export async function listNormSlugs(): Promise<string[]> {
  return listDirectories(CONTENT_ROOT);
}

export async function loadNormMeta(slug: string): Promise<NormMeta> {
  const filePath = join(CONTENT_ROOT, slug, 'meta.json');
  const json = await readJsonFile(filePath);
  const meta = parseNormMeta(json, `content/normen/${slug}/meta.json`);

  if (meta.slug !== slug) {
    throw new ContentValidationError(
      `content/normen/${slug}/meta.json.slug: muss dem Verzeichnisnamen entsprechen`,
    );
  }

  return meta;
}

export async function loadAllNormMetas(): Promise<NormMeta[]> {
  const slugs = await listNormSlugs();
  const metas = await ladeBestand(slugs, loadNormMeta);
  return metas.sort((left, right) => left.title.localeCompare(right.title));
}

export async function loadNormHistory(slug: string): Promise<NormHistory> {
  const filePath = join(CONTENT_ROOT, slug, 'history.json');
  const json = await readJsonFile(filePath);
  return parseNormHistory(json, `content/normen/${slug}/history.json`);
}

export async function loadNormVersions(slug: string): Promise<NormVersion[]> {
  const versionsDirectory = join(CONTENT_ROOT, slug, 'versions');
  const fileNames = await listJsonFiles(versionsDirectory);

  const versions = await Promise.all(
    fileNames.map(async (fileName) => {
      const filePath = join(versionsDirectory, fileName);
      const json = await readJsonFile(filePath);
      const version = parseNormVersion(json, `content/normen/${slug}/versions/${fileName}`);
      const versionIdFromFile = fileName.replace(/\.json$/u, '');

      if (version.versionId !== versionIdFromFile) {
        throw new ContentValidationError(
          `content/normen/${slug}/versions/${fileName}.versionId: muss dem Dateinamen entsprechen`,
        );
      }

      return version;
    }),
  );

  return versions.sort((left, right) => left.validFrom.localeCompare(right.validFrom));
}

export async function loadNorm(slug: string): Promise<NormRecord> {
  const [meta, history, versions] = await Promise.all([
    loadNormMeta(slug),
    loadNormHistory(slug),
    loadNormVersions(slug),
  ]);

  const record = validateNormRecord({ meta, history, versions }, slug);
  validateVersionIntervals(record);
  return record;
}

export async function loadAllNorms(): Promise<NormRecord[]> {
  const slugs = await listNormSlugs();
  const records = await ladeBestand(slugs, loadNorm);

  return records.sort((left, right) => left.meta.title.localeCompare(right.meta.title));
}

// Die reinen Fassungshelfer liegen in versions.ts, damit Worker-Code sie ohne
// die Dateiloader (node:fs) importieren kann; hier nur zur Kompatibilität.
export { getCurrentVersion, getVersionById } from '@ostrecht/shared/lib/norms/versions.ts';
