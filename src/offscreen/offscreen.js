import { hlsPcm } from './hls.js';
import { pcmChunks as streamPcmChunks, slicePcmFromOffset, readResponseLimited } from './chunks.js';
// Offscreen document: manages tabCapture AudioContext -> 16kHz Float32 chunks -> ASR Worker
let worker = null;
let workerType = null; // "transformers" | "sherpa"
let workerGen = 0;
let captureStream = null;
let audioCtx = null;
let processor = null;
let pcmChunks = [];
let pcmSampleCount = 0;
let currentOffsetSec = 0;
let captureStartOffsetSec = 0;
let currentTabId = null;
let currentModelKey = "wasm-reazonspeech-k2-v2";

const TARGET_SAMPLE_RATE = 16000;
const MAX_BUFFERED_MEDIA_BYTES = 128 * 1024 * 1024;
const MAX_CONCURRENT_OFFLINE_JOBS = 2;
const CHUNK_SECONDS = 8;
// Groq bills a minimum of 10 seconds per transcription request; use 10s
// chunks for that route while keeping lower-latency 8s chunks for local ASR.
function getChunkSeconds() {
  return currentModelKey === "groq-whisper-turbo" ? 10 : CHUNK_SECONDS;
}

let lastListenEmitTs = 0;
let lastModelState = {
  modelStatus: "idle", // idle | initializing | loading | compiling | ready | error
  modelProgress: 0,
  modelDevice: "",
  modelFile: "",
  modelMessage: "Chưa tải model",
  modelError: "",
};

function isSherpaModel(modelKey) {
  return modelKey === "wasm-reazonspeech-k2-v2";
}

function resetModelState(message = "Chưa tải model") {
  lastModelState = {
    modelStatus: "idle",
    modelProgress: 0,
    modelDevice: "",
    modelFile: "",
    modelMessage: message,
    modelError: "",
  };
}

function sendStatus(status, message, extra = {}) {
  chrome.runtime
    .sendMessage({
      type: "OFFSCREEN_ASR_STATUS",
      status,
      modelKey: currentModelKey,
      message,
      updatedAt: Date.now(),
      ...lastModelState,
      ...extra,
    })
    .catch(() => {});
}

function terminateWorker() {
  if (worker) {
    try {
      worker.terminate();
    } catch {
      // ignore
    }
    worker = null;
    workerType = null;
  }
  workerGen += 1;
}

function ensureWorker(modelKey = currentModelKey) {
  const desiredType = isSherpaModel(modelKey) ? "sherpa" : "transformers";
  if (worker && workerType === desiredType) return worker;

  terminateWorker();
  workerType = desiredType;
  const myGen = workerGen;

  if (desiredType === "sherpa") {
    worker = new Worker(chrome.runtime.getURL("src/offscreen/sherpa-worker.js"));
  } else {
    worker = new Worker(chrome.runtime.getURL("src/offscreen/asr-worker.js"), {
      type: "module",
    });
  }

  worker.addEventListener("message", (event) => {
    if (myGen !== workerGen) return; // ignore stale worker messages
    const data = event.data;
    if (!data) return;
    if (data.type === "ASR_STATUS") {
      // Ignore stale status messages from a different model
      if (data.modelKey && currentModelKey && data.modelKey !== currentModelKey) {
        return;
      }
      if (["initializing", "loading", "compiling", "ready", "error", "idle"].includes(data.status)) {
        lastModelState = {
          modelStatus: data.status,
          modelProgress: Number(data.progress) || 0,
          modelDevice: data.device || lastModelState.modelDevice,
          modelFile: data.file || "",
          modelMessage: data.message || lastModelState.modelMessage,
          modelError: data.status === "error" ? data.message || "Lỗi tải model" : "",
        };
      }
      chrome.runtime
        .sendMessage({
          type: "OFFSCREEN_ASR_STATUS",
          modelKey: currentModelKey,
          ...lastModelState,
          ...data,
        })
        .catch(() => {});
    } else if (data.type === "ASR_CUES") {
      // Keep the bridge message type authoritative; spreading data after it
      // would overwrite OFFSCREEN_ASR_CUES with the worker's ASR_CUES type.
      chrome.runtime.sendMessage({ ...data, type: "OFFSCREEN_ASR_CUES" }).catch(() => {});
    }
  });
  worker.addEventListener("error", (err) => {
    if (myGen !== workerGen) return;
    const errMsg = err?.message || "Worker ASR bị lỗi bất ngờ";
    lastModelState = {
      ...lastModelState,
      modelStatus: "error",
      modelMessage: errMsg,
      modelError: errMsg,
    };
    sendStatus("error", errMsg, {
      progress: 0,
      indeterminate: false,
    });
  });
  return worker;
}

