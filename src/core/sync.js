(function (ns) {
  "use strict";

  function findBlockIndex(blocks, t) {
    let lo = 0;
    let hi = blocks.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const b = blocks[mid];
      if (t < b.displayStart) {
        hi = mid - 1;
      } else if (t >= b.displayEnd) {
        lo = mid + 1;
      } else {
        return mid;
      }
    }
    return -1;
  }

  class VideoSyncController {
    constructor(onBlockChange) {
      this.onBlockChange = onBlockChange;
      this.video = null;
      this.blocks = [];
      this.offsetSec = 0;
      this.loopBlockId = null;
      this.activeIndex = -1;
      this.rafId = null;
      this.rvfcId = null;
      this.boundStartLoop = () => this.startLoop();
      this.boundEvents = ["play", "seeked", "pause", "ratechange"];
    }

    attach(video) {
      if (this.video === video) return;
      this.detach();
      this.video = video;
      if (!this.video) return;

      this.boundEvents.forEach((ev) => this.video.addEventListener(ev, this.boundStartLoop));
      this.evaluate();
      if (!this.video.paused) this.startLoop();
    }

    detach() {
      this.stopLoop();
      if (this.video) {
        this.boundEvents.forEach((ev) => this.video.removeEventListener(ev, this.boundStartLoop));
      }
      this.video = null;
      this.activeIndex = -1;
    }

    setBlocks(blocks) {
      this.blocks = blocks || [];
      this.activeIndex = -1;
      this.evaluate();
    }

    setOffset(offsetSec) {
      this.offsetSec = Number(offsetSec) || 0;
      this.evaluate();
    }

    setLoopBlockId(blockId) {
      this.loopBlockId = blockId === null || blockId === undefined ? null : blockId;
      this.evaluate();
    }

    hasRVFC() {
      return Boolean(this.video && typeof this.video.requestVideoFrameCallback === "function");
    }

    stopLoop() {
      if (this.hasRVFC() && this.rvfcId !== null) {
        try {
          this.video.cancelVideoFrameCallback(this.rvfcId);
        } catch {
          // ignore
        }
      }
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
      }
      this.rvfcId = null;
      this.rafId = null;
    }

    evaluate(frameTime = null) {
      if (!this.video || this.blocks.length === 0) {
        if (this.activeIndex !== -1) {
          this.activeIndex = -1;
          this.onBlockChange(-1);
        }
        return;
      }

      // RVFC mediaTime is on the video timeline, unlike the wall-clock callback timestamp.
      const mediaTime = Number.isFinite(frameTime) ? frameTime : this.video.currentTime;
      const adjustedTime = mediaTime - this.offsetSec;

      // Tự lặp lại block đang chọn để nghe shadowing
      if (this.loopBlockId !== null && this.blocks[this.loopBlockId]) {
        const target = this.blocks[this.loopBlockId];
        if (adjustedTime >= target.endTime + 0.15 || adjustedTime < target.startTime - 0.5) {
          this.video.currentTime = Math.max(0, target.startTime + this.offsetSec - 0.1);
          return;
        }
      }

      const idx = findBlockIndex(this.blocks, adjustedTime);
      if (idx !== this.activeIndex) {
        this.activeIndex = idx;
        this.onBlockChange(idx);
      }
    }

    startLoop() {
      this.stopLoop();
      this.evaluate();
      if (!this.video || this.video.paused || this.video.ended) return;

      const tick = (_now, metadata) => {
        this.evaluate(Number.isFinite(metadata?.mediaTime) ? metadata.mediaTime : null);
        if (!this.video || this.video.paused || this.video.ended) return;
        if (this.hasRVFC()) {
          this.rvfcId = this.video.requestVideoFrameCallback(tick);
        } else {
          this.rafId = requestAnimationFrame(tick);
        }
      };

      if (this.hasRVFC()) {
        this.rvfcId = this.video.requestVideoFrameCallback(tick);
      } else {
        this.rafId = requestAnimationFrame(tick);
      }
    }
  }

  ns.sync = {
    findBlockIndex,
    VideoSyncController,
  };
})((window.JPBlockSubs = window.JPBlockSubs || {}));
