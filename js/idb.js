const STORES = ['data', 'audio'];

let opening;
function open() {
  return opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('shotef', 1);
    req.onupgradeneeded = () => STORES.forEach(name => req.result.createObjectStore(name));
    req.onsuccess = () => {
      // Let go when another tab deletes or upgrades the database, or that tab would wait forever.
      req.result.onversionchange = () => {
        req.result.close();
        opening = null;
      };
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  });
}

async function run(store, mode, action) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = action(tx.objectStore(store));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

export const get = (store, key) => run(store, 'readonly', s => s.get(key));
export const put = (store, key, value) => run(store, 'readwrite', s => s.put(value, key));
export const keys = store => run(store, 'readonly', s => s.getAllKeys());
export const remove = (store, ids) => run(store, 'readwrite', s => { ids.forEach(id => s.delete(id)); });
export const clear = store => run(store, 'readwrite', s => s.clear());
