// Web Worker running Transformers.js (WebGPU with WASM fallback)
let transcriber = null;
let loadedModelId = null;
let loadedModelKey = null;
let activeDevice = "wasm";
let loadingPromise = null;
let loadingModelKey = null;
let activeOpToken = 0;

const MODEL_CONFIG = {
  "webgpu-kotoba-v2.2": {
    repo: "onnx-community/kotoba-whisper-v2.2-ONNX",
    dtypes: ["q8", "fp16", "fp32"],
    label: "Kotoba-Whisper v2.2",
  },
  "webgpu-whisper-large-v3-turbo": {
    repo: "onnx-community/whisper-large-v3-turbo",
    dtypes: ["q8", "q4", "fp16"],
    label: "Whisper Large v3 Turbo",
  },
  "webgpu-reazonspeech-k2-v2": {
    repo: "reazon-research/reazonspeech-k2-v2",
    dtypes: ["q8", "fp32"],
    isSherpaOrUnsupportedWeb: true,
    label: "ReazonSpeech K2 v2 (Cần sherpa-onnx WASM hoặc Companion Server)",
  },
  "wasm-reazonspeech-k2-v2": {
    repo: "reazon-research/reazonspeech-k2-v2",
    dtypes: ["q8", "fp32"],
    isSherpaOrUnsupportedWeb: true,
    label: "ReazonSpeech K2 v2 (sherpa-onnx WASM)",
  },
  "webgpu-whisper-small": {
    repo: "Xenova/whisper-small",
    dtypes: ["fp16", "q8", "fp32"],
    label: "Whisper Small",
  },
  "webgpu-whisper-base": {
    repo: "Xenova/whisper-base",
    dtypes: ["fp16", "q8", "fp32"],
    label: "Whisper Base",
  },
};

async function detectDevice() {
  try {
    if (typeof navigator !== "undefined" && navigator.gpu) {
      const adapter = await navigator.gpu.requestAdapter();
      if (adapter) return "webgpu";
    }
  } catch {
    // ignore WebGPU probe error
  }
  return "wasm";
}

