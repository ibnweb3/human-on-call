// Reads and writes the local .env file. Testnet keys only.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const FILE = fileURLToPath(new URL('../.env', import.meta.url));

export const loadEnv = () => ({ ...(existsSync(FILE) ? parseEnv(readFileSync(FILE, 'utf8')) : {}), ...process.env });

export function saveEnv(values) {
  const current = existsSync(FILE) ? parseEnv(readFileSync(FILE, 'utf8')) : {};
  const lines = Object.entries({ ...current, ...values }).map(([k, v]) => `${k}=${v}`);
  writeFileSync(FILE, `# Stellar TESTNET keys, made by "npm run setup". Never commit this file.\n${lines.join('\n')}\n`);
}
