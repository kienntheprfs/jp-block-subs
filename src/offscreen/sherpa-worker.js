// Web Worker chạy ReazonSpeech-k2-v2 + Silero VAD bằng sherpa-onnx WASM (client-side)
// Đặt các file runtime sherpa-onnx WASM vào vendor/sherpa/:
//   - sherpa-onnx-asr.js
//   - sherpa-onnx-vad.js
//   - sherpa-onnx-wasm-main-vad-asr.js
//   - sherpa-onnx-wasm-main-vad-asr.wasm

const SHERPA_BASE_URL = new URL("../../vendor/sherpa/", self.location.href).href;
const CACHE_NAME = "sherpa-reazonspeech-v1";
const VAD_WINDOW_SIZE = 512; // 32ms @ 16kHz (bắt buộc cho Silero VAD)

// URL model mặc định tải trực tiếp từ Hugging Face CDN về Cache API (sherpa-reazonspeech-v1).
// Có thể ghi đè qua message LOAD_MODEL / TRANSCRIBE_PCM (msg.modelFiles).
const HF_REAZON_BASE =
  "https://huggingface.co/csukuangfj/reazonspeech-k2-v2/resolve/main/";
const HF_SILERO_VAD_URL =
  "https://huggingface.co/csukuangfj/vad/resolve/main/silero_vad.onnx";

const DEFAULT_MODEL_FILES = {
  encoder: `${HF_REAZON_BASE}encoder-epoch-99-avg-1.int8.onnx`,
  decoder: `${HF_REAZON_BASE}decoder-epoch-99-avg-1.int8.onnx`,
  joiner: `${HF_REAZON_BASE}joiner-epoch-99-avg-1.int8.onnx`,
  tokens: `${HF_REAZON_BASE}tokens.txt`,
  vad: HF_SILERO_VAD_URL,
};

let wasmModule = null;
let recognizer = null;
let vad = null;
let pcmAccumulator = new Float32Array(0);
let isInitialized = false;
let modelInitPromise = null;
let runtimeScriptsLoaded = false;

