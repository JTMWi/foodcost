"use strict";
/* SQLite has one connection, so a transaction that awaits (restore, import) would otherwise take in whatever other requests
   run on that connection meanwhile: their writes would be rolled back with it, and a second BEGIN would fail. This wraps the
   plain statement functions so that, while a transaction is open, statements from outside it wait, and transactions run one at a time.
   Statements made through the `t` handle given to the transaction callback (and anything awaited inside it) pass straight through. */
const { AsyncLocalStorage } = require("async_hooks");

module.exports = function gate(raw, begin, commit, rollback) {
  const inside = new AsyncLocalStorage();
  let open = null;                      // promise that settles when the open transaction ends
  let tail = Promise.resolve();         // queue of transactions
  const wait = async () => { while (open && !inside.getStore()) await open.catch(() => {}); };
  const wrap = (f) => async (...args) => { await wait(); return f(...args); };
  const a = {
    all: wrap(raw.all), get: wrap(raw.get), run: wrap(raw.run), exec: wrap(raw.exec),
    tx: (fn) => {
      if (inside.getStore()) return fn(a);   // already inside one: join it
      const mine = tail.then(async () => {
        let done; open = new Promise((r) => (done = r));
        try {
          await raw.exec(begin);
          try { const r = await inside.run(true, () => fn(a)); await raw.exec(commit); return r; }
          catch (e) { try { await raw.exec(rollback); } catch { /* nothing open */ } throw e; }
        } finally { open = null; done(); }
      });
      tail = mine.catch(() => {});
      return mine;
    },
  };
  return a;
};