function downsampleBuffer(buffer, inputRate, outputRate) {
  if (outputRate === inputRate) return buffer;
  const ratio = inputRate / outputRate;
  const newLength = Math.round(buffer.length / ratio);
  const result = new Float32Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio);
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer && i < buffer.length; i++) {
      accum += buffer[i];
      count += 1;
    }
    result[offsetResult] = count > 0 ? accum / count : 0;
    offsetResult += 1;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

function flushPcmBuffer(force = false) {
  if (pcmSampleCount === 0) {
    // A full 8-second chunk may have emptied the transport buffer while VAD
    // still holds an unfinished phrase. Send an empty final marker on stop.
    if (force && isSherpaModel(currentModelKey)) {
      const empty = new Float32Array(0);
      ensureWorker(currentModelKey).postMessage({
        type: "TRANSCRIBE_PCM",
        tabId: currentTabId,
        modelKey: currentModelKey,
        offsetSec: currentOffsetSec,
        streamStartOffsetSec: captureStartOffsetSec,
        finalize: true,
        audioBuffer: empty.buffer,
      }, [empty.buffer]);
    }
    return;
  }
  if (!force && pcmSampleCount < TARGET_SAMPLE_RATE * 1.5) return;
  const merged = new Float32Array(pcmSampleCount);
  let pos = 0;
  for (const part of pcmChunks) {
    merged.set(part, pos);
    pos += part.length;
  }
  pcmChunks = [];
  pcmSampleCount = 0;

  const chunkDurationSec = merged.length / TARGET_SAMPLE_RATE;
  if (currentModelKey === "groq-whisper-turbo") {
    chrome.runtime.sendMessage({
      type: "OFFSCREEN_GROQ_AUDIO",
      tabId: currentTabId,
      modelKey: currentModelKey,
      offsetSec: currentOffsetSec,
      // Chrome runtime messaging uses JSON serialization, not structured clone.
      audioSamples: Array.from(merged),
    }).catch(() => {});
  } else {
    const w = ensureWorker(currentModelKey);
    w.postMessage(
      {
        type: "TRANSCRIBE_PCM",
        tabId: currentTabId,
        modelKey: currentModelKey,
        offsetSec: currentOffsetSec,
        streamStartOffsetSec: captureStartOffsetSec,
        finalize: force,
        audioBuffer: merged.buffer,
      },
      [merged.buffer]
    );
  }
  currentOffsetSec += chunkDurationSec;
}