function emitStatus(status, extra = {}) {
  self.postMessage({
    type: "ASR_STATUS",
    status,
    updatedAt: Date.now(),
    modelKey: "wasm-reazonspeech-k2-v2",
    ...extra,
  });
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

async function fetchWithCache(url, label, onProgress) {
  const cache = await caches.open(CACHE_NAME);
  let res = await cache.match(url);
  if (res) {
    const buf = await res.arrayBuffer();
    onProgress?.(label, buf.byteLength, buf.byteLength, 100);
    return new Uint8Array(buf);
  }

  res = await fetch(url);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} khi tải ${label} (${url})`);
  }

  const total = Number(res.headers.get("content-length")) || 0;
  if (!res.body) {
    const buf = await res.arrayBuffer();
    await cache.put(url, new Response(buf.slice(0), { headers: res.headers }));
    onProgress?.(label, buf.byteLength, total || buf.byteLength, 100);
    return new Uint8Array(buf);
  }

  const reader = res.body.getReader();
  const chunks = [];
  let loaded = 0;
  let lastEmitTs = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    const now = Date.now();
    if (now - lastEmitTs >= 150) {
      lastEmitTs = now;
      const pct = total > 0 ? Math.min(99, Math.round((loaded / total) * 100)) : 0;
      onProgress?.(label, loaded, total, pct);
    }
  }

  const merged = new Uint8Array(loaded);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }

  await cache.put(url, new Response(merged.slice(0), { headers: res.headers }));
  onProgress?.(label, loaded, total || loaded, 100);
  return merged;
}

function writeToWasmFS(Module, path, uint8Data) {
  const parts = path.split("/").filter(Boolean);
  const fileName = parts.pop();
  const dir = "/" + parts.join("/");

  if (Module.FS && typeof Module.FS.writeFile === "function") {
    let cur = "";
    for (const part of parts) {
      cur += "/" + part;
      try {
        Module.FS.mkdir(cur);
      } catch {
        // thư mục đã tồn tại
      }
    }
    Module.FS.writeFile(path, uint8Data);
    return;
  }

  if (typeof Module.FS_createPath === "function" && typeof Module.FS_createDataFile === "function") {
    if (dir !== "/") {
      Module.FS_createPath("/", parts.join("/"), true, true);
    }
    if (typeof Module.FS_unlink === "function") {
      try {
        Module.FS_unlink(path);
      } catch {
        // file chưa tồn tại
      }
    }
    Module.FS_createDataFile(dir, fileName, uint8Data, true, true, true);
    return;
  }

  throw new Error("WASM runtime không hỗ trợ ghi file vào Virtual FS (thiếu FS.writeFile / FS_createDataFile)");
}

async function checkSherpaRuntimeExists() {
  const required = [
    "sherpa-onnx-asr.js",
    "sherpa-onnx-vad.js",
    "sherpa-onnx-wasm-main-vad-asr.js",
    "sherpa-onnx-wasm-main-vad-asr.wasm",
  ];
  for (const f of required) {
    try {
      const r = await fetch(`${SHERPA_BASE_URL}${f}`, { method: "HEAD" });
      if (!r.ok) return f;
    } catch {
      return f;
    }
  }
  return null;
}

async function ensureSherpaModel(customFiles) {
  if (isInitialized && recognizer && vad) {
    return { modelId: "reazonspeech-k2-v2", device: "wasm" };
  }
  // Realtime chunks can arrive while model initialization is pending.
  // Share one promise so importScripts() is never re-entered in this worker.
  if (modelInitPromise) return modelInitPromise;
  modelInitPromise = initializeSherpaModel(customFiles).catch(error => {
    modelInitPromise = null;
    throw error;
  });
  return modelInitPromise;
}

async function initializeSherpaModel(customFiles) {
  if (isInitialized && recognizer && vad) {
    return { modelId: "reazonspeech-k2-v2", device: "wasm" };
  }

  const modelFiles = { ...DEFAULT_MODEL_FILES, ...(customFiles || {}) };

  emitStatus("initializing", {
    device: "wasm",
    progress: 0,
    indeterminate: true,
    message: "Đang kiểm tra runtime sherpa-onnx WASM (vendor/sherpa/)...",
  });

  const missingFile = await checkSherpaRuntimeExists();
  if (missingFile) {
    throw new Error(
      `Thiếu file runtime sherpa-onnx WASM: vendor/sherpa/${missingFile}. Hãy đặt bộ sherpa-onnx-wasm-main-vad-asr vào vendor/sherpa/ hoặc chuyển sang Kotoba-Whisper v2.2.`
    );
  }

  if (!wasmModule) {
    const moduleReady = new Promise((resolve, reject) => {
      const timeoutId = setTimeout(() => {
        reject(new Error("Quá thời gian khởi tạo runtime sherpa-onnx WASM (30s)"));
      }, 30000);

      self.Module = {
        locateFile: (file) => `${SHERPA_BASE_URL}${file}`,
        onRuntimeInitialized: () => {
          clearTimeout(timeoutId);
          resolve(self.Module);
        },
        onAbort: (reason) => {
          clearTimeout(timeoutId);
          reject(new Error(`sherpa-onnx WASM bị dừng: ${reason}`));
        },
      };
    });

    if (!runtimeScriptsLoaded && typeof self.importScripts === "function") {
      self.importScripts(
        `${SHERPA_BASE_URL}sherpa-onnx-asr.js`,
        `${SHERPA_BASE_URL}sherpa-onnx-vad.js`,
        `${SHERPA_BASE_URL}sherpa-onnx-wasm-main-vad-asr.js`
      );
      runtimeScriptsLoaded = true;
    }

    if (typeof self.createSherpaOnnxModule === "function") {
      wasmModule = await self.createSherpaOnnxModule({
        locateFile: (file) => `${SHERPA_BASE_URL}${file}`,
      });
    } else if (self.Module && self.Module.FS) {
      wasmModule = self.Module;
    } else {
      wasmModule = await moduleReady;
    }
  }

  const onProgress = (label, loaded, total, pct) => {
    const sizeInfo = total > 0 ? ` (${formatBytes(loaded)} / ${formatBytes(total)})` : "";
    emitStatus("loading", {
      device: "wasm",
      file: label,
      progress: pct,
      indeterminate: total === 0,
      message: `Đang tải ReazonSpeech-k2-v2 (${label}): ${pct}%${sizeInfo}`,
    });
  };

  const encoder = await fetchWithCache(modelFiles.encoder, "encoder.int8.onnx", onProgress);
  const decoder = await fetchWithCache(modelFiles.decoder, "decoder.int8.onnx", onProgress);
  const joiner = await fetchWithCache(modelFiles.joiner, "joiner.int8.onnx", onProgress);
  const tokens = await fetchWithCache(modelFiles.tokens, "tokens.txt", onProgress);
  const vadModel = await fetchWithCache(modelFiles.vad, "silero_vad.onnx", onProgress);

  emitStatus("compiling", {
    device: "wasm",
    progress: 100,
    indeterminate: true,
    message: "Đang nạp model vào bộ nhớ WASM FS và khởi tạo Silero VAD...",
  });

  writeToWasmFS(wasmModule, "/models/encoder.int8.onnx", encoder);
  writeToWasmFS(wasmModule, "/models/decoder.int8.onnx", decoder);
  writeToWasmFS(wasmModule, "/models/joiner.int8.onnx", joiner);
  writeToWasmFS(wasmModule, "/models/tokens.txt", tokens);
  writeToWasmFS(wasmModule, "/models/silero_vad.onnx", vadModel);

  const asrConfig = {
    featConfig: {
      sampleRate: 16000,
      featureDim: 80,
    },
    modelConfig: {
      transducer: {
        encoder: "/models/encoder.int8.onnx",
        decoder: "/models/decoder.int8.onnx",
        joiner: "/models/joiner.int8.onnx",
      },
      tokens: "/models/tokens.txt",
      numThreads: 1,
      provider: "cpu",
      debug: 0,
    },
    decodingMethod: "greedy_search",
  };

  const vadConfig = {
    sileroVad: {
      model: "/models/silero_vad.onnx",
      // Lower threshold/minimum duration to retain quiet Japanese mora and
      // short interjections; longer silence avoids splitting mid-sentence.
      threshold: 0.38,
      minSilenceDuration: 0.8,
      minSpeechDuration: 0.12,
      maxSpeechDuration: 24,
      windowSize: VAD_WINDOW_SIZE,
    },
    sampleRate: 16000,
    debug: 0,
    numThreads: 1,
  };

  recognizer = new self.OfflineRecognizer(asrConfig, wasmModule);
  vad =
    typeof self.createVad === "function"
      ? self.createVad(wasmModule, vadConfig)
      : new self.Vad(vadConfig, wasmModule);
  isInitialized = true;

  emitStatus("ready", {
    device: "wasm",
    progress: 100,
    indeterminate: false,
    message: "Sẵn sàng (WASM / sherpa-onnx + Silero VAD)",
  });

  return { modelId: "reazonspeech-k2-v2", device: "wasm" };
}

function processPcmWithVad(incomingPcm16k, streamOffsetSec, finalize = false) {
  const merged = new Float32Array(pcmAccumulator.length + incomingPcm16k.length);
  merged.set(pcmAccumulator, 0);
  merged.set(incomingPcm16k, pcmAccumulator.length);

  let sumSquares = 0;
  let peak = 0;
  for (let i = 0; i < incomingPcm16k.length; i++) {
    const sample = incomingPcm16k[i];
    sumSquares += sample * sample;
    peak = Math.max(peak, Math.abs(sample));
  }
  const rms = incomingPcm16k.length
    ? Math.sqrt(sumSquares / incomingPcm16k.length)
    : 0;

  const cues = [];
  let readPos = 0;
  let segmentCount = 0;

  const drainSegments = () => {
    while (!vad.isEmpty()) {
      const segment = vad.front();
      vad.pop();
      segmentCount += 1;

      const samples = segment.samples;
      if (!samples || samples.length === 0 || segment.start < 0) continue;

      // segment.start is absolute within the VAD stream. The stream is reset
      // after each finalized capture, so add only that capture's video offset
      // (never the current transport-chunk offset).
      const startSec = (Number(streamOffsetSec) || 0) + segment.start / 16000;
      const endSec = Math.max(startSec + 0.3, startSec + samples.length / 16000);

      const stream = recognizer.createStream();
      try {
        stream.acceptWaveform(16000, samples);
        recognizer.decode(stream);
        const result = recognizer.getResult(stream);
        const text = String(result?.text || "").trim();
        if (text.length > 0) {
          cues.push({ startTime: startSec, endTime: endSec, text });
        }
      } finally {
        stream.free();
      }
    }
  };

  while (readPos + VAD_WINDOW_SIZE <= merged.length) {
    const windowFrame = merged.subarray(readPos, readPos + VAD_WINDOW_SIZE);
    vad.acceptWaveform(windowFrame);
    readPos += VAD_WINDOW_SIZE;
    drainSegments();
  }

  // Keep VAD state continuous across normal transport chunks. Flushing every
  // 8 seconds forces a false endpoint and can cut words at the chunk boundary.
  // Pad only the final <32ms tail, then flush once when capture is stopped.
  if (finalize && readPos < merged.length) {
    const tail = new Float32Array(VAD_WINDOW_SIZE);
    tail.set(merged.subarray(readPos));
    vad.acceptWaveform(tail);
    readPos = merged.length;
  }
  pcmAccumulator = merged.slice(readPos);

  if (finalize && typeof vad.flush === "function") {
    vad.flush();
    drainSegments();
    // The legacy detector-wide API keeps its absolute sample timeline until
    // reset(). Reset only after draining so the next capture starts at sample 0.
    vad.reset();
  }
  return {
    cues,
    diagnostics: {
      inputSamples: incomingPcm16k.length,
      rms: Number(rms.toFixed(6)),
      peak: Number(peak.toFixed(6)),
      vadWindows: Math.floor(merged.length / VAD_WINDOW_SIZE),
      vadSegments: segmentCount,
      remainderSamples: pcmAccumulator.length,
      streamOffsetSec: Number(streamOffsetSec) || 0,
    },
  };
}

self.addEventListener("message", async (event) => {
  const msg = event.data;
  if (!msg || !msg.type) return;

  if (msg.type === "LOAD_MODEL") {
    try {
      await ensureSherpaModel(msg.modelFiles);
    } catch (err) {
      emitStatus("error", {
        device: "wasm",
        progress: 0,
        indeterminate: false,
        message: err?.message || "Không tải được ReazonSpeech-k2-v2 (sherpa-onnx WASM)",
      });
    }
    return;
  }

  if (msg.type === "CLEAR_MODEL_CACHE") {
    try {
      emitStatus("clearing_cache", {
        progress: 0,
        indeterminate: true,
        message: "Đang xóa cache ReazonSpeech-k2-v2...",
      });
      recognizer = null;
      vad = null;
      pcmAccumulator = new Float32Array(0);
      isInitialized = false;
      modelInitPromise = null;
      if (typeof caches !== "undefined") {
        await caches.delete(CACHE_NAME);
      }
      emitStatus("idle", {
        progress: 0,
        indeterminate: false,
        message: "Đã xóa cache ReazonSpeech-k2-v2",
      });
    } catch (err) {
      emitStatus("error", {
        progress: 0,
        indeterminate: false,
        message: err?.message || "Không xóa được cache ReazonSpeech-k2-v2",
      });
    }
    return;
  }

  if (msg.type === "TRANSCRIBE_PCM") {
    try {
      await ensureSherpaModel(msg.modelFiles);
      const pcm = new Float32Array(msg.audioBuffer);
      const baseOffsetSec = Number(msg.offsetSec) || 0;
      const startMs = Date.now();

      emitStatus("transcribing", {
        device: "wasm",
        progress: 0,
        indeterminate: true,
        message: `Đang lọc Silero VAD & giải mã ReazonSpeech-k2-v2 (@ ${baseOffsetSec.toFixed(1)}s)...`,
      });

      const streamStartOffsetSec = Number(msg.streamStartOffsetSec) || 0;
      const { cues, diagnostics } = processPcmWithVad(pcm, streamStartOffsetSec, Boolean(msg.finalize));
      const elapsedSec = ((Date.now() - startMs) / 1000).toFixed(1);

      if (cues.length > 0 || msg.requestId) {
        self.postMessage({
          type: msg.requestId ? "PREFETCH_RESULT" : "ASR_CUES",
          requestId: msg.requestId,
          tabId: msg.tabId,
          modelKey: msg.modelKey,
          cues,
        });
      }

      emitStatus("ready", {
        device: "wasm",
        progress: 100,
        indeterminate: false,
        message: `Đã xử lý VAD (${cues.length} câu, ${elapsedSec}s; RMS ${diagnostics.rms}, peak ${diagnostics.peak}, ${diagnostics.vadSegments} segments/${diagnostics.vadWindows} windows) — đang chờ đoạn tiếp theo...`,
        diagnostics,
      });
    } catch (err) {
      if (msg.requestId) self.postMessage({ type: "PREFETCH_RESULT", requestId: msg.requestId, error: err?.message || String(err) });
      emitStatus("error", {
        device: "wasm",
        progress: 0,
        indeterminate: false,
        message: err?.message || "Lỗi nhận dạng ReazonSpeech-k2-v2 (WASM)",
      });
    }
  }
});
