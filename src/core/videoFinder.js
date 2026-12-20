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

    const onResize = () => check();
    window.addEventListener("resize", onResize, { passive: true });
    document.addEventListener("fullscreenchange", () => onVideoChange(current || findBestVideo(), true));

    return () => {
      observer.disconnect();
      window.removeEventListener("resize", onResize);
    };
  }

  ns.videoFinder = {
    findBestVideo,
    getMountTarget,
    watchVideos,
  };
})((window.JPBlockSubs = window.JPBlockSubs || {}));
