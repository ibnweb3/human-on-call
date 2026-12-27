// Small JSON records, by name. On a computer they are files in DATA_DIR. On Cloudflare,
// where there is no disk, cloudflare/worker.js swaps in the storage it has.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const folder = () => process.env.DATA_DIR || fileURLToPath(new URL('./.data', import.meta.url));
const disk = {
  read(name) {
    const file = join(folder(), name);
    return existsSync(file) ? readFileSync(file, 'utf8') : undefined;
  },
  /** Written next to the old file and swapped in, so a crash can't leave half a file. */
  write(name, text) {
    const file = join(folder(), name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(`${file}.new`, text, { mode: 0o600 });
    renameSync(`${file}.new`, file);
  },
  list: (within) => (existsSync(join(folder(), within)) ? readdirSync(join(folder(), within)) : []),
};

let store = disk;
export const useStore = (other) => { store = other; };

export const inData = (...path) => path.join('/');
export const listData = (within) => store.list(within);
export function readJson(name, fallback) {
  try {
    const text = store.read(name);
    return text === undefined ? fallback : JSON.parse(text);
  } catch (e) {
    console.error(`Could not read ${name}:`, e.message);
    return fallback;
  }
}
export const writeJson = (name, value) => store.write(name, JSON.stringify(value));
