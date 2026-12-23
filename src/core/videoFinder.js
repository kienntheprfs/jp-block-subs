(function (ns) {
  "use strict";

  function scoreVideo(video) {
    const rect = video.getBoundingClientRect();
    if (rect.width < 180 || rect.height < 100) return -1;
    let score = rect.width * rect.height;
    if (!video.paused && !video.ended) score *= 2.5;
    if (video.readyState >= 2) score *= 1.3;
    if (document.fullscreenElement && document.fullscreenElement.contains(video)) {
      score *= 5;
    }
    return score;
  }

  function findBestVideo() {
    const videos = Array.from(document.querySelectorAll("video"));
    let best = null;
    let bestScore = -1;
    for (const v of videos) {
      const s = scoreVideo(v);
      if (s > bestScore) {
        bestScore = s;
        best = v;
      }
    }
    return best;
  }

  function getMountTarget(video) {
    if (document.fullscreenElement) {
      return document.fullscreenElement;
    }
    if (video && video.parentElement) {
      const parent = video.parentElement;
      const computed = window.getComputedStyle(parent);
      if (computed.position === "static") {
        parent.style.position = "relative";
      }
      return parent;
    }
    return document.body;
  }

  function watchVideos(onVideoChange) {
    let current = findBestVideo();
    if (current) onVideoChange(current);

    let scheduled = false;
    const check = () => {
      observeVideoSizes();
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(() => {
        scheduled = false;
        const candidate = findBestVideo();
        if (candidate !== current) {
          current = candidate;
          onVideoChange(current);
        }
      });
    };

    const observer = new MutationObserver(check);
    observer.observe(document.documentElement || document.body, {
      childList: true,
      subtree: true,
    });

    // A player can exist before its CSS/layout has assigned its final size.
    // MutationObserver does not report geometry changes, so observe the video
    // and its immediate container and re-score when either is resized.
    const observedSizes = new WeakSet();
    const sizeObserver = typeof ResizeObserver === "function"
      ? new ResizeObserver(check)
      : null;
    const observeVideoSizes = () => {
      if (!sizeObserver) return;
      for (const video of document.querySelectorAll("video")) {
        if (!observedSizes.has(video)) {
          observedSizes.add(video);
          sizeObserver.observe(video);
        }
        const parent = video.parentElement;
        if (parent && !observedSizes.has(parent)) {
          observedSizes.add(parent);
          sizeObserver.observe(parent);
        }
      }
    };
    observeVideoSizes();

    // Some players change their visual box through CSS transforms or delayed
    // stylesheet application. Those changes are not guaranteed to produce a
    // ResizeObserver notification, so re-check a few times after injection.
    const layoutRetryTimers = [250, 750, 1500, 3000, 5000]
      .map(delay => setTimeout(check, delay));

    const onResize = () => check();
    window.addEventListener("resize", onResize, { passive: true });
    document.addEventListener("fullscreenchange", () => onVideoChange(current || findBestVideo(), true));

    return () => {
      observer.disconnect();
      sizeObserver?.disconnect();
      layoutRetryTimers.forEach(clearTimeout);
      window.removeEventListener("resize", onResize);
    };
  }

  ns.videoFinder = {
    findBestVideo,
    getMountTarget,
    watchVideos,
  };
})((window.JPBlockSubs = window.JPBlockSubs || {}));
