(function (ns) {
  "use strict";

  class PrefetchTranslator {
    constructor(translateBatchFn, onUpdateFn, onStatusFn) {
      this.translateBatch = translateBatchFn;
      this.onUpdate = onUpdateFn;
      this.onStatus = onStatusFn || (() => {});
      this.blocks = [];
      this.cache = new Map();
      this.inFlight = new Set();
      this.anchorIndex = 0;
      this.isRunning = false;
      this.generation = 0;
      this.batchSize = 8;
      this.prefetchAhead = 32;
      this.pausedOnError = false;
    }

    setBlocks(blocks, cachedMap) {
      this.generation += 1;
      this.blocks = blocks || [];
      this.cache = cachedMap instanceof Map ? new Map(cachedMap) : new Map();
      this.inFlight.clear();
      this.anchorIndex = 0;
      this.pausedOnError = false;
      this.pump();
    }

    updateAnchor(currentIndex) {
      if (currentIndex < 0) return;
      this.anchorIndex = currentIndex;
      if (!this.pausedOnError) {
        this.pump();
      }
    }

    retry() {
      this.pausedOnError = false;
      this.pump();
    }

    getBufferedAhead(currentIndex) {
      const start = Math.max(0, currentIndex);
      let count = 0;
      for (let i = start; i < this.blocks.length; i++) {
        if (this.cache.has(i)) count += 1;
        else break;
      }
      return count;
    }

    getTranslatedCount() {
      return this.cache.size;
    }

    getTranslation(blockId) {
      return this.cache.get(blockId);
    }

    pickNextBatch() {
      const end = Math.min(this.blocks.length, this.anchorIndex + this.prefetchAhead);
      const ids = [];

      for (let i = this.anchorIndex; i < end && ids.length < this.batchSize; i++) {
        if (!this.cache.has(i) && !this.inFlight.has(i)) ids.push(i);
      }
      if (ids.length === 0) {
        for (let i = 0; i < this.blocks.length && ids.length < this.batchSize; i++) {
          if (!this.cache.has(i) && !this.inFlight.has(i)) ids.push(i);
        }
      }
      return ids;
    }

    async pump() {
      if (this.isRunning || this.blocks.length === 0) return;
      this.isRunning = true;
      const myGen = this.generation;

      try {
        while (this.generation === myGen) {
          const ids = this.pickNextBatch();
          if (ids.length === 0) {
            this.onStatus({ state: "done", translated: this.cache.size, total: this.blocks.length });
            break;
          }

          ids.forEach((id) => this.inFlight.add(id));
          const firstId = ids[0];
          const contextLines = this.blocks
            .slice(Math.max(0, firstId - 2), firstId)
            .map((b) => b.jpText);
          const targetLines = ids.map((id) => this.blocks[id].jpText);

          this.onStatus({
            state: "translating",
            translated: this.cache.size,
            total: this.blocks.length,
          });

          try {
            const result = await this.translateBatch({ contextLines, targetLines });
            if (this.generation !== myGen) break;

            const translations = Array.isArray(result) ? result : result && result.translations;
            const mode = Array.isArray(result) ? "openai-compatible" : (result && result.mode) || "openai-compatible";
            const modelName = Array.isArray(result) ? "configured" : (result && result.modelName) || "configured";

            if (!Array.isArray(translations)) {
              throw new Error("Invalid translation response format");
            }

            ids.forEach((id, idx) => {
              const vi = typeof translations[idx] === "string" ? translations[idx].trim() : "";
              if (vi) {
                this.cache.set(id, vi);
                this.onUpdate(id, vi, { mode, modelName });
              }
            });
          } catch (err) {
            console.warn("[JP-Sub] Batch translate failed:", err);
            this.pausedOnError = true;
            this.onStatus({
              state: "error",
              message: err && err.message ? err.message : "Translation error",
              translated: this.cache.size,
              total: this.blocks.length,
            });
            break;
          } finally {
            ids.forEach((id) => this.inFlight.delete(id));
          }
        }
      } finally {
        this.isRunning = false;
      }
    }
  }

  ns.PrefetchTranslator = PrefetchTranslator;
})((window.JPBlockSubs = window.JPBlockSubs || {}));
