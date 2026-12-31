"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Worker } = require("node:worker_threads");

const MODEL = Object.freeze({
  url: "https://huggingface.co/nfa04/u2netp-onnx/resolve/8e72726f035efc3d1918c96b020d536f2b69ba0c/u2netp.onnx",
  bytes: 4_574_861,
  sha256: "309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8"
});
const MODEL_CACHE_DIR = path.join(os.tmpdir(), "mallmaze-product-image-models");
const WORKER_PATH = path.join(__dirname, "product-image-worker.js");
const MODEL_DOWNLOAD_TIMEOUT_MS = 25_000;
const WORKER_READY_TIMEOUT_MS = 45_000;
const PROCESS_TIMEOUT_MS = 180_000;
const WORKER_IDLE_TIMEOUT_MS = 5_000;

let modelPathPromise = null;
let worker = null;
let workerReadyPromise = null;
let startupReject = null;
let activeJob = null;
let busy = false;
let idleTimer = null;
let nextJobId = 1;

function processorError(code, message, status = 503) {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  return error;
}

async function hasValidModel(filePath) {
  try {
    const data = await fs.promises.readFile(filePath);
    return data.length === MODEL.bytes
      && crypto.createHash("sha256").update(data).digest("hex") === MODEL.sha256;
  } catch {
    return false;
  }
}

async function ensureModelFile() {
  if (modelPathPromise) return modelPathPromise;
  modelPathPromise = (async () => {
    await fs.promises.mkdir(MODEL_CACHE_DIR, { recursive: true });
    const modelPath = path.join(MODEL_CACHE_DIR, `u2netp-${MODEL.sha256}.onnx`);
    if (await hasValidModel(modelPath)) return modelPath;

    const response = await fetch(MODEL.url, {
      signal: AbortSignal.timeout(MODEL_DOWNLOAD_TIMEOUT_MS),
      headers: { "user-agent": "MallMaze/1.0 product-photo-processor" }
    });
    if (!response.ok) throw processorError("IMAGE_MODEL_DOWNLOAD_FAILED", "The open-source photo model could not be downloaded.");
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length !== MODEL.bytes || crypto.createHash("sha256").update(bytes).digest("hex") !== MODEL.sha256) {
      throw processorError("IMAGE_MODEL_CHECK_FAILED", "The downloaded photo model did not pass its integrity check.");
    }

    const temporaryPath = `${modelPath}.${process.pid}.${Date.now()}.tmp`;
    await fs.promises.writeFile(temporaryPath, bytes, { mode: 0o600 });
    await fs.promises.rename(temporaryPath, modelPath);
    return modelPath;
  })().catch((error) => {
    modelPathPromise = null;
    throw error;
  });
  return modelPathPromise;
}

function clearIdleTimer() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
}

function scheduleWorkerShutdown() {
  clearIdleTimer();
  idleTimer = setTimeout(() => {
    if (busy || !worker) return;
    const oldWorker = worker;
    worker = null;
    workerReadyPromise = null;
    oldWorker.terminate().catch(() => {});
  }, WORKER_IDLE_TIMEOUT_MS);
  idleTimer.unref?.();
}

function resetWorker(error) {
  const oldWorker = worker;
  worker = null;
  workerReadyPromise = null;
  clearIdleTimer();
  if (startupReject) {
    const reject = startupReject;
    startupReject = null;
    reject(error);
  }
  if (activeJob) {
    clearTimeout(activeJob.timeout);
    const job = activeJob;
    activeJob = null;
    job.reject(error);
  }
  if (oldWorker) oldWorker.terminate().catch(() => {});
}

async function ensureWorker() {
  if (worker && workerReadyPromise) return workerReadyPromise;
  const modelPath = await ensureModelFile();
  if (worker && workerReadyPromise) return workerReadyPromise;

  const createdWorker = new Worker(WORKER_PATH, {
    workerData: { modelPath },
    resourceLimits: { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 24 }
  });
  worker = createdWorker;
  workerReadyPromise = new Promise((resolve, reject) => {
    startupReject = reject;
    const readyTimer = setTimeout(() => {
      if (worker !== createdWorker) return;
      resetWorker(processorError("IMAGE_WORKER_START_TIMEOUT", "The photo cleaner took too long to start."));
    }, WORKER_READY_TIMEOUT_MS);
    readyTimer.unref?.();

    createdWorker.on("message", (message) => {
      if (worker !== createdWorker) return;
      if (message?.type === "ready") {
        clearTimeout(readyTimer);
        startupReject = null;
        resolve(createdWorker);
        return;
      }
      if (message?.type === "startup-error") {
        clearTimeout(readyTimer);
        resetWorker(processorError("IMAGE_WORKER_START_FAILED", message.error || "The photo cleaner could not start."));
        return;
      }
      if (message?.type !== "result" || !activeJob || message.id !== activeJob.id) return;

      const job = activeJob;
      clearTimeout(job.timeout);
      activeJob = null;
      if (message.error) {
        job.reject(processorError("IMAGE_PROCESSING_FAILED", message.error, 422));
      } else {
        job.resolve({
          buffer: Buffer.from(message.bytes),
          mime: "image/png",
          ext: ".png",
          width: Number(message.width) || 0,
          height: Number(message.height) || 0,
          provider: "mallmaze-u2netp-wasm"
        });
      }
      scheduleWorkerShutdown();
    });

    createdWorker.on("error", (error) => {
      clearTimeout(readyTimer);
      resetWorker(processorError("IMAGE_WORKER_FAILED", error.message || "The photo cleaner stopped unexpectedly."));
    });

    createdWorker.on("exit", (code) => {
      clearTimeout(readyTimer);
      if (worker !== createdWorker) return;
      if (code !== 0 || activeJob || startupReject) {
        resetWorker(processorError("IMAGE_WORKER_EXITED", "The photo cleaner stopped unexpectedly."));
        return;
      }
      worker = null;
      workerReadyPromise = null;
    });
  });
  return workerReadyPromise;
}

async function removeBackground(buffer) {
  if (busy) throw processorError("IMAGE_PROCESSOR_BUSY", "The photo cleaner is busy. Please try again shortly.");
  if (!Buffer.isBuffer(buffer) || buffer.length === 0 || buffer.length > 10 * 1024 * 1024) {
    throw processorError("IMAGE_INPUT_INVALID", "Choose an image smaller than 10 MB.", 400);
  }
  busy = true;
  clearIdleTimer();
  const id = nextJobId++;
  try {
    const readyWorker = await ensureWorker();
    return await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        if (activeJob?.id === id) {
          resetWorker(processorError("IMAGE_PROCESSING_TIMEOUT", "Photo cleanup took too long. Your original photo is unchanged.", 504));
        }
      }, PROCESS_TIMEOUT_MS);
      timeout.unref?.();
      activeJob = { id, resolve, reject, timeout };
      const bytes = Uint8Array.from(buffer);
      readyWorker.postMessage({ type: "remove-background", id, input: bytes.buffer }, [bytes.buffer]);
    });
  } finally {
    busy = false;
    if (worker && !activeJob) scheduleWorkerShutdown();
  }
}

function processorStatus() {
  return { id: "mallmaze-u2netp-wasm", available: true, busy };
}

module.exports = { removeBackground, processorStatus };
