(function (ns) {
  "use strict";

  const DB_NAME = "jp_block_subs_cache_v1";
  const STORE_NAME = "translations";
  let dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: "key" });
          store.createIndex("videoKey", "videoKey", { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  async function hashText(str) {
    try {
      const data = new TextEncoder().encode(str);
      const buf = await crypto.subtle.digest("SHA-256", data);
      return Array.from(new Uint8Array(buf))
        .slice(0, 8)
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    } catch {
      let h = 0;
      for (let i = 0; i < str.length; i++) {
        h = (Math.imul(31, h) + str.charCodeAt(i)) | 0;
      }
      return Math.abs(h).toString(16);
    }
  }

  async function loadVideoTranslations(videoKey) {
    const map = new Map();
    if (!videoKey) return map;
    try {
      const db = await openDB();
      return await new Promise((resolve) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const store = tx.objectStore(STORE_NAME);
        const index = store.index("videoKey");
        const req = index.getAll(videoKey);
        req.onsuccess = () => {
          const rows = req.result || [];
          for (const row of rows) {
            if (typeof row.blockId === "number" && row.viText) {
              map.set(row.blockId, row.viText);
            }
          }
          resolve(map);
        };
        req.onerror = () => resolve(map);
      });
    } catch {
      return map;
    }
  }

  async function saveTranslation(videoKey, blockId, viText, modelName) {
    if (!videoKey || !viText) return;
    try {
      const db = await openDB();
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put({
        key: `${videoKey}::${blockId}`,
        videoKey,
        blockId,
        viText,
        modelName: modelName || "default",
        updatedAt: Date.now(),
      });
    } catch {
      // ignore quota/private mode errors
    }
  }

  async function clearAllCache() {
    try {
      const db = await openDB();
      return await new Promise((resolve) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).clear();
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      });
    } catch {
      return false;
    }
  }

  ns.db = {
    hashText,
    loadVideoTranslations,
    saveTranslation,
    clearAllCache,
  };
})((window.JPBlockSubs = window.JPBlockSubs || {}));
