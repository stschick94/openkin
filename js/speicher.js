// Speichert den Stammbaum nur in diesem Browser (IndexedDB).
let rev = 0;

const open = () => new Promise((ok, fail) => {
  const r = indexedDB.open('stammbaum', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('daten');
  r.onsuccess = () => ok(r.result);
  r.onerror = () => fail(r.error);
});

export async function laden() {
  const db = await open();
  try {
    return await new Promise((ok, fail) => {
      const r = db.transaction('daten').objectStore('daten').get('aktuell');
      r.onsuccess = () => { rev = r.result?.rev ?? 0; ok(r.result ?? null); };
      r.onerror = () => fail(r.error);
    });
  } finally { db.close(); }
}

// Bricht ab, wenn ein anderer Tab inzwischen gespeichert hat.
async function schreiben(wert) {
  const db = await open();
  try {
    await new Promise((ok, fail) => {
      const tx = db.transaction('daten', 'readwrite');
      const store = tx.objectStore('daten');
      let konflikt = false;
      const r = store.get('aktuell');
      r.onsuccess = () => {
        if ((r.result?.rev ?? 0) !== rev) { konflikt = true; tx.abort(); return; }
        store.put({ ...wert, rev: rev + 1 }, 'aktuell');
      };
      tx.oncomplete = () => { rev++; ok(); };
      tx.onabort = () => fail(konflikt ? new Error('KONFLIKT') : tx.error);
    });
  } finally { db.close(); }
}

let kette = Promise.resolve();
export function speichern(wert) {
  const p = kette.then(() => schreiben(wert));
  kette = p.catch(() => {});
  return p;
}
