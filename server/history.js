// Remembers past calls for the treasury table. The contract is the source of truth
// for amounts; this file only adds what it does not store, like transaction hashes.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const DIR = new URL('./.data/', import.meta.url);

export function openHistory(contractId) {
  const file = new URL(`${contractId}.json`, DIR);
  let rows = [];
  try { rows = JSON.parse(readFileSync(file, 'utf8')); } catch { /* first run */ }
  return {
    rows: () => [...rows].reverse(),
    upsert(row) {
      const found = rows.find((r) => r.callId === row.callId);
      if (found) Object.assign(found, row); else rows.push(row);
      mkdirSync(DIR, { recursive: true });
      writeFileSync(file, JSON.stringify(rows, null, 1));
    },
  };
}
