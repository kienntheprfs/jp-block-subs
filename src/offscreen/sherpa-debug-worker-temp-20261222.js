// Temporary diagnostic worker; remove after runtime investigation.
const BASE = new URL("../../vendor/sherpa/", self.location.href).href;
const REQUIRED = [
  "sherpa-onnx-asr.js",
  "sherpa-onnx-vad.js",
  "sherpa-onnx-wasm-main-vad-asr.js",
  "sherpa-onnx-wasm-main-vad-asr.wasm",
];
const emit = (stage, extra = {}) => self.postMessage({ stage, at: Date.now(), ...extra });
(async () => {
  emit("start", { location: self.location.href, base: BASE });
  for (const file of REQUIRED) {
    const started = performance.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(BASE + file, { method: "HEAD", signal: controller.signal });
      emit("head", { file, status: response.status, ok: response.ok, ms: Math.round(performance.now() - started) });
      if (!response.ok) return;
    } catch (error) {
      emit("head-error", { file, error: error?.message || String(error), ms: Math.round(performance.now() - started) });
      return;
    } finally {
      clearTimeout(timeout);
    }
  }
  emit("before-import");
  const runtimeTimeout = setTimeout(() => emit("runtime-timeout"), 60000);
  self.Module = {
    locateFile: file => BASE + file,
    onRuntimeInitialized: () => {
      clearTimeout(runtimeTimeout);
      emit("runtime-ready", { hasFS: !!self.Module?.FS, moduleKeys: Object.keys(self.Module || {}).slice(0, 30) });
    },
    onAbort: reason => {
      clearTimeout(runtimeTimeout);
      emit("runtime-abort", { reason: String(reason) });
    },
  };
  try {
    self.importScripts(
      BASE + "sherpa-onnx-asr.js",
      BASE + "sherpa-onnx-vad.js",
      BASE + "sherpa-onnx-wasm-main-vad-asr.js"
    );
    emit("after-import", { hasFS: !!self.Module?.FS, moduleType: typeof self.Module });
  } catch (error) {
    clearTimeout(runtimeTimeout);
    emit("import-error", { error: error?.stack || error?.message || String(error) });
  }
})();
