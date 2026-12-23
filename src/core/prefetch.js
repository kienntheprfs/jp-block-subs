(function (ns) {
  "use strict";

  // Acknowledge streamed ASR as soon as cues are accepted into the page.
  // Translation is an independent queue and must never abort offline audio
  // extraction or trigger the realtime tabCapture fallback.
  async function appendAsrCues(cues, sourceLabel, appendCues) {
    if (!Array.isArray(cues) || cues.length === 0) {
      throw new Error("ASR không trả về cue hợp lệ");
    }
    if (typeof appendCues !== "function") {
      throw new Error("Thiếu bộ nhận cue ASR");
    }
    const accepted = await appendCues(cues, sourceLabel);
    if (!accepted) throw new Error("Không nạp được cue ASR");
    return { ok: true, count: cues.length };
  }

  ns.prefetch = { appendAsrCues };
})(window.JPBlockSubs = window.JPBlockSubs || {});