function emitStatus(status, extra = {}) {
  self.postMessage({
    type: "ASR_STATUS",
    status,
    updatedAt: Date.now(),
    ...extra,
  });
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

async function ensureModel(modelKey) {
  const cfg = MODEL_CONFIG[modelKey];
  if (!cfg) {
    throw new Error(`Model không hợp lệ cho WebGPU worker: ${modelKey || "(trống)"}`);
  }
  if (cfg.isSherpaOrUnsupportedWeb) {
    throw new Error(
      `${cfg.label}: kiến trúc Zipformer/k2 hiện chưa chạy trực tiếp qua Transformers.js WebGPU. Hãy chọn Kotoba-Whisper v2.2 / Whisper Small hoặc chạy qua sherpa-onnx/Companion Server.`
    );
  }
  const hfModel = cfg.repo;
  if (transcriber && loadedModelId === hfModel && loadedModelKey === modelKey) {
    return { modelId: hfModel, device: activeDevice };
  }

  // Deduplicate concurrent loads for the same model to prevent "Session already started"
  if (loadingPromise && loadingModelKey === modelKey) {
    return loadingPromise;
  }

  // If another model load is currently in flight, wait for it to settle before starting a new one
  if (loadingPromise) {
    try {
      await loadingPromise;
    } catch {
      // ignore previous failure and proceed with the new model
    }
    if (transcriber && loadedModelId === hfModel && loadedModelKey === modelKey) {
      return { modelId: hfModel, device: activeDevice };
    }
  }

  const myToken = ++activeOpToken;
  loadingModelKey = modelKey;
  loadingPromise = (async () => {
    try {
      emitStatus("initializing", {
        modelKey,
        progress: 0,
        indeterminate: true,
        message: `Đang kiểm tra WebGPU/WASM cho ${cfg.label}...`,
      });

      activeDevice = await detectDevice();
      if (myToken !== activeOpToken) return { modelId: hfModel, device: activeDevice };

      emitStatus("initializing", {
        modelKey,
        device: activeDevice,
        progress: 5,
        indeterminate: true,
        message: `Đang nạp thư viện Transformers.js (${activeDevice.toUpperCase()})...`,
      });

      const { pipeline, env } = await import("../../vendor/transformers.min.js");
      if (myToken !== activeOpToken) return { modelId: hfModel, device: activeDevice };

      env.allowLocalModels = false;
      env.useBrowserCache = true;
      if (env.backends && env.backends.onnx && env.backends.onnx.wasm) {
        env.backends.onnx.wasm.wasmPaths = new URL("../../vendor/", import.meta.url).href;
        env.backends.onnx.wasm.numThreads = 1;
      }

      const fileProgress = new Map();
      let lastEmitTs = 0;

      const preferredDtypes =
        activeDevice === "webgpu"
          ? cfg.dtypes
          : ["q8", "fp32", ...cfg.dtypes.filter((d) => d !== "q8" && d !== "fp32")];

      let lastErr = null;
      let nextTranscriber = null;
      for (const dtype of preferredDtypes) {
        if (myToken !== activeOpToken) break;
        try {
          emitStatus("loading", {
            modelKey,
            device: activeDevice,
            progress: 0,
            indeterminate: false,
            message: `Đang kết nối tải ${cfg.label} (${activeDevice.toUpperCase()}, ${dtype})...`,
          });

          nextTranscriber = await pipeline("automatic-speech-recognition", hfModel, {
            device: activeDevice,
            dtype,
            progress_callback: (info) => {
              if (!info || myToken !== activeOpToken) return;
              const now = Date.now();
              const file = info.file || "";

              if (info.status === "initiate") {
                emitStatus("loading", {
                  modelKey,
                  device: activeDevice,
                  file,
                  progress: 0,
                  indeterminate: true,
                  message: `Đang chuẩn bị tải (${dtype}): ${file || cfg.label}`,
                });
                return;
              }

              if (info.status === "progress") {
                const pct = typeof info.progress === "number" ? Math.round(info.progress) : 0;
                if (file) {
                  fileProgress.set(file, {
                    loaded: Number(info.loaded) || 0,
                    total: Number(info.total) || 0,
                    progress: pct,
                  });
                }
                if (now - lastEmitTs < 150 && pct < 100) return;
                lastEmitTs = now;

                const sizeInfo =
                  info.loaded && info.total
                    ? ` (${formatBytes(info.loaded)} / ${formatBytes(info.total)})`
                    : "";
                emitStatus("loading", {
                  modelKey,
                  device: activeDevice,
                  file,
                  progress: pct,
                  indeterminate: false,
                  message: `Đang tải ${cfg.label} (${dtype}): ${file ? `${file} ` : ""}${pct}%${sizeInfo}`,
                });
                return;
              }

              if (info.status === "done") {
                emitStatus("compiling", {
                  modelKey,
                  device: activeDevice,
                  file,
                  progress: 100,
                  indeterminate: true,
                  message: `Đã tải xong ${file || "file model"} (${dtype}), đang khởi tạo pipeline...`,
                });
                return;
              }

              if (info.status === "ready") {
                emitStatus("ready", {
                  modelKey,
                  device: activeDevice,
                  progress: 100,
                  indeterminate: false,
                  message: `Sẵn sàng (${activeDevice.toUpperCase()}, ${dtype})`,
                });
              }
            },
          });
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
        }
      }

      if (myToken !== activeOpToken) return { modelId: hfModel, device: activeDevice };
      if (lastErr || !nextTranscriber) {
        throw lastErr || new Error(`Không tải được ${cfg.label}`);
      }

      transcriber = nextTranscriber;
      loadedModelId = hfModel;
      loadedModelKey = modelKey;
      emitStatus("ready", {
        modelKey,
        device: activeDevice,
        progress: 100,
        indeterminate: false,
        message: `Sẵn sàng (${activeDevice.toUpperCase()})`,
      });

      return { modelId: hfModel, device: activeDevice };
    } finally {
      if (loadingModelKey === modelKey) {
        loadingPromise = null;
        loadingModelKey = null;
      }
    }
  })();

  return loadingPromise;
}

self.addEventListener("message", async (event) => {
  const msg = event.data;
  if (!msg || !msg.type) return;

  if (msg.type === "LOAD_MODEL") {
    try {
      await ensureModel(msg.modelKey);
    } catch (err) {
      emitStatus("error", {
        modelKey: msg.modelKey,
        progress: 0,
        indeterminate: false,
        message: err?.message || "Không tải được model WebGPU/WASM",
      });
    }
    return;
  }

  if (msg.type === "CLEAR_MODEL_CACHE") {
    try {
      emitStatus("clearing_cache", {
        progress: 0,
        indeterminate: true,
        message: "Đang xóa cache model trong trình duyệt...",
      });
      activeOpToken += 1;
      transcriber = null;
      loadedModelId = null;
      loadedModelKey = null;
      if (typeof caches !== "undefined") {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      emitStatus("idle", {
        progress: 0,
        indeterminate: false,
        message: "Đã xóa cache model",
      });
    } catch (err) {
      emitStatus("error", {
        progress: 0,
        indeterminate: false,
        message: err?.message || "Không xóa được cache model",
      });
    }
    return;
  }

  if (msg.type === "TRANSCRIBE_PCM") {
    try {
      await ensureModel(msg.modelKey);
      const pcm = new Float32Array(msg.audioBuffer);
      const baseOffsetSec = Number(msg.offsetSec) || 0;
      const durationSec = (pcm.length / 16000).toFixed(1);
      const startMs = Date.now();

      emitStatus("transcribing", {
        modelKey: msg.modelKey,
        device: activeDevice,
        progress: 0,
        indeterminate: true,
        message: `Đang tạo transcription (${durationSec}s audio @ ${baseOffsetSec.toFixed(1)}s)...`,
      });

      const result = await transcriber(pcm, {
        language: "japanese",
        task: "transcribe",
        return_timestamps: true,
        chunk_length_s: 20,
        stride_length_s: 4,
      });

      const chunks = Array.isArray(result?.chunks)
        ? result.chunks
        : result?.text
        ? [{ timestamp: [0, pcm.length / 16000], text: result.text }]
        : [];

      const cues = chunks
        .map((c) => {
          const ts = Array.isArray(c.timestamp) ? c.timestamp : [0, 2];
          const start = baseOffsetSec + (Number(ts[0]) || 0);
          const end = baseOffsetSec + (Number(ts[1]) || (Number(ts[0]) || 0) + 2);
          return {
            startTime: start,
            endTime: Math.max(start + 0.3, end),
            text: String(c.text || "").trim(),
          };
        })
        .filter((c) => c.text.length > 0);

      const elapsedSec = ((Date.now() - startMs) / 1000).toFixed(1);

      self.postMessage({
        type: "ASR_CUES",
        tabId: msg.tabId,
        modelKey: msg.modelKey,
        cues,
      });

      emitStatus("ready", {
        modelKey: msg.modelKey,
        device: activeDevice,
        progress: 100,
        indeterminate: false,
        message: `Đã tạo ${cues.length} câu phụ đề (${elapsedSec}s) — đang chờ đoạn tiếp theo...`,
      });
    } catch (err) {
      emitStatus("error", {
        modelKey: msg.modelKey,
        progress: 0,
        indeterminate: false,
        message: err?.message || "Lỗi nhận dạng âm thanh WebGPU",
      });
    }
  }
});
