(function (ns) {
  "use strict";

  const JP_END_RE = /[。！？!?…』」]$/;
  const JP_CLAUSE_RE = /[、,]/;

  function cleanText(s) {
    return String(s || "")
      .replace(/\r?\n+/g, " ")
      .replace(/\s{2,}/g, " ")
      .trim();
  }

  // Khử phần chữ lặp đầu-cuối (đặc trưng của YouTube rolling caption)
  function appendWithoutOverlap(base, next) {
    if (!base) return next;
    if (next.startsWith(base)) return next;
    if (base.endsWith(next)) return base;

    const maxCheck = Math.min(base.length, next.length, 40);
    for (let len = maxCheck; len >= 2; len--) {
      if (base.endsWith(next.slice(0, len))) {
        return base + next.slice(len);
      }
    }
    return `${base}${next}`;
  }

  function mergeIntoSentenceBlocks(rawCues, userOptions) {
    const options = Object.assign(
      {
        minChars: 24,
        maxChars: 88,      // Vừa khung 2-3 dòng (khoảng 30-35 ký tự Nhật/dòng)
        softPauseSec: 0.45,
        hardPauseSec: 0.9,
        leadTimeSec: 0.35, // Hiện sớm trước khi người nói bắt đầu
        bridgeGapSec: 0.6, // Lấp khoảng nghỉ ngắn để tránh chớp màn hình
      },
      userOptions || {}
    );

    const cues = (rawCues || [])
      .map((c) => ({
        startTime: Number(c.startTime),
        endTime: Number(c.endTime),
        text: cleanText(c.text),
      }))
      .filter((c) => c.text.length > 0 && Number.isFinite(c.startTime) && Number.isFinite(c.endTime) && c.endTime > c.startTime)
      .sort((a, b) => a.startTime - b.startTime);

    const grouped = [];
    let buf = null;

    for (const cue of cues) {
      if (!buf) {
        buf = { startTime: cue.startTime, endTime: cue.endTime, jpText: cue.text };
        continue;
      }

      const gap = cue.startTime - buf.endTime;
      const mergedText = appendWithoutOverlap(buf.jpText, cue.text);
      const endsSentence = JP_END_RE.test(buf.jpText);
      const endsClause = JP_CLAUSE_RE.test(buf.jpText.slice(-1));

      const shouldSplit =
        gap >= options.hardPauseSec ||
        (endsSentence && (buf.jpText.length >= options.minChars || gap >= options.softPauseSec)) ||
        (mergedText.length > options.maxChars && (endsClause || gap >= 0.2 || buf.jpText.length >= 60)) ||
        mergedText.length > options.maxChars + 18;

      if (shouldSplit) {
        grouped.push(buf);
        buf = { startTime: cue.startTime, endTime: cue.endTime, jpText: cue.text };
      } else {
        buf.jpText = mergedText;
        buf.endTime = Math.max(buf.endTime, cue.endTime);
      }
    }
    if (buf) grouped.push(buf);

    // Chuẩn hóa displayStart / displayEnd đơn điệu tăng, không chồng lấn
    return grouped.map((b, i) => {
      const prev = grouped[i - 1];
      const next = grouped[i + 1];

      const earlyStart = Math.max(0, b.startTime - options.leadTimeSec);
      const displayStart = prev ? Math.max(prev.endTime, earlyStart) : earlyStart;

      let displayEnd = b.endTime;
      if (next) {
        const gapToNext = next.startTime - b.endTime;
        const nextDisplayStart = Math.max(b.endTime, next.startTime - options.leadTimeSec);
        if (gapToNext <= options.bridgeGapSec) {
          displayEnd = nextDisplayStart;
        } else {
          displayEnd = Math.min(nextDisplayStart, b.endTime + 0.5);
        }
      } else {
        displayEnd = b.endTime + 0.8;
      }

      return {
        id: i,
        startTime: b.startTime,
        endTime: b.endTime,
        displayStart,
        displayEnd: Math.max(displayStart + 0.1, displayEnd),
        jpText: b.jpText,
        viText: undefined,
      };
    });
  }

  ns.merger = {
    appendWithoutOverlap,
    mergeIntoSentenceBlocks,
  };
})((window.JPBlockSubs = window.JPBlockSubs || {}));
