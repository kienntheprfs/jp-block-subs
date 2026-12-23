(function () {
  "use strict";

  if (window.__JP_BLOCK_SUBS_INTERCEPTOR__) return;
  window.__JP_BLOCK_SUBS_INTERCEPTOR__ = true;

  const SUB_URL_RE = /(\.vtt|\.srt|\.ass|\.ssa|\.dfxp|\.ttml|timedtext|subtitles?|captions?|transcript)/i;
  const MEDIA_URL_RE = /(\.m3u8|\.mpd|\.mp4|\.webm)(\?|$)/i;

  function isPlaylistType(value) {
    return /^(?:application\/(?:vnd\.apple\.mpegurl|x-mpegurl)|audio\/(?:mpegurl|x-mpegurl))(?:\s*;|\s*$)/i.test(value || "");
  }

  function emit(type, payload) {
    try {
      window.postMessage(
        {
          source: "JP_BLOCK_SUBS_INTERCEPTOR",
          type,
          payload,
        },
        "*"
      );
    } catch {
      // ignore postMessage errors
    }
  }

  function looksLikeSubtitleContent(text) {
    if (!text || text.length < 15) return false;
    const head = text.slice(0, 600);
    return (
      /^WEBVTT/i.test(head) ||
      /-->/.test(head) ||
      /"events"\s*:\s*\[/.test(head) ||
      /\[Script Info\]/i.test(head) ||
      /<(transcript|timedtext|tt)\b/i.test(head)
    );
  }

  // Hook window.fetch
  const origFetch = window.fetch;
  if (typeof origFetch === "function") {
    window.fetch = async function (...args) {
      const res = await origFetch.apply(this, args);
      try {
        const reqUrl = typeof args[0] === "string" ? args[0] : args[0] && args[0].url ? args[0].url : "";
        if (MEDIA_URL_RE.test(reqUrl) || (res.ok && isPlaylistType(res.headers.get("content-type")))) {
          emit("MEDIA_URL", { url: res.url || reqUrl });
        }
        if (SUB_URL_RE.test(reqUrl) && res.ok) {
          const clone = res.clone();
          clone
            .text()
            .then((text) => {
              if (looksLikeSubtitleContent(text)) {
                emit("SUBTITLE_PAYLOAD", { url: reqUrl, content: text });
              }
            })
            .catch(() => {});
        }
      } catch {
        // do not break host page fetch
      }
      return res;
    };
  }

  // Hook XMLHttpRequest
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__jpSubUrl = typeof url === "string" ? url : String(url || "");
    return origOpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.send = function (...args) {
    const url = this.__jpSubUrl || "";
    if (MEDIA_URL_RE.test(url)) {
      emit("MEDIA_URL", { url });
    }
    if (SUB_URL_RE.test(url) || !MEDIA_URL_RE.test(url)) {
      this.addEventListener("load", function () {
        try {
          if (this.status >= 200 && this.status < 300 && isPlaylistType(this.getResponseHeader("content-type"))) {
            emit("MEDIA_URL", { url: this.responseURL || url });
          }
        } catch { /* response headers unavailable */ }
        if (!SUB_URL_RE.test(url)) return;
        try {
          if (this.status >= 200 && this.status < 300) {
            const text = typeof this.responseText === "string" ? this.responseText : "";
            if (looksLikeSubtitleContent(text)) {
              emit("SUBTITLE_PAYLOAD", { url, content: text });
            }
          }
        } catch {
          // ignore cross-origin or binary responseType errors
        }
      });
    }
    return origSend.apply(this, args);
  };
})();
