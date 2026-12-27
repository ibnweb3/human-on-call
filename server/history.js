// Remembers past calls for the treasury table. The contract is the source of truth
// for amounts; this file only adds what it does not store, like transaction hashes.
import { readJson, writeJson } from './files.js';

export function openHistory(file) {
  const rows = readJson(file, []);
  return {
    rows: () => [...rows].reverse(),
    upsert(row) {
      const found = rows.find((r) => r.callId === row.callId);
      if (found) Object.assign(found, row); else rows.push(row);
      writeJson(file, rows);
    },
  };
}
