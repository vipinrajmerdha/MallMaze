"use strict";

const fs = require("node:fs");
const { parentPort, workerData } = require("node:worker_threads");
const sharp = require("sharp");
const ort = require("onnxruntime-web/wasm");

const MODEL_INPUT_SIZE = 320;
const MAX_OUTPUT_EDGE = 1600;
ort.env.wasm.numThreads = 1;
ort.env.logLevel = "error";

let sessionPromise = null;

async function getSession() {
  if (!sessionPromise) {
    sessionPromise = (async () => {
      const model = await fs.promises.readFile(workerData.modelPath);
      return ort.InferenceSession.create(model, {
        executionProviders: ["wasm"],
        graphOptimizationLevel: "all"
      });
    })().catch((error) => {
      sessionPromise = null;
      throw error;
    });
  }
  return sessionPromise;
}

async function removeBackground(inputBuffer) {
  const normalized = await sharp(inputBuffer, {
    failOn: "error",
    limitInputPixels: 48_000_000,
    sequentialRead: true
  })
    .rotate()
    .resize(MAX_OUTPUT_EDGE, MAX_OUTPUT_EDGE, { fit: "inside", withoutEnlargement: true })
    .png({ compressionLevel: 3 })
    .toBuffer({ resolveWithObject: true });

  const width = normalized.info.width;
  const height = normalized.info.height;
  const scale = Math.min(MODEL_INPUT_SIZE / width, MODEL_INPUT_SIZE / height);
  const inputWidth = Math.max(1, Math.round(width * scale));
  const inputHeight = Math.max(1, Math.round(height * scale));
  const offsetLeft = Math.floor((MODEL_INPUT_SIZE - inputWidth) / 2);
  const offsetTop = Math.floor((MODEL_INPUT_SIZE - inputHeight) / 2);
  const pixels = await sharp({
    create: {
      width: MODEL_INPUT_SIZE,
      height: MODEL_INPUT_SIZE,
      channels: 3,
      background: { r: 128, g: 128, b: 128 }
    }
  })
    .composite([{
      input: await sharp(normalized.data)
        .toColourspace("srgb")
        .removeAlpha()
        .resize(inputWidth, inputHeight, { fit: "fill" })
        .raw()
        .toBuffer(),
      raw: { width: inputWidth, height: inputHeight, channels: 3 },
      left: offsetLeft,
      top: offsetTop
    }])
    .raw()
    .toBuffer();
  const planeSize = MODEL_INPUT_SIZE * MODEL_INPUT_SIZE;
  const tensor = new Float32Array(planeSize * 3);
  const means = [0.485, 0.456, 0.406];
  const deviations = [0.229, 0.224, 0.225];
  for (let index = 0; index < planeSize; index += 1) {
    tensor[index] = (pixels[index * 3] / 255 - means[0]) / deviations[0];
    tensor[planeSize + index] = (pixels[index * 3 + 1] / 255 - means[1]) / deviations[1];
    tensor[(planeSize * 2) + index] = (pixels[index * 3 + 2] / 255 - means[2]) / deviations[2];
  }

  const session = await getSession();
  const result = await session.run({
    [session.inputNames[0]]: new ort.Tensor("float32", tensor, [1, 3, MODEL_INPUT_SIZE, MODEL_INPUT_SIZE])
  });
  const prediction = result[session.outputNames[0]]?.data;
  if (!prediction || prediction.length !== planeSize) {
    throw new Error("The local image model returned an unsupported mask.");
  }

  let min = Infinity;
  let max = -Infinity;
  for (let index = 0; index < planeSize; index += 1) {
    min = Math.min(min, prediction[index]);
    max = Math.max(max, prediction[index]);
  }
  if (!Number.isFinite(max - min) || max - min < 1e-7) {
    throw new Error("The product edges were too unclear to isolate. Try a photo with stronger contrast.");
  }

  const mask = Buffer.allocUnsafe(planeSize);
  for (let index = 0; index < planeSize; index += 1) {
    mask[index] = Math.round(Math.max(0, Math.min(1, (prediction[index] - min) / (max - min))) * 255);
  }
  const fullMask = await sharp(mask, { raw: { width: MODEL_INPUT_SIZE, height: MODEL_INPUT_SIZE, channels: 1 } })
    .extract({ left: offsetLeft, top: offsetTop, width: inputWidth, height: inputHeight })
    .resize(width, height, { fit: "fill", kernel: "lanczos3" })
    .greyscale()
    .raw()
    .toBuffer();
  const rgbImage = await sharp(normalized.data)
    .flatten({ background: { r: 255, g: 255, b: 255 } })
    .toColourspace("srgb")
    .removeAlpha()
    .png({ compressionLevel: 3 })
    .toBuffer();
  const output = await sharp(rgbImage)
    .joinChannel(fullMask, { raw: { width, height, channels: 1 } })
    .png({ compressionLevel: 6 })
    .toBuffer();

  return { buffer: output, width, height };
}

getSession().then(() => {
  parentPort.postMessage({ type: "ready" });
}).catch((error) => {
  parentPort.postMessage({ type: "startup-error", error: error.message || "Model startup failed." });
});

parentPort.on("message", async (message) => {
  if (!message || message.type !== "remove-background") return;
  try {
    const input = Buffer.from(message.input);
    const result = await removeBackground(input);
    const bytes = Uint8Array.from(result.buffer);
    parentPort.postMessage({
      type: "result",
      id: message.id,
      bytes: bytes.buffer,
      width: result.width,
      height: result.height
    }, [bytes.buffer]);
  } catch (error) {
    parentPort.postMessage({ type: "result", id: message.id, error: error.message || "Could not clean this background." });
  }
});
