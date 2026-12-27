// Small JSON files on disk. DATA_DIR moves them, for hosts that keep only one folder.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DATA = process.env.DATA_DIR || fileURLToPath(new URL('./.data', import.meta.url));
export const inData = (...path) => join(DATA, ...path);

export function readJson(file, fallback) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch (e) {
    if (e.code !== 'ENOENT') console.error(`Could not read ${file}:`, e.message);
    return fallback;
  }
}
/** Written next to the old file and swapped in, so a crash can't leave half a file. */
export function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.new`, JSON.stringify(value, null, 1), { mode: 0o600 });
  renameSync(`${file}.new`, file);
}
