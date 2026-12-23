(function (ns) {
  "use strict";

  function resolveTranslationDisplay(translation, translatorStatus) {
    const text = typeof translation === "string" ? translation.trim() : "";
    if (text) return { state: "translated", text, title: "" };

    if (translatorStatus?.state === "error") {
      return {
        state: "error",
        text: "Chưa có bản dịch",
        title: translatorStatus.message || "Không có bộ dịch khả dụng"
      };
    }

    return {
      state: "pending",
      text: "Đang dịch trước...",
      title: "Bản dịch đang được xử lý"
    };
  }

  ns.translationDisplay = { resolve: resolveTranslationDisplay };
})(window.JPBlockSubs = window.JPBlockSubs || {});
