import { readFileSync } from 'node:fs';
import path from 'node:path';
import { resolveRepositoryRoot } from '@ostrecht/shared/lib/repository-root.ts';

const dataRoot = path.join(resolveRepositoryRoot(), 'public', 'data', 'kreisreform');

export function readMapData<T>(fileName: string): T {
  return JSON.parse(readFileSync(path.join(dataRoot, fileName), 'utf8')) as T;
}
