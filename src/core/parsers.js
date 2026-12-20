(function (ns) {
  "use strict";

  function parseTimestamp(str) {
    if (!str) return 0;
    const clean = str.trim().replace(",", ".");
    const parts = clean.split(":");
    let hours = 0;
    let minutes = 0;
    let seconds = 0;

    if (parts.length === 3) {
      hours = parseFloat(parts[0]) || 0;
      minutes = parseFloat(parts[1]) || 0;
      seconds = parseFloat(parts[2]) || 0;
    } else if (parts.length === 2) {
      minutes = parseFloat(parts[0]) || 0;
      seconds = parseFloat(parts[1]) || 0;
    } else {
      seconds = parseFloat(parts[0]) || 0;
    }
    return hours * 3600 + minutes * 60 + seconds;
  }

  function stripTags(text) {
    return text
      .replace(/<[^>]+>/g, "")
      .replace(/\{[^}]+\}/g, "")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .trim();
  }

  function parseSRT(content) {
    const cues = [];
    const blocks = content.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim().split(/\n{2,}/);

    for (const block of blocks) {
      const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
      if (lines.length < 2) continue;

      let timeLineIdx = 0;
      if (!lines[0].includes("-->") && lines[1] && lines[1].includes("-->")) {
        timeLineIdx = 1;
      }
      const timeLine = lines[timeLineIdx];
      const match = timeLine.match(/(\d{1,2}:\d{2}:\d{2}[.,]\d{1,3}|\d{1,2}:\d{2}[.,]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}[.,]\d{1,3}|\d{1,2}:\d{2}[.,]\d{1,3})/);
      if (!match) continue;

      const startTime = parseTimestamp(match[1]);
      const endTime = parseTimestamp(match[2]);
      const text = stripTags(lines.slice(timeLineIdx + 1).join(" "));
      if (text && endTime > startTime) {
        cues.push({ startTime, endTime, text });
      }
    }
    return cues;
  }

  function parseVTT(content) {
    const cleaned = content.replace(/^\uFEFF/, "").replace(/^WEBVTT[^\n]*\n?/i, "");
    const withoutNotes = cleaned.replace(/NOTE[\s\S]*?(?=\n{2,}|$)/g, "");
    return parseSRT(withoutNotes);
  }

  function parseASS(content) {
    const cues = [];
    const lines = content.replace(/\r\n/g, "\n").split("\n");
    let format = [];

    for (const line of lines) {
      if (line.startsWith("Format:") && format.length === 0) {
        format = line
          .slice(7)
          .split(",")
          .map((s) => s.trim().toLowerCase());
      } else if (line.startsWith("Dialogue:")) {
        const raw = line.slice(9).trim();
        const count = format.length > 0 ? format.length : 10;
        const parts = [];
        let rest = raw;
        for (let i = 0; i < count - 1; i++) {
          const comma = rest.indexOf(",");
          if (comma === -1) break;
          parts.push(rest.slice(0, comma).trim());
          rest = rest.slice(comma + 1);
        }
        parts.push(rest);

        const startIdx = format.indexOf("start") !== -1 ? format.indexOf("start") : 1;
        const endIdx = format.indexOf("end") !== -1 ? format.indexOf("end") : 2;
        const textIdx = format.indexOf("text") !== -1 ? format.indexOf("text") : parts.length - 1;

        const startTime = parseTimestamp(parts[startIdx]);
        const endTime = parseTimestamp(parts[endIdx]);
        const text = stripTags((parts[textIdx] || "").replace(/\\N|\\n/g, " "));
        if (text && endTime > startTime) {
          cues.push({ startTime, endTime, text });
        }
      }
    }
    return cues;
  }

  function parseYouTubeJSON3(content) {
    const cues = [];
    let data;
    try {
      data = typeof content === "string" ? JSON.parse(content) : content;
    } catch {
      return cues;
    }
    if (!data || !Array.isArray(data.events)) return cues;

    for (const ev of data.events) {
      if (!ev.segs || !Array.isArray(ev.segs)) continue;
      const text = stripTags(ev.segs.map((s) => s.utf8 || "").join(""));
      if (!text) continue;
      const startTime = (ev.tStartMs || 0) / 1000;
      const duration = (ev.dDurationMs || 2000) / 1000;
      const endTime = startTime + duration;
      if (endTime > startTime) {
        cues.push({ startTime, endTime, text });
      }
    }
    return cues;
  }

  function parseTimedTextXML(content) {
    const cues = [];
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(content, "text/xml");
      const nodes = doc.querySelectorAll("text, p");
      nodes.forEach((node) => {
        const text = stripTags(node.textContent || "");
        if (!text) return;
        let startTime = 0;
        let endTime = 0;
        if (node.hasAttribute("start")) {
          startTime = parseFloat(node.getAttribute("start")) || 0;
          const dur = parseFloat(node.getAttribute("dur") || node.getAttribute("d")) || 2;
          endTime = startTime + dur;
        } else if (node.hasAttribute("t")) {
          startTime = (parseFloat(node.getAttribute("t")) || 0) / 1000;
          const dur = (parseFloat(node.getAttribute("d")) || 2000) / 1000;
          endTime = startTime + dur;
        } else if (node.hasAttribute("begin")) {
          startTime = parseTimestamp(node.getAttribute("begin"));
          endTime = parseTimestamp(node.getAttribute("end"));
        }
        if (endTime > startTime) {
          cues.push({ startTime, endTime, text });
        }
      });
    } catch {
      // ignore XML parse error
    }
    return cues;
  }

  function parseAuto(content, hintUrl = "") {
    if (!content) return [];
    const trimmed = typeof content === "string" ? content.trim() : "";
    const lowerUrl = (hintUrl || "").toLowerCase();

    if (lowerUrl.endsWith(".ass") || lowerUrl.endsWith(".ssa") || /\[Script Info\]/i.test(trimmed)) {
      return parseASS(trimmed);
    }
    if (lowerUrl.includes("fmt=json3") || trimmed.startsWith("{")) {
      const jsonCues = parseYouTubeJSON3(trimmed);
      if (jsonCues.length > 0) return jsonCues;
    }
    if (lowerUrl.endsWith(".vtt") || /^WEBVTT/i.test(trimmed)) {
      return parseVTT(trimmed);
    }
    if (trimmed.startsWith("<?xml") || trimmed.startsWith("<transcript") || trimmed.startsWith("<timedtext") || trimmed.startsWith("<tt")) {
      return parseTimedTextXML(trimmed);
    }
    if (trimmed.includes("-->")) {
      return parseSRT(trimmed);
    }
    return [];
  }

  ns.parsers = {
    parseTimestamp,
    parseSRT,
    parseVTT,
    parseASS,
    parseYouTubeJSON3,
    parseTimedTextXML,
    parseAuto,
  };
})((window.JPBlockSubs = window.JPBlockSubs || {}));