async function startCapture(streamId, tabId, modelKey, offsetSec = 0) {
  stopCapture(false);
  currentTabId = tabId;
  currentModelKey = modelKey || currentModelKey;
  currentOffsetSec = Math.max(0, Number(offsetSec) || 0);
  captureStartOffsetSec = currentOffsetSec;

  sendStatus("capturing", "Đang kết nối luồng audio tab...", {
    progress: 0,
    indeterminate: true,
    isCapturing: true,
  });

  captureStream = await navigator.mediaDevices.getUserMedia({
    audio: {
      mandatory: {
        chromeMediaSource: "tab",
        chromeMediaSourceId: streamId,
      },
    },
    video: false,
  });

  audioCtx = new AudioContext();
  const source = audioCtx.createMediaStreamSource(captureStream);
  // Keep tab audio audible to the user
  source.connect(audioCtx.destination);

  processor = audioCtx.createScriptProcessor(4096, 1, 1);
  processor.onaudioprocess = (e) => {
    const input = e.inputBuffer.getChannelData(0);
    const downsampled = downsampleBuffer(input, audioCtx.sampleRate, TARGET_SAMPLE_RATE);
    pcmChunks.push(downsampled);
    pcmSampleCount += downsampled.length;

    const now = Date.now();
    if (now - lastListenEmitTs > 1200) {
      lastListenEmitTs = now;
      const bufferedSec = (pcmSampleCount / TARGET_SAMPLE_RATE).toFixed(1);
      const chunkSeconds = getChunkSeconds();
      const pct = Math.min(100, Math.round((pcmSampleCount / (TARGET_SAMPLE_RATE * chunkSeconds)) * 100));
      sendStatus("listening", `Đang thu audio tab: ${bufferedSec}s / ${chunkSeconds}s...`, {
        progress: pct,
        indeterminate: false,
        isCapturing: true,
      });
    }

    if (pcmSampleCount >= TARGET_SAMPLE_RATE * getChunkSeconds()) {
      flushPcmBuffer();
    }
  };
  source.connect(processor);
  processor.connect(audioCtx.destination);

  if (currentModelKey !== "groq-whisper-turbo") {
    ensureWorker(currentModelKey).postMessage({ type: "LOAD_MODEL", modelKey: currentModelKey });
  }
}

function stopCapture(emitIdle = true) {
  // Flush the final short tail and, for Sherpa, always send a finalize marker.
  // The PCM buffer may already be empty after an exact full transport chunk,
  // while Silero VAD still holds an unfinished speech segment internally.
  if (pcmSampleCount > 0 || isSherpaModel(currentModelKey)) {
    flushPcmBuffer(true);
  }
  pcmChunks = [];
  pcmSampleCount = 0;
  if (processor) {
    processor.disconnect();
    processor = null;
  }
  if (audioCtx) {
    audioCtx.close().catch(() => {});
    audioCtx = null;
  }
  if (captureStream) {
    captureStream.getTracks().forEach((t) => t.stop());
    captureStream = null;
  }
  if (emitIdle) {
    sendStatus("idle", "Đã dừng nghe audio tab", {
      progress: 0,
      indeterminate: false,
      isCapturing: false,
    });
  }
}

