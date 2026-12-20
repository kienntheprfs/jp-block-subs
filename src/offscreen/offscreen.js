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
let currentModelKey = "webgpu-kotoba-v2.2";

const TARGET_SAMPLE_RATE = 16000;
const CHUNK_SECONDS = 8;
const CHUNK_SAMPLES = TARGET_SAMPLE_RATE * CHUNK_SECONDS;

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
  if (pcmSampleCount === 0 || (!force && pcmSampleCount < TARGET_SAMPLE_RATE * 1.5)) return;
  const merged = new Float32Array(pcmSampleCount);
  let pos = 0;
  for (const part of pcmChunks) {
    merged.set(part, pos);
    pos += part.length;
  }
  pcmChunks = [];
  pcmSampleCount = 0;

  const w = ensureWorker(currentModelKey);
  w.postMessage(
    {
      type: "TRANSCRIBE_PCM",
      tabId: currentTabId,
      modelKey: currentModelKey,
      offsetSec: currentOffsetSec,
      streamStartOffsetSec: captureStartOffsetSec,
      audioBuffer: merged.buffer,
    },
    [merged.buffer]
  );
  currentOffsetSec += merged.length / TARGET_SAMPLE_RATE;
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
      const pct = Math.min(100, Math.round((pcmSampleCount / CHUNK_SAMPLES) * 100));
      sendStatus("listening", `Đang thu audio tab: ${bufferedSec}s / ${CHUNK_SECONDS}s...`, {
        progress: pct,
        indeterminate: false,
        isCapturing: true,
      });
    }

    if (pcmSampleCount >= CHUNK_SAMPLES) {
      flushPcmBuffer();
    }
  };
  source.connect(processor);
  processor.connect(audioCtx.destination);

  ensureWorker(currentModelKey).postMessage({ type: "LOAD_MODEL", modelKey: currentModelKey });
}

function stopCapture(emitIdle = true) {
  // Send the final short tail too; otherwise it leaks into the next capture.
  if (pcmSampleCount > 0) flushPcmBuffer(true);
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

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target !== "offscreen") return false;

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
