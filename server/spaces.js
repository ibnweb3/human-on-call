// Finds the space for an ID. New ones cost nothing until they are set up or used, so
// visitors who only look around leave no trace on disk or on Stellar.
import { inData, listData, readJson, writeJson } from './files.js';
import { newSpace, openSpace } from './space.js';

const ID = /^[0-9a-f]{10}$/;
const MAX_OPEN = 3000;
const IDLE_MS = 2 * 60 * 60 * 1000;

export function openSpaces({ folder, ...shared }) {
  const open = new Map(); // id -> { space, usedAt }
  const file = (id, kind) => inData(folder, `${id}.${kind}.json`);

  function add(saved) {
    const space = openSpace(saved, {
      ...shared, callsFile: file(saved.id, 'calls'), store: () => writeJson(file(saved.id, 'space'), saved),
    });
    open.set(saved.id, { space, usedAt: Date.now() });
    return space;
  }

  setInterval(() => {
    for (const [id, { space, usedAt }] of open) if (Date.now() - usedAt > IDLE_MS && !space.busy()) open.delete(id);
  }, 600_000).unref();

  // Calls that were still open when the server stopped have to be settled.
  for (const name of listData(folder)) {
    const [id, kind] = name.split('.');
    if (kind !== 'calls' || !readJson(file(id, 'calls'), []).some((r) => r.status === 'active')) continue;
    const saved = readJson(file(id, 'space'), null);
    if (saved) add(saved);
  }

  return {
    /** Is any chat or call still open? Then somebody has to stay awake to settle it. */
    openCases: () => [...open.values()].some(({ space }) => space.openCase()),
    get(id) {
      if (!ID.test(id)) return null;
      const found = open.get(id);
      if (found) { found.usedAt = Date.now(); return found.space; }
      const saved = readJson(file(id, 'space'), null);
      return saved && add(saved);
    },
    create() {
      if (open.size >= MAX_OPEN) throw new Error('Too many people are here right now. Please try again soon.');
      const saved = newSpace();
      return { space: add(saved), keys: { id: saved.id, owner: saved.ownerKey, staff: saved.staffKey } };
    },
  };
}