// Offline prefetch uses decoded media time, never the wall clock or tabCapture.
const offlineJobs = new Map();
function reportPrefetch(tabId, jobId, message, readyUntilSec) {
  chrome.runtime.sendMessage({ type: "PREFETCH_PROGRESS", tabId, jobId, message, readyUntilSec }).catch(() => {});
}
async function prefetchAudio(msg) {
  if (offlineJobs.has(msg.tabId)) throw new Error("Đang xử lý audio cho tab này");
  if (offlineJobs.size >= MAX_CONCURRENT_OFFLINE_JOBS) {
    throw new Error(`Đã đạt giới hạn ${MAX_CONCURRENT_OFFLINE_JOBS} prefetch đồng thời; hãy đợi một tab hoàn tất.`);
  }
  const controller = new AbortController();
  const job = { controller, worker: null, ownsWorker: false, reject: null };
  offlineJobs.set(msg.tabId, job);
  let context;
  try {
    const url = new URL(msg.mediaUrl);
    const baseOffsetSec = Math.max(0, Number(msg.startAtSec) || 0);
    if (!["http:", "https:"].includes(url.protocol)) throw new Error("URL media không hỗ trợ");
    if (/\.mpd(?:$|\?)/i.test(url.href)) throw new Error("DASH chưa hỗ trợ");
    reportPrefetch(msg.tabId, msg.jobId, "Đang tải media...");
    context = new AudioContext({ sampleRate: TARGET_SAMPLE_RATE });
    let pcm;
    let parts;
    let moreAvailable = false;
    // Some CDNs serve playlists from extensionless signed URLs. Inspect the
    // response MIME type before choosing the playlist or single-file path.
    const isPlaylistUrl = /\.m3u8(?:$|\?)/i.test(url.href);
    const initialResponse = isPlaylistUrl ? null : await fetch(url.href, { signal: controller.signal, credentials: "include" });
    if (initialResponse && !initialResponse.ok) throw new Error("Tải media thất bại: HTTP " + initialResponse.status);
    const isPlaylist = isPlaylistUrl || /(?:application\/(?:vnd\.apple\.mpegurl|x-mpegurl)|audio\/(?:mpegurl|x-mpegurl))/i.test(initialResponse?.headers.get("content-type") || "");
    if (isPlaylist) {
      const windowSec = Math.min(120, Math.max(10, Number(msg.windowSec) || 120));
      parts = (async function* () {
        for await (const item of hlsPcm(url.href, context, controller.signal, baseOffsetSec, windowSec, initialResponse)) {
          if (item.moreAvailable) { moreAvailable = true; break; }
          yield downsampleBuffer(item.mono, item.rate, TARGET_SAMPLE_RATE);
        }
      })();
    } else {
      const response = initialResponse;
      if (!response.ok) throw new Error("Tải media thất bại: HTTP " + response.status);
      const mediaBuffer = await readResponseLimited(response, MAX_BUFFERED_MEDIA_BYTES);
      const decoded = await context.decodeAudioData(mediaBuffer);
      if (controller.signal.aborted) throw new Error("Đã hủy");
      const mono = new Float32Array(decoded.length);
      for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
        const channel = decoded.getChannelData(ch);
        for (let i = 0; i < mono.length; i++) mono[i] += channel[i] / decoded.numberOfChannels;
      }
      pcm = downsampleBuffer(mono, decoded.sampleRate, TARGET_SAMPLE_RATE);
      const slicedPcm = slicePcmFromOffset(pcm, baseOffsetSec, TARGET_SAMPLE_RATE);
      if (slicedPcm.length === 0) throw new Error("Vị trí tua nằm ngoài thời lượng media đã tải");
      parts = [slicedPcm];
    }
    const cues = [];
    let streamedCount = 0;
    let processedChunks = 0;
    const publishCues = async batch => {
      if (!batch.length) return;
      const response = await chrome.runtime.sendMessage({
        type: "PREFETCH_CUES", tabId: msg.tabId, jobId: msg.jobId, cues: batch,
      });
      if (!response?.ok) throw new Error(response?.stale ? "Prefetch session đã hết hiệu lực" : response?.error || "Không chuyển được phụ đề tăng dần");
      streamedCount += batch.length;
    };
    const key = msg.modelKey;
    if (key === "groq-whisper-turbo") {
      if (!msg.groqApiKey) throw new Error("Chưa cấu hình Groq API key");
    } else if (!captureStream && offlineJobs.size === 1) {
      // Reuse the worker initialized by ASR_PRELOAD_MODEL so model loading is
      // not repeated when the user starts the common single-tab prefetch path.
      currentModelKey = key;
      job.worker = ensureWorker(key);
    } else {
      // A live tab capture or another simultaneous offline job owns its own
      // stateful VAD/recognizer worker; never share that stream's timeline.
      job.worker = new Worker(chrome.runtime.getURL(isSherpaModel(key)
        ? "src/offscreen/sherpa-worker.js" : "src/offscreen/asr-worker.js"),
        isSherpaModel(key) ? undefined : { type: "module" });
      job.ownsWorker = true;
    }
    const size = TARGET_SAMPLE_RATE * 30;
    let audioReadyUntilSec = baseOffsetSec;
    for await (const chunk of streamPcmChunks(parts, size)) {
      if (controller.signal.aborted) throw new Error("Đã hủy");
      const {pcm:part, offset:start, finalize} = chunk;
      processedChunks += 1;
      audioReadyUntilSec = baseOffsetSec + (start + part.length) / TARGET_SAMPLE_RATE;
      reportPrefetch(msg.tabId, msg.jobId, "ASR đến " + Math.round(audioReadyUntilSec) + "s", audioReadyUntilSec);
      if (key === "groq-whisper-turbo") {
        const wav = new ArrayBuffer(44 + part.length * 2);
        const v = new DataView(wav);
        const ascii = (off, str) => { for (let i = 0; i < str.length; i++) v.setUint8(off+i,str.charCodeAt(i)); };
        ascii(0,"RIFF"); v.setUint32(4,36+part.length*2,true); ascii(8,"WAVEfmt ");
        v.setUint32(16,16,true); v.setUint16(20,1,true); v.setUint16(22,1,true);
        v.setUint32(24,16000,true); v.setUint32(28,32000,true); v.setUint16(32,2,true);
        v.setUint16(34,16,true); ascii(36,"data"); v.setUint32(40,part.length*2,true);
        for (let i=0;i<part.length;i++) v.setInt16(44+i*2,Math.max(-1,Math.min(1,part[i]))*32767,true);
        const form = new FormData();
        form.append("file",new Blob([wav],{type:"audio/wav"}),"audio.wav");
        form.append("model","whisper-large-v3-turbo"); form.append("language","ja");
        form.append("response_format","verbose_json"); form.append("timestamp_granularities[]","segment");
        const groqBaseUrl = String(msg.groqBaseUrl || "https://api.groq.com/openai/v1").replace(/\/+$/, "");
        const res = await fetch(`${groqBaseUrl}/audio/transcriptions`, {
          method:"POST", headers:{Authorization:"Bearer "+msg.groqApiKey}, body:form, signal:controller.signal
        });
        if (!res.ok) throw new Error("Groq HTTP " + res.status);
        const data = await res.json();
        const batch = (data.segments || []).filter(seg => seg.text?.trim()).map(seg => ({
          startTime:baseOffsetSec+start/16000+Number(seg.start), endTime:baseOffsetSec+start/16000+Number(seg.end), text:seg.text.trim()
        }));
        await publishCues(batch);
      } else {
        const requestId = String(start);
        const result = await new Promise((resolve, reject) => {
          job.reject = reject;
          const onMessage = e => {
            if (e.data?.type !== "PREFETCH_RESULT" || e.data.requestId !== requestId) return;
            job.worker.removeEventListener("message", onMessage);
            job.worker.removeEventListener("error", onError);
            job.reject = null;
            e.data.error ? reject(new Error(e.data.error)) : resolve(e.data.cues || []);
          };
          const onError = e => reject(new Error(e.message || "Worker ASR lỗi"));
          job.worker.addEventListener("message", onMessage);
          job.worker.addEventListener("error", onError, { once: true });
          job.worker.postMessage({ type:"TRANSCRIBE_PCM", requestId, modelKey:key,
            offsetSec:baseOffsetSec+start/16000, streamStartOffsetSec:baseOffsetSec, finalize,
            audioBuffer:part.buffer }, [part.buffer]);
        });
        await publishCues(result);
      }
    }
    return { ok:true, cues, streamed: processedChunks > 0, count: streamedCount, processedChunks, moreAvailable, audioReadyUntilSec };
  } finally {
    if (job.ownsWorker) job.worker?.terminate();
    if (context) await context.close().catch(() => {});
    offlineJobs.delete(msg.tabId);
  }
}

// Browser-native Translator API is optional and may require a language pack
// or user activation. Never assume Chrome and Edge expose the same API.
let browserTranslatorPromise = null;
// Browser APIs can remain pending on unsupported builds; do not stall the
// entire prefetch queue or prevent configured fallback providers from running.
function browserDeadline(promise, ms) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("Translator API quá thời gian chờ")), ms);
  })]).finally(() => clearTimeout(timer));
}
async function browserTranslateBatch(lines) {
  const api = globalThis.Translator;
  if (!api || typeof api.availability !== "function" || typeof api.create !== "function") {
    throw new Error("Trình duyệt không hỗ trợ Translator API trong offscreen document");
  }
  const options = { sourceLanguage: "ja", targetLanguage: "vi" };
  if (!browserTranslatorPromise) {
    browserTranslatorPromise = (async () => {
      const availability = await browserDeadline(api.availability(options), 5000);
      if (availability === "unavailable") throw new Error("Không hỗ trợ cặp ja → vi");
      if (availability !== "available") {
        throw new Error("Gói dịch ja → vi chưa được tải. Mở popup và bấm ‘Tải gói dịch offline Nhật → Việt’ (cần thao tác người dùng), sau đó thử lại.");
      }
      // Cancel a timed-out create rather than leaving pending browser sessions
      // behind on every prefetch retry.
      const controller = new AbortController();
      try {
        return await browserDeadline(api.create({ ...options, signal: controller.signal }), 15000);
      } catch (err) {
        controller.abort();
        throw err;
      }
    })().catch(err => { browserTranslatorPromise = null; throw err; });
  }
  const translator = await browserTranslatorPromise;
  const result = [];
  for (const line of lines) result.push(await browserDeadline(translator.translate(String(line)), 15000));
  return result;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target !== "offscreen") return false;
  if (msg.type === "BROWSER_TRANSLATE_BATCH") {
    browserTranslateBatch(msg.targetLines || []).then(
      translations => sendResponse({ ok: true, translations }),
      err => sendResponse({ ok: false, error: err?.message || String(err) })
    );
    return true;
  }


  if (msg.type === "PREFETCH_AUDIO") {
    prefetchAudio(msg).then(sendResponse).catch(err => sendResponse({ ok:false, error:err.message }));
    return true;
  }
  if (msg.type === "CANCEL_PREFETCH") {
    const job = offlineJobs.get(msg.tabId);
    if (job) {
      job.controller.abort();
      job.reject?.(new Error("Đã hủy"));
      if (job.ownsWorker) job.worker?.terminate();
      else if (job.worker && job.worker === worker) terminateWorker();
    }
    (async () => {
      const deadline = Date.now() + 3000;
      while (offlineJobs.has(msg.tabId) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 25));
      sendResponse({ ok: !offlineJobs.has(msg.tabId) });
    })();
    return true;
  }

  if (msg.type === "LOAD_MODEL") {
    const nextKey = msg.modelKey || currentModelKey;
    if (nextKey !== currentModelKey) {
      currentModelKey = nextKey;
      resetModelState(`Đang chuẩn bị model ${nextKey}...`);
    }
    ensureWorker(nextKey).postMessage({ type: "LOAD_MODEL", modelKey: nextKey });
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === "RESET_MODEL_STATUS") {
    const nextKey = msg.modelKey || currentModelKey;
    if (nextKey !== currentModelKey) {
      terminateWorker();
      currentModelKey = nextKey;
      resetModelState("Chưa tải model");
      sendStatus("idle", "Chưa tải model", {
        progress: 0,
        indeterminate: false,
        isCapturing: Boolean(captureStream),
      });
    }
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === "CLEAR_MODEL_CACHE") {
    ensureWorker(currentModelKey).postMessage({ type: "CLEAR_MODEL_CACHE" });
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === "START_TAB_CAPTURE") {
    startCapture(msg.streamId, msg.tabId, msg.modelKey, msg.offsetSec)
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || "Không thu được audio tab" }));
    return true;
  }

  if (msg.type === "STOP_TAB_CAPTURE") {
    stopCapture();
    sendResponse({ ok: true });
    return false;
  }

  return false;
});
