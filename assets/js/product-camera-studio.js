/**
 * ============================================================
 * MALLMAZE — PRODUCT PHOTO STUDIO
 * Product photo review, adjustment, and optional background removal
 * ============================================================
 */

(function (root, factory) {
  if (typeof define === 'function' && define.amd) {
    define([], factory);
  } else if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ProductCameraStudio = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // SVG Icons
  const ICONS = {
    camera: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M6.827 6.175A2.31 2.31 0 0 1 5.186 7.23c-.38.054-.757.112-1.134.175C2.999 7.58 2.25 8.507 2.25 9.574V18a2.25 2.25 0 0 0 2.25 2.25h15A2.25 2.25 0 0 0 21.75 18V9.574c0-1.067-.75-1.994-1.802-2.169a47.865 47.865 0 0 0-1.134-.175 2.31 2.31 0 0 1-1.64-1.055l-.822-1.316a2.192 2.192 0 0 0-1.736-1.039 48.774 48.774 0 0 0-5.232 0 2.192 2.192 0 0 0-1.736 1.039l-.821 1.316Z"/><path stroke-linecap="round" stroke-linejoin="round" d="M16.5 12.75a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0ZM18.75 10.5h.008v.008h-.008V10.5Z"/></svg>',
    upload: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5m-13.5-9L12 3m0 0 4.5 4.5M12 3v13.5"/></svg>',
    flip: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99"/></svg>',
    flash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="m3.75 13.5 10.5-11.25L12 10.5h8.25L9.75 21.75 12 13.5H3.75Z"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="m4.5 12.75 6 6 9-13.5"/></svg>',
    sparkles: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M9.813 15.904 9 18.75l-.813-2.846a4.5 4.5 0 0 0-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 0 0 3.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 0 0 3.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 0 0-3.09 3.09ZM18.259 8.715 18 9.75l-.259-1.035a3.375 3.375 0 0 0-2.455-2.456L14.25 6l1.036-.259a3.375 3.375 0 0 0 2.455-2.456L18 2.25l.259 1.035a3.375 3.375 0 0 0 2.456 2.456L21.75 6l-1.035.259a3.375 3.375 0 0 0-2.456 2.456ZM16.894 20.567 16.5 21.75l-.394-1.183a2.25 2.25 0 0 0-1.423-1.423L13.5 18.75l1.183-.394a2.25 2.25 0 0 0 1.423-1.423l.394-1.183.394 1.183a2.25 2.25 0 0 0 1.423 1.423l1.183.394-1.183.394a2.25 2.25 0 0 0-1.423 1.423Z"/></svg>',
    arrowLeft: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M10.5 19.5 3 12m0 0 7.5-7.5M3 12h18"/></svg>',
    arrowRight: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M13.5 4.5 21 12m0 0-7.5 7.5M21 12H3"/></svg>',
    refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99"/></svg>'
  };

  // Open model/runtime are loaded only when a store owner asks for a cutout.
  // Inference stays in the browser; source photos are never uploaded to an AI API.
  const PHOTO_AI_RUNTIME_VERSION = '1.31.1';
  const PHOTO_AI_RUNTIME_URL = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${PHOTO_AI_RUNTIME_VERSION}/dist/ort.min.js`;
  const PHOTO_AI_WEBGPU_RUNTIME_URL = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${PHOTO_AI_RUNTIME_VERSION}/dist/ort.webgpu.min.js`;
  const PHOTO_AI_WASM_URL = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${PHOTO_AI_RUNTIME_VERSION}/dist/`;
  const PHOTO_AI_MODELS = {
    highDetail: {
      id: 'birefnet-lite-512',
      label: 'High-detail cleanup',
      inputSize: 512,
      maskMode: 'sigmoid',
      executionProvider: 'webgpu',
      url: 'https://huggingface.co/studioludens/birefnet-lite-512/resolve/962e67969ec6acec9c19fab76acee4f5e22e990c/onnx/model_fp16.onnx',
      bytes: 98484532,
      sha256: 'eff9216bb2f9d3f023d9c2b7196845a7485739ab1f231593633e4d2344ffc516'
    },
    fast: {
      id: 'u2netp',
      label: 'Quick cleanup',
      inputSize: 320,
      maskMode: 'minmax',
      executionProvider: 'wasm',
      url: 'https://huggingface.co/nfa04/u2netp-onnx/resolve/8e72726f035efc3d1918c96b020d536f2b69ba0c/u2netp.onnx',
      bytes: 4574861,
      sha256: '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8'
    }
  };
  let photoAiRuntimePromise = null;
  let photoAiRuntimeUsesWebGpu = false;
  const photoAiSessionPromises = new Map();

  function escapeHtmlText(value) {
    return String(value || '').replace(/[&<>"']/g, (character) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[character]);
  }

  function getPhotoMemoryProfile() {
    const memory = Number(navigator.deviceMemory) || 0;
    const touchDevice = Boolean(window.matchMedia?.('(pointer: coarse)')?.matches)
      || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '')
      || Number(navigator.maxTouchPoints) > 1;
    const lowMemory = (memory > 0 && memory <= 4) || (touchDevice && !memory);
    return {
      memory,
      touchDevice,
      lowMemory,
      maxUploadDimension: lowMemory ? 1280 : (touchDevice ? 1600 : 1800),
      maxCutoutDimension: lowMemory ? 1400 : (touchDevice ? 1600 : 2000)
    };
  }

  function canvasToBlob(canvas, type, quality) {
    return new Promise((resolve, reject) => {
      if (!canvas.toBlob) {
        reject(new Error('This browser cannot safely prepare the photo. Try a smaller JPG or PNG.'));
        return;
      }
      canvas.toBlob((blob) => blob
        ? resolve(blob)
        : reject(new Error('This photo could not be compressed. Try a smaller image.')), type, quality);
    });
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Could not prepare the compressed photo.'));
      reader.onload = () => resolve(reader.result);
      reader.readAsDataURL(blob);
    });
  }

  function loadPhotoAiRuntime(useWebGpu = false) {
    if (window.ort && photoAiRuntimeUsesWebGpu === useWebGpu) return Promise.resolve(window.ort);
    if (photoAiRuntimePromise && photoAiRuntimeUsesWebGpu === useWebGpu) return photoAiRuntimePromise;
    if (window.ort || photoAiRuntimePromise) return Promise.reject(new Error('The photo cleanup runtime is already active. Close and reopen the photo studio to change modes.'));
    photoAiRuntimeUsesWebGpu = useWebGpu;
    photoAiRuntimePromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = useWebGpu ? PHOTO_AI_WEBGPU_RUNTIME_URL : PHOTO_AI_RUNTIME_URL;
      script.async = true;
      script.onload = () => window.ort
        ? resolve(window.ort)
        : reject(new Error('The open image runtime did not start. Check your connection and try again.'));
      script.onerror = () => reject(new Error('Could not load the free image runtime. Check your connection and try again.'));
      document.head.appendChild(script);
    }).catch((error) => {
      photoAiRuntimePromise = null;
      photoAiRuntimeUsesWebGpu = false;
      throw error;
    });
    return photoAiRuntimePromise;
  }

  function loadPhotoAiSession(profile, useWebGpu, onProgress) {
    if (photoAiSessionPromises.has(profile.id)) return photoAiSessionPromises.get(profile.id);
    const sessionPromise = (async () => {
      onProgress?.(profile.id === 'birefnet-lite-512'
        ? 'Loading sharper cleanup (about 95 MB the first time)…'
        : 'Loading quick photo cleanup…');
      const ort = await loadPhotoAiRuntime(useWebGpu || photoAiRuntimeUsesWebGpu);
      ort.env.wasm.wasmPaths = PHOTO_AI_WASM_URL;
      ort.env.wasm.numThreads = 1;
      const cachedResponse = await fetch(profile.url, { cache: 'force-cache' });
      if (!cachedResponse.ok) throw new Error('The free image model could not be downloaded. Try again when you are online.');
      const model = await cachedResponse.arrayBuffer();
      if (model.byteLength !== profile.bytes) throw new Error('The downloaded model has an unexpected size. No image was changed.');
      if (!window.crypto?.subtle) throw new Error('Secure browser image processing is unavailable on this connection. Open MallMaze over HTTPS and try again.');
      const digest = new Uint8Array(await window.crypto.subtle.digest('SHA-256', model));
      const modelHash = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
      if (modelHash !== profile.sha256) throw new Error('The downloaded model did not pass its safety check. No image was changed.');
      onProgress?.('Getting photo cleanup ready…');
      const session = await ort.InferenceSession.create(model, {
        executionProviders: [profile.executionProvider],
        graphOptimizationLevel: 'all'
      });
      return { ort, session };
    })().catch((error) => {
      photoAiSessionPromises.delete(profile.id);
      throw error;
    });
    photoAiSessionPromises.set(profile.id, sessionPromise);
    return sessionPromise;
  }

  async function releasePhotoAiSession(modelId) {
    const sessionPromise = photoAiSessionPromises.get(modelId);
    photoAiSessionPromises.delete(modelId);
    if (!sessionPromise) return;
    try {
      const { session } = await sessionPromise;
      await session.release();
    } catch (_error) {
      // A model that failed while loading has no session to release.
    }
  }

  function loadImage(dataUrl) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('This photo could not be opened. Choose a JPG, PNG, or WebP image.'));
      image.src = dataUrl;
    });
  }

  async function removePhotoBackgroundOnDevice(dataUrl, onProgress, storeId = '') {
    const memoryProfile = getPhotoMemoryProfile();
    if (memoryProfile.lowMemory && storeId && window.MM_API?.processProductImage) {
      onProgress?.('Cleaning photo on MallMaze…');
      const result = await window.MM_API.processProductImage({
        store_id: storeId,
        action: 'remove_background',
        provider: 'mallmaze-local',
        data_url: dataUrl
      });
      if (!result?.data_url) throw new Error('MallMaze did not return the cleaned photo. Your original photo is unchanged.');
      const cleaned = await loadImage(result.data_url);
      return {
        dataUrl: result.data_url,
        width: cleaned.naturalWidth,
        height: cleaned.naturalHeight,
        model: 'mallmaze-u2netp-server',
        modelLabel: 'MallMaze server cleanup'
      };
    }
    const image = await loadImage(dataUrl);
    let useWebGpu = false;
    // Keep the 95 MB model off phones and devices whose RAM is unknown.
    // WebGPU availability alone is not a useful signal for available memory.
    if (!memoryProfile.touchDevice && memoryProfile.memory >= 8) {
      try {
        useWebGpu = Boolean(navigator.gpu && await navigator.gpu.requestAdapter());
      } catch (_error) {
        useWebGpu = false;
      }
    }
    let profile = useWebGpu ? PHOTO_AI_MODELS.highDetail : PHOTO_AI_MODELS.fast;

    const runModel = async (modelProfile, modelUsesWebGpu) => {
      const { ort, session } = await loadPhotoAiSession(modelProfile, modelUsesWebGpu, onProgress);
      const inputSize = modelProfile.inputSize;
    const inputCanvas = document.createElement('canvas');
    inputCanvas.width = inputSize;
    inputCanvas.height = inputSize;
    const inputContext = inputCanvas.getContext('2d', { willReadFrequently: true });
    inputContext.drawImage(image, 0, 0, inputSize, inputSize);
    const pixels = inputContext.getImageData(0, 0, inputSize, inputSize).data;
    const tensorData = new Float32Array(3 * inputSize * inputSize);
    const means = [0.485, 0.456, 0.406];
    const deviations = [0.229, 0.224, 0.225];
    const planeSize = inputSize * inputSize;
    for (let i = 0; i < planeSize; i += 1) {
      tensorData[i] = (pixels[i * 4] / 255 - means[0]) / deviations[0];
      tensorData[planeSize + i] = (pixels[i * 4 + 1] / 255 - means[1]) / deviations[1];
      tensorData[planeSize * 2 + i] = (pixels[i * 4 + 2] / 255 - means[2]) / deviations[2];
    }

    onProgress?.(modelProfile.id === 'birefnet-lite-512' ? 'Cleaning fine product edges…' : 'Cleaning around the product…');
    const inputName = session.inputNames[0];
    const outputName = session.outputNames[0];
    const result = await session.run({
      [inputName]: new ort.Tensor('float32', tensorData, [1, 3, inputSize, inputSize])
    });
    const prediction = result[outputName]?.data;
    if (!prediction || prediction.length !== planeSize) {
      throw new Error('The model returned an unsupported mask. Your original photo is unchanged.');
    }

    let min = Infinity;
    let max = -Infinity;
    if (modelProfile.maskMode === 'minmax') {
      for (let i = 0; i < prediction.length; i += 1) {
        if (prediction[i] < min) min = prediction[i];
        if (prediction[i] > max) max = prediction[i];
      }
      if (!Number.isFinite(max - min) || max - min < 1e-7) {
        throw new Error('The product edges were too unclear to isolate. Try a photo with stronger contrast.');
      }
    }

    const maskCanvas = document.createElement('canvas');
    maskCanvas.width = inputSize;
    maskCanvas.height = inputSize;
    const maskContext = maskCanvas.getContext('2d');
    const maskPixels = maskContext.createImageData(inputSize, inputSize);
    for (let i = 0; i < planeSize; i += 1) {
      const raw = prediction[i];
      const probability = modelProfile.maskMode === 'sigmoid'
        ? (raw >= 0 ? 1 / (1 + Math.exp(-raw)) : Math.exp(raw) / (1 + Math.exp(raw)))
        : (raw - min) / (max - min);
      const value = Math.round(Math.max(0, Math.min(1, probability)) * 255);
      const offset = i * 4;
      maskPixels.data[offset] = 255;
      maskPixels.data[offset + 1] = 255;
      maskPixels.data[offset + 2] = 255;
      maskPixels.data[offset + 3] = value;
    }
    maskContext.putImageData(maskPixels, 0, 0);

    // Bound output canvas size so large camera images do not exhaust mobile memory.
    const scale = Math.min(1, memoryProfile.maxCutoutDimension / Math.max(image.naturalWidth, image.naturalHeight));
    const width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = Math.max(1, Math.round(image.naturalHeight * scale));
    const output = document.createElement('canvas');
    output.width = width;
    output.height = height;
    const context = output.getContext('2d', { willReadFrequently: true });
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, width, height);
    const alphaCanvas = document.createElement('canvas');
    alphaCanvas.width = width;
    alphaCanvas.height = height;
    const alphaContext = alphaCanvas.getContext('2d');
    alphaContext.imageSmoothingEnabled = true;
    alphaContext.imageSmoothingQuality = 'high';
    alphaContext.filter = 'blur(0.45px)';
    alphaContext.drawImage(maskCanvas, 0, 0, width, height);
    alphaContext.filter = 'none';
    context.globalCompositeOperation = 'destination-in';
    context.drawImage(alphaCanvas, 0, 0);
    context.globalCompositeOperation = 'source-over';
    onProgress?.('Framing your product photo…');
    const dataUrl = output.toDataURL('image/png');
    // Drop large backing stores before returning to the editor on memory-limited phones.
    inputCanvas.width = inputCanvas.height = 0;
    maskCanvas.width = maskCanvas.height = 0;
    alphaCanvas.width = alphaCanvas.height = 0;
    output.width = output.height = 0;
    return { dataUrl, width, height, model: modelProfile.id, modelLabel: modelProfile.label };
    };

    try {
      return await runModel(profile, useWebGpu);
    } catch (error) {
      if (profile.id !== 'birefnet-lite-512') throw error;
      await releasePhotoAiSession(profile.id);
      profile = PHOTO_AI_MODELS.fast;
      onProgress?.('Switching to quick cleanup for this device…');
      return runModel(profile, false);
    }
  }

  class ProductCameraStudio {
    constructor(options = {}) {
      this.options = Object.assign({
        containerId: null,
        maxImages: 9,
        storeId: 'general',
        productId: '',
        onImagesChange: null,
        onToast: null,
        apiUploadUrl: '/api/uploads',
        apiProcessUrl: '/api/images/process'
      }, options);

      this.images = []; // Array of { id, url, originalUrl, isPrimary, status, file, width, height }
      this.activeStream = null;
      this.activeTrack = null;
      this.currentFacingMode = 'environment';
      this.cameraDeviceId = '';
      this.availableCameras = [];
      this.torchActive = false;
      this.capturedRawDataUrl = null;
      this.currentEnhancedDataUrl = null;
      this.originalPhotoDataUrl = null;
      this.backgroundRemovedDataUrl = null;
      this.aiStudioDataUrl = null;
      this.activeAiModel = null;
      this.currentSource = 'camera';
      this.currentFile = null;
      this.currentDimensions = { width: 1200, height: 1200 };
      this.capturedDimensions = { width: 1200, height: 1200 };
      this.fileQueue = [];
      this.isProcessingBackground = false;
      this.adjustments = { brightness: 100, contrast: 100, saturation: 100 };
      this.autoAdjustmentsApplied = false;
      this.activeBgTheme = 'white'; // 'white', 'dark', 'sand', 'blue', 'transparent'
      this.enhanceApplied = false;
      this.bgRemoved = false;
      this.objectUrls = new Set();
      this.imageProviderAvailability = null;
      this.currentSourceAttribution = null;
      this.sourceMatches = [];
      this.sourceSearchBusy = false;
      this.imageFinderCallback = null;

      this.initModalDom();
      if (this.options.containerId) {
        this.renderGalleryComponent(this.options.containerId);
      }
    }

    // ---------- TOAST NOTIFICATIONS ----------
    toast(msg) {
      if (typeof this.options.onToast === 'function') {
        this.options.onToast(msg);
      } else if (typeof window.showToast === 'function') {
        window.showToast(msg);
      } else {
        console.log('[ProductCameraStudio]', msg);
      }
    }

    // ---------- DOM MODAL INITIALIZATION ----------
    initModalDom() {
      let modalBackdrop = document.getElementById('pcsModalBackdrop');
      if (!modalBackdrop) {
        modalBackdrop = document.createElement('div');
        modalBackdrop.id = 'pcsModalBackdrop';
        modalBackdrop.className = 'pcs-modal-backdrop';
        modalBackdrop.innerHTML = `
          <div class="pcs-viewfinder-modal" id="pcsViewfinderModal">
            <!-- Top bar -->
            <div class="pcs-top-bar">
              <button type="button" class="pcs-icon-btn" id="pcsBtnClose" aria-label="Close camera">
                ${ICONS.close}
              </button>
              <div class="pcs-top-title">
                <span>MallMaze Product Photo Studio</span>
                <span class="pcs-studio-badge">PRODUCT PHOTOS</span>
              </div>
              <div style="display:flex; gap:8px;">
                <button type="button" class="pcs-icon-btn" id="pcsBtnTorch" aria-label="Toggle flash/torch" style="display:none;">
                  ${ICONS.flash}
                </button>
                <button type="button" class="pcs-icon-btn" id="pcsBtnFlip" aria-label="Switch camera">
                  ${ICONS.flip}
                </button>
              </div>
            </div>

            <!-- Viewfinder area -->
            <div class="pcs-camera-viewport" id="pcsCameraViewport">
              <video id="pcsVideoStream" class="pcs-video-stream" autoplay playsinline muted></video>
              
              <!-- Framing overlay -->
              <div class="pcs-guide-overlay" id="pcsGuideOverlay">
                <div class="pcs-product-frame">
                  <div class="pcs-frame-corner-tr"></div>
                  <div class="pcs-frame-corner-bl"></div>
                </div>
                <div class="pcs-guide-pill">
                  Window light · plain background · hold steady
                </div>
                <div class="pcs-guide-tip">A phone and window light are enough. Keep the whole product in frame.</div>
              </div>

              <!-- Shutter flash effect -->
              <div class="pcs-flash-effect" id="pcsFlashEffect"></div>
            </div>

            <!-- Bottom dock controls -->
            <div class="pcs-bottom-dock">
              <div class="pcs-dock-slot" style="justify-content:flex-start;">
                <button type="button" class="pcs-dock-label-btn" id="pcsBtnDockGallery">
                  <div class="pcs-dock-icon-circle">${ICONS.upload}</div>
                  <span>Gallery</span>
                </button>
                <input type="file" id="pcsHiddenFileInput" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" multiple style="display:none;" />
                <input type="file" id="pcsCaptureInput" accept="image/*" capture="environment" style="display:none;" />
              </div>

              <div class="pcs-dock-slot">
                <button type="button" class="pcs-shutter-btn" id="pcsBtnShutter" aria-label="Capture photo"></button>
              </div>

              <div class="pcs-dock-slot" style="justify-content:flex-end;">
                <button type="button" class="pcs-dock-label-btn" id="pcsBtnDockFlip">
                  <div class="pcs-dock-icon-circle">${ICONS.flip}</div>
                  <span>Flip</span>
                </button>
              </div>
            </div>

            <!-- Post-capture photo review stage -->
            <div class="pcs-review-stage" id="pcsReviewStage">
              <div class="pcs-top-bar pcs-review-top-bar">
                <button type="button" class="pcs-icon-btn" id="pcsBtnReviewBack" aria-label="Retake photo">
                  ${ICONS.arrowLeft}
                </button>
                <div class="pcs-top-title">
                  <span>Check your product photo</span>
                </div>
                <div style="width:42px;"></div>
              </div>

              <div class="pcs-review-body">
                <div class="pcs-review-canvas-box" id="pcsReviewCanvasBox">
                  <div class="pcs-compare-container" id="pcsCompareContainer">
                    <img id="pcsReviewMainImg" class="pcs-review-img pcs-compare-after-img" src="" alt="Edited product photo preview" />
                    <div class="pcs-compare-before-wrapper" id="pcsCompareBeforeWrapper">
                      <img id="pcsCompareBeforeImg" class="pcs-compare-before-img" src="" alt="Original product photo" />
                    </div>
                    <span class="pcs-compare-badge-left">Original</span>
                    <span class="pcs-compare-badge-right">Preview</span>
                    <input type="range" min="0" max="100" value="50" id="pcsCompareSlider" class="pcs-compare-slider" aria-label="Compare original and edited product photos" />
                  </div>
                </div>
              </div>

              <div class="pcs-review-toolbar">
                <div id="pcsQualityWarning" class="pcs-quality-warning" style="display:none;"></div>

                <div class="pcs-shot-suggestion" id="pcsShotSuggestion" aria-live="polite">
                  <span class="pcs-shot-step">PHOTO 1 · MAIN PHOTO</span>
                  <strong>Show the whole product</strong>
                  <span class="pcs-shot-tip">Center it and leave a little space around the edges.</span>
                </div>
                <section class="pcs-ai-studio-card" aria-label="One-tap product photo cleanup">
                  <div class="pcs-ai-studio-heading">
                    <div class="pcs-ai-studio-copy"><strong>${ICONS.sparkles} Make this photo store-ready</strong><span>One tap cleans the background and fits the product into a neat square. No editing skills needed.</span></div>
                    <span class="pcs-ai-request-badge">ONE-TAP CLEANUP</span>
                  </div>
                  <p class="pcs-ai-studio-hint" id="pcsAiStudioHint" aria-live="polite">One tap removes the photo background. Lower-memory phones can use MallMaze server cleanup.</p>
                  <button type="button" class="pcs-btn-ai-studio" id="pcsBtnAiStudio">Make this photo store-ready</button>
                  <details class="pcs-local-ai-info">
                    <summary>Free and private photo cleanup</summary>
                    <p id="pcsAiModelInfo">On capable devices, cleanup uses open-source models in your browser. Lower-memory phones send the photo to MallMaze for one-at-a-time cleanup when you tap the button. The image is not saved to your product until you choose to use it.</p>
                  </details>
                </section>
                <details class="pcs-more-edits">
                  <summary>More photo edits (optional)</summary>
                  <div class="pcs-more-edits-body">
                    <div class="pcs-ai-studio-controls">
                      <label class="pcs-ai-style-label" for="pcsAiScale"><span>Product size in frame</span><select id="pcsAiScale"><option value="tight">Large product</option><option value="balanced" selected>Balanced</option><option value="airy">More breathing room</option></select></label>
                      <label class="pcs-ai-style-label" for="pcsAiShadow"><span>Shadow</span><select id="pcsAiShadow"><option value="natural">Natural</option><option value="soft">Soft</option><option value="crisp">Crisp</option><option value="none">None</option></select></label>
                    </div>
                    <div class="pcs-backdrop-palette" id="pcsPaletteContainer">
                      <span class="pcs-palette-label">Background:</span>
                      <button type="button" class="pcs-palette-chip pcs-selected" data-theme="white" style="background:#ffffff;" aria-label="White background" title="Studio white"></button>
                      <button type="button" class="pcs-palette-chip" data-theme="dark" style="background:#1e293b;" aria-label="Dark background" title="Dark slate"></button>
                      <button type="button" class="pcs-palette-chip" data-theme="sand" style="background:#fef3c7;" aria-label="Warm beige background" title="Warm sand"></button>
                      <button type="button" class="pcs-palette-chip" data-theme="blue" style="background:#f1f5f9;" aria-label="Light blue background" title="Glacier blue"></button>
                      <button type="button" class="pcs-palette-chip" data-theme="lavender" style="background:#ede9fe;" aria-label="Lavender background" title="Soft lavender"></button>
                      <button type="button" class="pcs-palette-chip" data-theme="transparent" style="background:repeating-conic-gradient(#cbd5e1 0% 25%, #ffffff 0% 50%) 50%/10px 10px;" aria-label="Transparent background" title="Transparent"></button>
                    </div>
                    <div class="pcs-tool-row">
                      <button type="button" class="pcs-tool-pill-btn" id="pcsBtnToolEnhance">${ICONS.sparkles} Auto light &amp; color</button>
                      <button type="button" class="pcs-tool-pill-btn" id="pcsBtnToolRemoveBg">Remove background</button>
                      <button type="button" class="pcs-tool-pill-btn" id="pcsBtnToolCenter">Square fit</button>
                    </div>
                    <details class="pcs-adjustment-panel">
                      <summary>Fine-tune brightness, contrast, and color</summary>
                      <div class="pcs-adjustment-grid">
                        <label class="pcs-adjustment-control" for="pcsBrightness"><span>Brightness <output id="pcsBrightnessValue">100%</output></span><input id="pcsBrightness" data-pcs-adjustment="brightness" type="range" min="80" max="125" value="100" /></label>
                        <label class="pcs-adjustment-control" for="pcsContrast"><span>Contrast <output id="pcsContrastValue">100%</output></span><input id="pcsContrast" data-pcs-adjustment="contrast" type="range" min="80" max="125" value="100" /></label>
                        <label class="pcs-adjustment-control" for="pcsSaturation"><span>Color <output id="pcsSaturationValue">100%</output></span><input id="pcsSaturation" data-pcs-adjustment="saturation" type="range" min="0" max="140" value="100" /></label>
                      </div>
                    </details>
                  </div>
                </details>

                <!-- Final action buttons -->
                <div class="pcs-action-row">
                  <button type="button" class="pcs-btn-retake" id="pcsBtnRetake">
                    ${ICONS.refresh} Retake
                  </button>
                  <button type="button" class="pcs-btn-use-photo" id="pcsBtnUsePhoto">
                    ${ICONS.check} Use This Photo
                  </button>
                </div>
              </div>
            </div>
          </div>
        `;
        document.body.appendChild(modalBackdrop);
      }

      this.bindModalEvents();
    }

    bindModalEvents() {
      const btnClose = document.getElementById('pcsBtnClose');
      const btnShutter = document.getElementById('pcsBtnShutter');
      const btnFlip = document.getElementById('pcsBtnFlip');
      const btnDockFlip = document.getElementById('pcsBtnDockFlip');
      const btnTorch = document.getElementById('pcsBtnTorch');
      const btnDockGallery = document.getElementById('pcsBtnDockGallery');
      const hiddenFile = document.getElementById('pcsHiddenFileInput');
      const captureInput = document.getElementById('pcsCaptureInput');
      const btnReviewBack = document.getElementById('pcsBtnReviewBack');
      const btnRetake = document.getElementById('pcsBtnRetake');
      const btnUsePhoto = document.getElementById('pcsBtnUsePhoto');
      const btnToolEnhance = document.getElementById('pcsBtnToolEnhance');
      const btnToolRemoveBg = document.getElementById('pcsBtnToolRemoveBg');
      const btnToolCenter = document.getElementById('pcsBtnToolCenter');
      const btnAiStudio = document.getElementById('pcsBtnAiStudio');
      const compareSlider = document.getElementById('pcsCompareSlider');
      const compareBefore = document.getElementById('pcsCompareBeforeWrapper');
      const adjustmentInputs = document.querySelectorAll('[data-pcs-adjustment]');

      if (btnClose) btnClose.onclick = () => this.closeCamera();
      if (btnShutter) btnShutter.onclick = () => this.capturePhoto();
      if (btnFlip) btnFlip.onclick = () => this.switchCamera();
      if (btnDockFlip) btnDockFlip.onclick = () => this.switchCamera();
      if (btnTorch) btnTorch.onclick = () => this.toggleTorch();
      if (btnDockGallery && hiddenFile) {
        btnDockGallery.onclick = () => hiddenFile.click();
        hiddenFile.onchange = (e) => {
          this.handleDeviceFiles(e.target.files);
          hiddenFile.value = '';
        };
      }
      if (captureInput) {
        captureInput.onchange = (event) => {
          this.handleDeviceFiles(event.target.files);
          captureInput.value = '';
        };
      }

      if (btnReviewBack) btnReviewBack.onclick = () => this.retakePhoto();
      if (btnRetake) btnRetake.onclick = () => this.retakePhoto();
      if (btnUsePhoto) btnUsePhoto.onclick = () => this.confirmUsePhoto();

      if (btnToolEnhance) btnToolEnhance.onclick = () => this.applyNaturalEnhance();
      if (btnToolRemoveBg) btnToolRemoveBg.onclick = () => this.applyCleanBackground();
      if (btnToolCenter) btnToolCenter.onclick = () => this.applyAutoCenter();
      if (btnAiStudio) btnAiStudio.onclick = () => this.applyAiStudio();
      ['pcsAiShadow', 'pcsAiScale'].forEach((id) => {
        const control = document.getElementById(id);
        if (control) control.onchange = () => {
          this.syncAiStudioControls();
          if (this.bgRemoved) this.renderProcessedCanvas();
        };
      });
      this.syncAiStudioControls();
      if (compareSlider && compareBefore) compareSlider.oninput = () => {
        const remainder = 100 - Number(compareSlider.value || 50);
        compareBefore.style.clipPath = `inset(0 ${remainder}% 0 0)`;
        compareBefore.style.setProperty('--pcs-compare-position', `${compareSlider.value}%`);
      };
      adjustmentInputs.forEach((input) => {
        input.oninput = () => {
          const key = input.dataset.pcsAdjustment;
          this.adjustments[key] = Number(input.value);
          this.autoAdjustmentsApplied = false;
          this.enhanceApplied = Object.values(this.adjustments).some((value) => value !== 100);
          document.getElementById('pcsBtnToolEnhance')?.classList.toggle('pcs-active', this.enhanceApplied);
          this.syncAdjustmentControls();
          if (this.bgRemoved || this.enhanceApplied) this.renderProcessedCanvas();
          else {
            this.currentEnhancedDataUrl = this.capturedRawDataUrl;
            const mainImg = document.getElementById('pcsReviewMainImg');
            if (mainImg) mainImg.src = this.currentEnhancedDataUrl || '';
          }
        };
      });

      // Backdrop Palette Selection
      const chips = document.querySelectorAll('#pcsPaletteContainer .pcs-palette-chip');
      chips.forEach(chip => {
        chip.onclick = () => {
          if (chip.dataset.theme === 'transparent' && !this.bgRemoved) {
            this.toast('Remove the background first to create a transparent cutout.');
            return;
          }
          chips.forEach(c => c.classList.remove('pcs-selected'));
          chip.classList.add('pcs-selected');
          this.setBackdropTheme(chip.dataset.theme);
        };
      });

      // Escape key listener
      window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          const backdrop = document.getElementById('pcsModalBackdrop');
          if (backdrop && backdrop.classList.contains('pcs-active')) {
            this.closeCamera();
          }
        }
      });
    }

    // ---------- CAMERA LIFECYCLE ----------
    async openCamera() {
      if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        this.toast('⚠️ Camera access is not supported by your browser. Please upload from gallery.');
        const fileInput = document.getElementById('pcsCaptureInput') || document.getElementById('pcsHiddenFileInput');
        if (fileInput) fileInput.click();
        return;
      }

      const backdrop = document.getElementById('pcsModalBackdrop');
      const reviewStage = document.getElementById('pcsReviewStage');
      this.fileQueue = [];
      this.currentFile = null;
      this.currentSource = 'camera';
      if (backdrop) backdrop.classList.add('pcs-active');
      if (reviewStage) reviewStage.classList.remove('pcs-active');

      await this.startStream(this.currentFacingMode);
    }

    startPhotoCapture() {
      const captureInput = document.getElementById('pcsCaptureInput');
      const touchDevice = Boolean(window.matchMedia?.('(pointer: coarse)')?.matches)
        || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');
      // Native capture is more reliable on phones and returns to photo review.
      if (captureInput && (touchDevice || !window.isSecureContext || !navigator.mediaDevices?.getUserMedia)) {
        captureInput.click();
        return;
      }
      // Laptops generally expose their built-in webcam as a user-facing camera.
      this.currentFacingMode = 'user';
      this.openCamera();
    }

    async startStream(facingMode = 'environment') {
      this.stopStream();

      const video = document.getElementById('pcsVideoStream');
      if (!video) return;

      const videoConstraints = {
        width: { ideal: 1920 },
        height: { ideal: 1080 }
      };
      if (this.cameraDeviceId) videoConstraints.deviceId = { exact: this.cameraDeviceId };
      else videoConstraints.facingMode = { ideal: facingMode };
      const constraints = {
        video: videoConstraints,
        audio: false
      };

      try {
        const stream = await navigator.mediaDevices.getUserMedia(constraints);
        this.activeStream = stream;
        this.activeTrack = stream.getVideoTracks()[0];
        this.cameraDeviceId = this.activeTrack?.getSettings?.().deviceId || this.cameraDeviceId;
        this.currentFacingMode = facingMode;

        video.srcObject = stream;
        video.classList.remove('pcs-mirrored');
        await video.play();

        // Check Torch capability
        this.checkTorchCapability();
        this.enumerateCameraDevices();
      } catch (err) {
        console.warn('[ProductCameraStudio] Camera stream error:', err);
        this.stopStream();
        if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
          this.closeCamera();
          this.toast('🔒 Camera access is blocked. Please allow permission or upload an image instead.');
        } else if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
          this.closeCamera();
          this.toast('📷 No camera found on this device. Please upload from device.');
        } else {
          // Fallback without width/height constraints
          try {
            this.cameraDeviceId = '';
            const fallbackStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
            this.activeStream = fallbackStream;
            this.activeTrack = fallbackStream.getVideoTracks()[0];
            this.cameraDeviceId = this.activeTrack?.getSettings?.().deviceId || '';
            video.srcObject = fallbackStream;
            await video.play();
          } catch (e2) {
            this.toast('❌ Could not start camera. Please upload an image.');
            this.closeCamera();
          }
        }
      }
    }

    stopStream() {
      if (this.activeStream) {
        this.activeStream.getTracks().forEach(track => track.stop());
        this.activeStream = null;
        this.activeTrack = null;
      }
      const video = document.getElementById('pcsVideoStream');
      if (video) video.srcObject = null;
    }

    closeCamera() {
      this.stopStream();
      this.fileQueue = [];
      this.currentFile = null;
      const backdrop = document.getElementById('pcsModalBackdrop');
      if (backdrop) backdrop.classList.remove('pcs-active');
    }

    async switchCamera() {
      if (!this.availableCameras.length) await this.enumerateCameraDevices();
      if (this.availableCameras.length > 1) {
        const activeId = this.activeTrack?.getSettings?.().deviceId || this.cameraDeviceId;
        const activeIndex = this.availableCameras.findIndex((camera) => camera.deviceId === activeId);
        const nextCamera = this.availableCameras[(activeIndex + 1) % this.availableCameras.length];
        this.cameraDeviceId = nextCamera.deviceId;
        await this.startStream(this.currentFacingMode);
        return;
      }
      const nextFacing = this.currentFacingMode === 'environment' ? 'user' : 'environment';
      this.cameraDeviceId = '';
      await this.startStream(nextFacing);
    }

    checkTorchCapability() {
      const btnTorch = document.getElementById('pcsBtnTorch');
      if (!btnTorch || !this.activeTrack) return;

      const capabilities = this.activeTrack.getCapabilities ? this.activeTrack.getCapabilities() : {};
      if (capabilities.torch) {
        btnTorch.style.display = 'inline-flex';
        btnTorch.classList.toggle('pcs-active', this.torchActive);
      } else {
        btnTorch.style.display = 'none';
        this.torchActive = false;
      }
    }

    async toggleTorch() {
      if (!this.activeTrack) return;
      const capabilities = this.activeTrack.getCapabilities ? this.activeTrack.getCapabilities() : {};
      if (!capabilities.torch) return;

      this.torchActive = !this.torchActive;
      try {
        await this.activeTrack.applyConstraints({
          advanced: [{ torch: this.torchActive }]
        });
        const btnTorch = document.getElementById('pcsBtnTorch');
        if (btnTorch) btnTorch.classList.toggle('pcs-active', this.torchActive);
      } catch (err) {
        console.warn('Could not toggle torch:', err);
      }
    }

    async enumerateCameraDevices() {
      if (!navigator.mediaDevices.enumerateDevices) return;
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        this.availableCameras = devices.filter(d => d.kind === 'videoinput');
        const btnFlip = document.getElementById('pcsBtnFlip');
        const btnDockFlip = document.getElementById('pcsBtnDockFlip');
        const hasMulti = this.availableCameras.length > 1;
        if (btnFlip) btnFlip.style.display = hasMulti ? 'inline-flex' : 'none';
        if (btnDockFlip) btnDockFlip.style.display = hasMulti ? 'flex' : 'none';
      } catch (e) {
        // Ignore enumeration errors
      }
    }

    // ---------- SHUTTER CAPTURE PIPELINE ----------
    capturePhoto() {
      const video = document.getElementById('pcsVideoStream');
      if (!video || video.readyState < 2) {
        this.toast('Starting camera preview, please wait...');
        return;
      }

      // Flash animation
      const flash = document.getElementById('pcsFlashEffect');
      if (flash) {
        flash.classList.add('pcs-flashing');
        setTimeout(() => flash.classList.remove('pcs-flashing'), 180);
      }

      // High resolution capture canvas
      const width = video.videoWidth || 1280;
      const height = video.videoHeight || 720;
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');

      // Handle front camera mirroring
      ctx.drawImage(video, 0, 0, width, height);

      // Convert to standardized Blob & DataURL
      const rawDataUrl = canvas.toDataURL('image/jpeg', 0.92);
      this.capturedRawDataUrl = rawDataUrl;
      this.currentEnhancedDataUrl = rawDataUrl;
      this.originalPhotoDataUrl = rawDataUrl;
      this.backgroundRemovedDataUrl = null;
      this.currentDimensions = { width, height };
      this.capturedDimensions = { width, height };
      this.currentSource = 'camera';
      this.currentSourceAttribution = null;
      this.enhanceApplied = false;
      this.bgRemoved = false;
      this.activeBgTheme = 'white';

      // Shut down stream immediately
      this.stopStream();

      // Show Review Stage
      this.showReviewStage();
    }

    showReviewStage() {
      const reviewStage = document.getElementById('pcsReviewStage');
      const mainImg = document.getElementById('pcsReviewMainImg');
      const beforeImg = document.getElementById('pcsCompareBeforeImg');
      const beforeWrap = document.getElementById('pcsCompareBeforeWrapper');
      const compareSlider = document.getElementById('pcsCompareSlider');
      const box = document.getElementById('pcsReviewCanvasBox');

      if (!reviewStage || !mainImg || !box) return;

      this.aiStudioDataUrl = null;
      this.backgroundRemovedDataUrl = null;
      this.bgRemoved = false;
      this.activeAiModel = null;

      mainImg.src = this.currentEnhancedDataUrl;
      if (beforeImg) beforeImg.src = this.originalPhotoDataUrl || this.capturedRawDataUrl || this.currentEnhancedDataUrl;
      if (beforeWrap) {
        beforeWrap.style.clipPath = 'inset(0 50% 0 0)';
        beforeWrap.style.setProperty('--pcs-compare-position', '50%');
      }
      if (compareSlider) compareSlider.value = '50';
      box.style.background = '#ffffff';

      const retakeButton = document.getElementById('pcsBtnRetake');
      const backButton = document.getElementById('pcsBtnReviewBack');
      if (retakeButton) retakeButton.innerHTML = this.currentSource === 'file' ? `${ICONS.close} Skip photo` : `${ICONS.refresh} Retake`;
      if (backButton) backButton.setAttribute('aria-label', this.currentSource === 'file' ? 'Skip this photo' : 'Retake photo');

      // Reset tool buttons
      const btnEnhance = document.getElementById('pcsBtnToolEnhance');
      const btnAiStudio = document.getElementById('pcsBtnAiStudio');
      const btnRemoveBg = document.getElementById('pcsBtnToolRemoveBg');
      const scaleSelect = document.getElementById('pcsAiScale');
      const shadowSelect = document.getElementById('pcsAiShadow');
      if (scaleSelect) scaleSelect.value = 'balanced';
      if (shadowSelect) shadowSelect.value = 'natural';
      document.querySelector('.pcs-more-edits')?.removeAttribute('open');
      document.querySelector('.pcs-local-ai-info')?.removeAttribute('open');
      this.adjustments = { brightness: 100, contrast: 100, saturation: 100 };
      this.autoAdjustmentsApplied = false;
      this.enhanceApplied = false;
      this.syncAdjustmentControls();
      if (btnEnhance) btnEnhance.classList.remove('pcs-active');
      if (btnAiStudio) btnAiStudio.classList.remove('pcs-active');
      const compareBadge = document.querySelector('.pcs-compare-badge-right');
      if (compareBadge) compareBadge.textContent = 'Preview';
      if (btnRemoveBg) btnRemoveBg.classList.remove('pcs-active');
      document.querySelectorAll('#pcsPaletteContainer .pcs-palette-chip').forEach((chip) => {
        chip.classList.toggle('pcs-selected', chip.dataset.theme === this.activeBgTheme);
      });

      // Run automatic image quality inspection
      this.analyzeImageQuality(this.currentEnhancedDataUrl);
      this.updatePhotoGuidance();
      this.syncAiStudioControls();

      reviewStage.classList.add('pcs-active');
    }

    updatePhotoGuidance() {
      const card = document.getElementById('pcsShotSuggestion');
      if (!card) return;
      const savedCount = this.images.length;
      const suggestions = [
        {
          label: 'MAIN PHOTO',
          title: 'Show the whole product',
          tip: 'Center it on a plain background and leave a little space around the edges.'
        },
        {
          label: 'SIDE OR BACK',
          title: 'Show its shape and what is included',
          tip: 'Turn the product or packaging so shoppers can see another useful side.'
        },
        {
          label: 'CLOSE-UP',
          title: 'Show one important detail',
          tip: 'Capture the material, label, finish, texture, ports, or stitching clearly.'
        },
        {
          label: 'IN USE OR SIZE',
          title: 'Help shoppers picture its size',
          tip: 'Show the real product being used or beside a familiar object for scale.'
        },
        {
          label: 'EXTRA VIEW',
          title: 'Add a useful view shoppers still need',
          tip: 'Show accessories, packaging, another color, or a detail not covered yet.'
        }
      ];
      const suggestion = suggestions[Math.min(savedCount, suggestions.length - 1)];
      const label = card.querySelector('.pcs-shot-step');
      const title = card.querySelector('strong');
      const tip = card.querySelector('.pcs-shot-tip');
      if (label) label.textContent = `PHOTO ${savedCount + 1} · ${suggestion.label}`;
      if (title) title.textContent = suggestion.title;
      if (tip) tip.textContent = suggestion.tip;
    }

    retakePhoto() {
      const reviewStage = document.getElementById('pcsReviewStage');
      if (reviewStage) reviewStage.classList.remove('pcs-active');
      if (this.currentSource === 'file') {
        this.currentFile = null;
        this.backgroundRemovedDataUrl = null;
        this.enhanceApplied = false;
        this.bgRemoved = false;
        if (this.fileQueue.length) this.openNextFileForReview();
        else this.closeCamera();
        return;
      }
      this.startStream(this.currentFacingMode);
    }

    // ---------- IMAGE QUALITY ANALYSIS ----------
    analyzeImageQuality(dataUrl) {
      const warnPill = document.getElementById('pcsQualityWarning');
      if (!warnPill) return;

      const img = new Image();
      img.onload = () => {
        const testCanvas = document.createElement('canvas');
        testCanvas.width = 100;
        testCanvas.height = 100;
        const ctx = testCanvas.getContext('2d');
        ctx.drawImage(img, 0, 0, 100, 100);
        const imgData = ctx.getImageData(0, 0, 100, 100).data;

        let totalBrightness = 0;
        for (let i = 0; i < imgData.length; i += 4) {
          const r = imgData[i];
          const g = imgData[i + 1];
          const b = imgData[i + 2];
          totalBrightness += (0.299 * r + 0.587 * g + 0.114 * b);
        }
        const avgBrightness = totalBrightness / (100 * 100);

        if (avgBrightness < 50) {
          warnPill.style.display = 'inline-flex';
          warnPill.innerHTML = '⚠️ Image looks dark. Tap <b>Light &amp; color</b> to brighten.';
        } else if (avgBrightness > 235) {
          warnPill.style.display = 'inline-flex';
          warnPill.innerHTML = '⚠️ Image may be overexposed.';
        } else {
          warnPill.style.display = 'none';
        }
      };
      img.src = dataUrl;
    }

    // ---------- IMAGE EDITING & ENHANCEMENT SUITE ----------
    syncAdjustmentControls() {
      ['brightness', 'contrast', 'saturation'].forEach((key) => {
        const input = document.querySelector(`[data-pcs-adjustment="${key}"]`);
        const output = document.getElementById(`${input?.id || ''}Value`);
        if (input) input.value = String(this.adjustments[key]);
        if (output) output.textContent = `${this.adjustments[key]}%`;
      });
    }

    applyNaturalEnhance() {
      const btnEnhance = document.getElementById('pcsBtnToolEnhance');
      const mainImg = document.getElementById('pcsReviewMainImg');
      if (!this.capturedRawDataUrl || !mainImg) return;

      this.autoAdjustmentsApplied = !this.autoAdjustmentsApplied;
      this.adjustments = this.autoAdjustmentsApplied
        ? { brightness: 106, contrast: 114, saturation: 112 }
        : { brightness: 100, contrast: 100, saturation: 100 };
      this.enhanceApplied = this.autoAdjustmentsApplied;
      if (btnEnhance) btnEnhance.classList.toggle('pcs-active', this.enhanceApplied);
      this.syncAdjustmentControls();

      if (!this.enhanceApplied && !this.bgRemoved) {
        this.currentEnhancedDataUrl = this.aiStudioDataUrl || this.capturedRawDataUrl;
        mainImg.src = this.currentEnhancedDataUrl;
        const beforeImg = document.getElementById('pcsCompareBeforeImg');
        if (beforeImg) beforeImg.src = this.capturedRawDataUrl;
        return;
      }

      this.renderProcessedCanvas();
    }

    syncAiStudioControls() {
      const shadow = document.getElementById('pcsAiShadow');
      const scale = document.getElementById('pcsAiScale');
      const noShadow = shadow?.value === 'none';
      const hint = document.getElementById('pcsAiStudioHint');
      const memoryProfile = getPhotoMemoryProfile();
      const serverCleanupAvailable = memoryProfile.lowMemory && Boolean(this.options.storeId) && Boolean(window.MM_API?.processProductImage);
      if (shadow) shadow.disabled = !this.bgRemoved;
      if (scale) scale.disabled = !this.bgRemoved;
      if (hint) hint.textContent = this.bgRemoved
        ? `${this.activeAiModel === 'birefnet-lite-512' ? 'Sharper cleanup' : 'Quick cleanup'} is ready. Compare the preview and retake if product edges look wrong.`
        : (serverCleanupAvailable
          ? 'This lower-memory device uses MallMaze server cleanup after you tap. The image is only saved to the product if you choose Use photo.'
          : 'One tap removes the photo background. Capable devices use the sharper local model; this photo stays on your device until you save it.');
      document.querySelector('.pcs-ai-studio-card')?.classList.toggle('pcs-disabled-control', false);
      document.getElementById('pcsAiShadow')?.classList.toggle('pcs-disabled-control', noShadow);
    }

    async applyAiStudio() {
      const button = document.getElementById('pcsBtnAiStudio');
      if (!this.capturedRawDataUrl || this.isProcessingBackground) return;

      this.isProcessingBackground = true;
      const originalButtonText = button?.textContent;
      if (button) {
        button.disabled = true;
        button.textContent = 'Preparing photo cleanup…';
      }
      try {
        const cutout = await removePhotoBackgroundOnDevice(this.capturedRawDataUrl, (message) => {
          if (button) button.textContent = message;
        }, this.options.storeId);
        this.aiStudioDataUrl = null;
        this.backgroundRemovedDataUrl = cutout.dataUrl;
        this.bgRemoved = true;
        this.activeAiModel = cutout.model;
        this.enhanceApplied = false;
        this.autoAdjustmentsApplied = false;
        this.adjustments = { brightness: 100, contrast: 100, saturation: 100 };
        this.syncAdjustmentControls();
        this.currentDimensions = { width: cutout.width, height: cutout.height };
        await new Promise((resolve) => this.renderProcessedCanvas(true, resolve));
        const beforeImg = document.getElementById('pcsCompareBeforeImg');
        if (beforeImg) beforeImg.src = this.capturedRawDataUrl;
        button?.classList.add('pcs-active');
        const compareBadge = document.querySelector('.pcs-compare-badge-right');
        if (compareBadge) compareBadge.textContent = cutout.model === 'birefnet-lite-512' ? 'Sharper preview' : 'Quick preview';
        this.syncAiStudioControls();
        this.toast(cutout.model === 'birefnet-lite-512'
          ? 'Sharper product edges are ready. Compare the preview before saving.'
          : 'Quick background cleanup is ready. Compare the preview before saving.');
      } catch (error) {
        this.toast(error.message || 'Free AI cutout failed. Your original photo is unchanged.');
      } finally {
        this.isProcessingBackground = false;
        if (button) {
          button.disabled = false;
          button.textContent = originalButtonText || 'Make this photo store-ready';
        }
        this.syncAiStudioControls();
      }
    }

    async applyCleanBackground() {
      const btnRemoveBg = document.getElementById('pcsBtnToolRemoveBg');
      if (!this.capturedRawDataUrl || this.isProcessingBackground) return;

      if (this.bgRemoved) {
        this.bgRemoved = false;
        this.backgroundRemovedDataUrl = null;
        this.activeAiModel = null;
        if (btnRemoveBg) btnRemoveBg.classList.remove('pcs-active');
        this.renderProcessedCanvas();
        this.toast('Original background restored in the preview.');
        return;
      }

      this.isProcessingBackground = true;
      const originalButtonHtml = btnRemoveBg?.innerHTML;
      if (btnRemoveBg) {
        btnRemoveBg.disabled = true;
        btnRemoveBg.textContent = 'Preparing free cutout…';
      }
      this.toast(getPhotoMemoryProfile().lowMemory && this.options.storeId
        ? 'Preparing product photo cleanup…'
        : 'Cleaning up the background on this device.');
      try {
        const result = await removePhotoBackgroundOnDevice(this.capturedRawDataUrl, (message) => {
          if (btnRemoveBg) btnRemoveBg.textContent = message;
        }, this.options.storeId);
        this.backgroundRemovedDataUrl = result.dataUrl;
        this.bgRemoved = true;
        this.activeAiModel = result.model;
        this.currentDimensions = { width: result.width, height: result.height };
        if (btnRemoveBg) btnRemoveBg.classList.add('pcs-active');
        await new Promise((resolve) => this.renderProcessedCanvas(true, resolve));
        this.toast(result.model === 'birefnet-lite-512'
          ? 'Sharper product edges are ready. Compare the preview before saving.'
          : 'Quick background cleanup is ready. Compare the preview before saving.');
      } catch (error) {
        this.toast(error.message || 'Free AI cutout failed. Your original photo is unchanged.');
      } finally {
        this.isProcessingBackground = false;
        if (btnRemoveBg) {
          btnRemoveBg.disabled = false;
          btnRemoveBg.innerHTML = originalButtonHtml || 'Remove background';
        }
      }
    }

    applyAutoCenter() {
      this.renderProcessedCanvas(true);
      this.toast('Square product preview updated.');
    }

    setBackdropTheme(theme) {
      this.activeBgTheme = theme;
      const box = document.getElementById('pcsReviewCanvasBox');
      if (!box) return;

      if (theme === 'white') box.style.background = '#ffffff';
      else if (theme === 'dark') box.style.background = '#1e293b';
      else if (theme === 'sand') box.style.background = '#fef3c7';
      else if (theme === 'blue') box.style.background = '#e0f2fe';
      else if (theme === 'lavender') box.style.background = '#ede9fe';
      else if (theme === 'transparent') box.style.background = 'repeating-conic-gradient(#cbd5e1 0% 25%, #ffffff 0% 50%) 50%/10px 10px';

      this.renderProcessedCanvas();
    }

    renderProcessedCanvas(forceCenter = false, onRendered) {
      const mainImg = document.getElementById('pcsReviewMainImg');
      const baseSrc = this.backgroundRemovedDataUrl || this.aiStudioDataUrl || this.capturedRawDataUrl;
      if (!baseSrc || !mainImg) {
        onRendered?.();
        return;
      }

      const img = new Image();
      img.onload = () => {
        // Create 1:1 square canvas (max 2000x2000)
        const size = Math.min(2000, Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');

        // Draw Background
        if (this.activeBgTheme === 'white') {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, size, size);
        } else if (this.activeBgTheme === 'dark') {
          ctx.fillStyle = '#1e293b';
          ctx.fillRect(0, 0, size, size);
        } else if (this.activeBgTheme === 'sand') {
          ctx.fillStyle = '#fef3c7';
          ctx.fillRect(0, 0, size, size);
        } else if (this.activeBgTheme === 'blue') {
          ctx.fillStyle = '#e0f2fe';
          ctx.fillRect(0, 0, size, size);
        } else if (this.activeBgTheme === 'lavender') {
          ctx.fillStyle = '#ede9fe';
          ctx.fillRect(0, 0, size, size);
        }
        // Transparent: no background filled

        // Fit and center the product on a consistent square listing canvas.
        const productScale = document.getElementById('pcsAiScale')?.value || 'balanced';
        const occupancy = productScale === 'tight' ? 0.94 : productScale === 'airy' ? 0.74 : 0.86;
        const maxProductSize = size * occupancy;
        const scale = Math.min(maxProductSize / img.width, maxProductSize / img.height);
        const drawW = Math.round(img.width * scale);
        const drawH = Math.round(img.height * scale);
        const drawX = Math.round((size - drawW) / 2);
        const drawY = Math.round((size - drawH) / 2);

        const shadowStyle = document.getElementById('pcsAiShadow')?.value || 'natural';
        if (this.bgRemoved && this.activeBgTheme !== 'transparent' && shadowStyle !== 'none') {
          ctx.shadowColor = shadowStyle === 'crisp' ? 'rgba(15, 23, 42, 0.24)' : 'rgba(15, 23, 42, 0.18)';
          ctx.shadowBlur = size * (shadowStyle === 'soft' ? 0.035 : shadowStyle === 'crisp' ? 0.008 : 0.02);
          ctx.shadowOffsetY = size * 0.012;
          ctx.drawImage(img, drawX, drawY, drawW, drawH);
          ctx.shadowColor = 'transparent';
          ctx.shadowBlur = 0;
          ctx.shadowOffsetY = 0;
        }

        ctx.filter = `brightness(${this.adjustments.brightness / 100}) contrast(${this.adjustments.contrast / 100}) saturate(${this.adjustments.saturation / 100})`;

        ctx.drawImage(img, drawX, drawY, drawW, drawH);
        ctx.filter = 'none';

        const mime = this.activeBgTheme === 'transparent' ? 'image/png' : 'image/webp';
        const processedUrl = canvas.toDataURL(mime, 0.88);
        this.currentEnhancedDataUrl = processedUrl;
        this.currentDimensions = { width: size, height: size };
        mainImg.src = processedUrl;
        const beforeWrap = document.getElementById('pcsCompareBeforeWrapper');
        const compareSlider = document.getElementById('pcsCompareSlider');
        if (beforeWrap && compareSlider) {
          const position = Number(compareSlider.value || 50);
          beforeWrap.style.clipPath = `inset(0 ${100 - position}% 0 0)`;
          beforeWrap.style.setProperty('--pcs-compare-position', `${position}%`);
        }
        onRendered?.();
      };
      img.onerror = () => onRendered?.();
      img.src = baseSrc;
    }

    // ---------- CONFIRM PHOTO AND ADD TO PRODUCT GALLERY ----------
    confirmUsePhoto() {
      if (!this.currentEnhancedDataUrl) return;

      const newId = 'img-' + Date.now() + '-' + Math.random().toString(36).substring(2, 7);
      const isFirst = this.images.length === 0;

      const item = {
        id: newId,
        url: this.currentEnhancedDataUrl,
        originalUrl: this.originalPhotoDataUrl || this.capturedRawDataUrl || this.currentEnhancedDataUrl,
        isPrimary: isFirst,
        status: 'ready',
        width: this.currentDimensions.width,
        height: this.currentDimensions.height,
        sourceAttribution: this.currentSourceAttribution ? { ...this.currentSourceAttribution } : null
      };

      if (this.images.length >= this.options.maxImages) {
        this.toast(`Maximum ${this.options.maxImages} images reached. Replacing the last secondary photo.`);
        this.images.splice(this.options.maxImages - 1, 1, item);
      } else {
        this.images.push(item);
      }

      this.notifyChanges();
      this.toast('Product photo added to the gallery.');
      if (this.currentSource === 'file' && this.fileQueue.length) {
        this.openNextFileForReview();
      } else {
        this.closeCamera();
      }
    }

    async searchReusableImages(input, results) {
      const query = String(input?.value || '').trim();
      if (!query || !window.MM_API?.searchProductImageMatches) {
        this.toast(query ? 'Image search is not connected on this page.' : 'Enter a product name or model to search.');
        return;
      }
      if (this.sourceSearchBusy) return;
      this.sourceSearchBusy = true;
      this.sourceMatches = [];
      if (results) results.innerHTML = '<p class="pcs-source-status" role="status">Searching reusable images…</p>';
      try {
        const response = await window.MM_API.searchProductImageMatches({ store_id: this.options.storeId, q: query });
        this.sourceMatches = Array.isArray(response.matches) ? response.matches : [];
        if (results) this.renderReusableImageResults(results, response.message || '');
      } catch (error) {
        if (results) results.innerHTML = `<p class="pcs-source-status" role="status">${escapeHtmlText(error.message || 'Image search failed. Try again.')}</p>`;
      } finally {
        this.sourceSearchBusy = false;
      }
    }

    renderReusableImageResults(results, message = '') {
      if (!results) return;
      if (!this.sourceMatches.length) {
        results.innerHTML = `<p class="pcs-source-status" role="status">${escapeHtmlText(message || 'No reusable image matches found. Try a brand and model number.')}</p>`;
        return;
      }
      results.innerHTML = `
        <p class="pcs-source-status" role="status">Visual candidates only. Confirm the exact model, color and variant before adding.</p>
        <div class="pcs-source-results">
          ${this.sourceMatches.map((match, index) => `
            <article class="pcs-source-card">
              <img src="${escapeHtmlText(match.preview_url)}" alt="Possible product image: ${escapeHtmlText(match.title)}" loading="lazy" decoding="async" width="120" height="100" />
              <div class="pcs-source-card-copy">
                <strong>${escapeHtmlText(String(match.title || '').replace(/^File:/i, ''))}</strong>
                <span>${escapeHtmlText(match.license || 'Public domain / CC0')}</span>
                ${match.creator ? `<small>Creator: ${escapeHtmlText(match.creator)}</small>` : ''}
                <button type="button" class="pcs-source-use" data-source-match-index="${index}">${this.imageFinderCallback ? 'Use this image' : 'Review this image'}</button>
              </div>
            </article>
          `).join('')}
        </div>
      `;
      results.querySelectorAll('[data-source-match-index]').forEach((button) => {
        button.onclick = () => this.importReusableImage(this.sourceMatches[Number(button.dataset.sourceMatchIndex)], button);
      });
    }

    async importReusableImage(match, button = null) {
      if (!match?.title || !window.MM_API?.importProductImageMatch) return;
      if (button) {
        button.disabled = true;
        button.textContent = 'Loading image…';
      }
      try {
        const response = await window.MM_API.importProductImageMatch({ store_id: this.options.storeId, title: match.title });
        if (!response?.data_url) throw new Error('The image could not be loaded. Try another candidate.');
        if (typeof this.imageFinderCallback === 'function') {
          const callback = this.imageFinderCallback;
          this.imageFinderCallback = null;
          callback(response.data_url, response.attribution || null);
          document.getElementById('pcsImageFinderBackdrop')?.remove();
          this.toast('Reusable image added. Check the model and product details before saving.');
          return;
        }
        const image = await loadImage(response.data_url);
        this.currentFile = null;
        this.currentSource = 'source';
        this.currentSourceAttribution = response.attribution || null;
        this.capturedRawDataUrl = response.data_url;
        this.currentEnhancedDataUrl = response.data_url;
        this.originalPhotoDataUrl = response.data_url;
        this.backgroundRemovedDataUrl = null;
        this.aiStudioDataUrl = null;
        this.currentDimensions = { width: image.naturalWidth, height: image.naturalHeight };
        this.capturedDimensions = { ...this.currentDimensions };
        this.enhanceApplied = false;
        this.bgRemoved = false;
        this.activeBgTheme = 'white';
        document.getElementById('pcsModalBackdrop')?.classList.add('pcs-active');
        this.showReviewStage();
      } catch (error) {
        this.toast(error.message || 'Could not load that reusable image.');
        if (button) {
          button.disabled = false;
          button.textContent = 'Review this image';
        }
      }
    }

    openImageFinder(query = '', onUse = null) {
      this.imageFinderCallback = typeof onUse === 'function' ? onUse : null;
      let backdrop = document.getElementById('pcsImageFinderBackdrop');
      if (!backdrop) {
        backdrop = document.createElement('div');
        backdrop.id = 'pcsImageFinderBackdrop';
        backdrop.className = 'pcs-source-dialog-backdrop';
        backdrop.innerHTML = `
          <section class="pcs-source-dialog" role="dialog" aria-modal="true" aria-labelledby="pcsImageFinderTitle">
            <header class="pcs-source-dialog-header">
              <div><h2 id="pcsImageFinderTitle">Find a reusable product image</h2><p>Only public-domain and CC0 candidates are shown. Confirm the exact model, color and variant.</p></div>
              <button type="button" class="pcs-source-close" aria-label="Close image search">×</button>
            </header>
            <form class="pcs-source-dialog-search">
              <label>Product name or model<input id="pcsImageFinderQuery" type="search" maxlength="100" autocomplete="off" placeholder="Brand, model number or product name" /></label>
              <button type="submit" class="pcs-source-search">Search reusable images</button>
            </form>
            <div id="pcsImageFinderResults" class="pcs-source-dialog-results" aria-live="polite"></div>
            <p class="pcs-source-dialog-note">These are visual candidates, not verified manufacturer listings. Do not use an image if it does not exactly match the item you sell.</p>
          </section>`;
        document.body.appendChild(backdrop);
        backdrop.querySelector('.pcs-source-close').onclick = () => {
          this.imageFinderCallback = null;
          backdrop.remove();
        };
        backdrop.addEventListener('click', (event) => {
          if (event.target === backdrop) {
            this.imageFinderCallback = null;
            backdrop.remove();
          }
        });
        backdrop.addEventListener('keydown', (event) => {
          if (event.key === 'Escape') {
            this.imageFinderCallback = null;
            backdrop.remove();
          }
        });
        backdrop.querySelector('form').onsubmit = (event) => {
          event.preventDefault();
          this.searchReusableImages(backdrop.querySelector('#pcsImageFinderQuery'), backdrop.querySelector('#pcsImageFinderResults'));
        };
      }
      const input = backdrop.querySelector('#pcsImageFinderQuery');
      input.value = String(query || '').slice(0, 100);
      backdrop.classList.add('pcs-source-dialog-open');
      if (input.value.trim().length >= 2) this.searchReusableImages(input, backdrop.querySelector('#pcsImageFinderResults'));
      else input.focus();
    }

    // ---------- DEVICE FILE UPLOAD PIPELINE ----------
    async handleDeviceFiles(fileList) {
      if (!fileList || !fileList.length) return;

      const allowedMimes = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];
      const allowedExtensions = ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif'];
      const maxBytes = 10 * 1024 * 1024; // 10MB limit

      const files = Array.from(fileList);
      const validFiles = [];
      const availableSlots = Math.max(0, this.options.maxImages - this.images.length);

      for (const file of files) {
        const extension = String(file.name || '').split('.').pop().toLowerCase();
        const typeAllowed = allowedMimes.includes(String(file.type || '').toLowerCase());
        const extensionAllowed = allowedExtensions.includes(extension);
        if (!typeAllowed && !(extensionAllowed && (!file.type || /image\/(?:heic|heif)/i.test(file.type)))) {
          this.toast(`⚠️ "${file.name}" rejected. Choose a JPG, PNG, WebP, or HEIC photo.`);
          continue;
        }
        if (file.size > maxBytes) {
          this.toast(`⚠️ "${file.name}" is too large (max 10MB). Please choose a smaller image.`);
          continue;
        }
        validFiles.push(file);
      }

      if (!availableSlots) {
        this.toast(`Maximum ${this.options.maxImages} images reached.`);
        return;
      }
      if (validFiles.length > availableSlots) this.toast(`Only ${availableSlots} more photo${availableSlots === 1 ? '' : 's'} fit in this product gallery.`);
      this.fileQueue = validFiles.slice(0, availableSlots);
      if (this.fileQueue.length) {
        this.currentSource = 'file';
        this.openNextFileForReview();
      }
    }

    async openNextFileForReview() {
      const file = this.fileQueue.shift();
      if (!file) {
        this.closeCamera();
        return;
      }

      try {
        const compressed = await this.compressImageFile(file);
        this.currentFile = file;
        this.currentSource = 'file';
        this.currentSourceAttribution = null;
        this.currentDimensions = { width: compressed.width, height: compressed.height };
        this.capturedDimensions = { width: compressed.width, height: compressed.height };
        this.capturedRawDataUrl = compressed.url;
        this.currentEnhancedDataUrl = compressed.url;
        this.originalPhotoDataUrl = compressed.url;
        this.backgroundRemovedDataUrl = null;
        this.enhanceApplied = false;
        this.bgRemoved = false;
        this.activeBgTheme = 'white';
        document.getElementById('pcsModalBackdrop')?.classList.add('pcs-active');
        this.showReviewStage();
      } catch (error) {
        const reason = /decode|open/i.test(error?.message || '')
          ? 'This browser could not open it. Save it as JPG or WebP and retry.'
          : 'Choose a smaller image and try again.';
        this.toast(`Could not prepare ${file.name}. ${reason}`);
        if (this.fileQueue.length) this.openNextFileForReview();
        else this.closeCamera();
      }
    }

    async compressImageFile(file) {
      const { maxUploadDimension } = getPhotoMemoryProfile();
      let source = null;
      let objectUrl = '';
      let canvas = null;

      try {
        // Avoid making a base64 copy of the full-resolution camera file.
        if (typeof createImageBitmap === 'function') {
          try {
            source = await createImageBitmap(file, { imageOrientation: 'from-image' });
          } catch (_error) {
            source = null;
          }
        }

        if (!source) {
          objectUrl = URL.createObjectURL(file);
          source = await new Promise((resolve, reject) => {
            const image = new Image();
            image.onload = () => resolve(image);
            image.onerror = () => reject(new Error('Could not decode image'));
            image.src = objectUrl;
          });
        }

        const sourceWidth = source.width || source.naturalWidth;
        const sourceHeight = source.height || source.naturalHeight;
        if (!sourceWidth || !sourceHeight) throw new Error('Could not read image dimensions');
        const scale = Math.min(maxUploadDimension / Math.max(sourceWidth, sourceHeight), 1);
        const width = Math.max(1, Math.round(sourceWidth * scale));
        const height = Math.max(1, Math.round(sourceHeight * scale));

        canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Could not prepare image canvas');
        context.imageSmoothingEnabled = true;
        context.imageSmoothingQuality = 'high';
        context.drawImage(source, 0, 0, width, height);

        const compressedBlob = await canvasToBlob(canvas, 'image/webp', 0.84);
        const url = await blobToDataUrl(compressedBlob);
        return { url, width, height, bytes: compressedBlob.size, type: compressedBlob.type };
      } finally {
        if (source && typeof source.close === 'function') source.close();
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        if (canvas) canvas.width = canvas.height = 0;
      }
    }

    // ---------- GALLERY MANAGEMENT (REORDER, DELETE, PRIMARY) ----------
    setPrimaryImage(id) {
      this.images.forEach(img => {
        img.isPrimary = (img.id === id);
      });
      // Move primary image to the front of the array
      const idx = this.images.findIndex(img => img.id === id);
      if (idx > 0) {
        const [primary] = this.images.splice(idx, 1);
        this.images.unshift(primary);
      }
      this.notifyChanges();
      this.toast('⭐ Primary product image updated.');
    }

    deleteImage(id) {
      const idx = this.images.findIndex(img => img.id === id);
      if (idx === -1) return;

      const wasPrimary = this.images[idx].isPrimary;
      this.images.splice(idx, 1);

      // If the primary image was deleted, make the new first image primary
      if (wasPrimary && this.images.length > 0) {
        this.images[0].isPrimary = true;
      }

      this.notifyChanges();
      this.toast('🗑️ Image removed.');
    }

    restoreOriginalImage(id) {
      const image = this.images.find((item) => item.id === id);
      if (!image?.originalUrl || image.url === image.originalUrl) return;
      image.url = image.originalUrl;
      this.notifyChanges();
      this.toast('Original product photo restored.');
    }

    moveImage(id, direction) {
      const idx = this.images.findIndex(img => img.id === id);
      if (idx === -1) return;

      const newIdx = idx + direction;
      if (newIdx < 0 || newIdx >= this.images.length) return;

      const [item] = this.images.splice(idx, 1);
      this.images.splice(newIdx, 0, item);

      // Re-assign primary flag to index 0
      this.images.forEach((img, i) => {
        img.isPrimary = (i === 0);
      });

      this.notifyChanges();
    }

    notifyChanges() {
      if (this.options.containerId) {
        this.renderGalleryComponent(this.options.containerId);
      }
      if (typeof this.options.onImagesChange === 'function') {
        this.options.onImagesChange(this.getImages());
      }
    }

    getImages() {
      return this.images.map(img => ({
        id: img.id,
        url: img.url,
        originalUrl: img.originalUrl,
        isPrimary: img.isPrimary,
        status: img.status,
        sourceAttribution: img.sourceAttribution || null
      }));
    }

    getPrimaryImage() {
      const primary = this.images.find(img => img.isPrimary);
      return primary ? primary.url : (this.images[0] ? this.images[0].url : null);
    }

    setImages(list) {
      if (!Array.isArray(list)) return;
      this.images = list.map((item, idx) => ({
        id: item.id || ('img-' + Date.now() + '-' + idx),
        url: typeof item === 'string' ? item : item.url,
        originalUrl: item.originalUrl || (typeof item === 'string' ? item : item.url),
        isPrimary: idx === 0,
        status: 'ready',
        sourceAttribution: item.sourceAttribution || item.image_attribution || null
      }));
      this.notifyChanges();
    }

    // ---------- GALLERY DOM RENDERER ----------
    renderGalleryComponent(containerId) {
      const container = document.getElementById(containerId);
      if (!container) return;

      const count = this.images.length;
      const max = this.options.maxImages;

      let html = `
        <div class="pcs-gallery-studio">
          <div class="pcs-gallery-header">
            <div class="pcs-gallery-title">
              <span>Product Photography & Media</span>
              <span class="pcs-gallery-count-pill">${count} / ${max}</span>
            </div>
            <div class="pcs-gallery-actions">
              <button type="button" class="pcs-btn-studio-cam" id="${containerId}-btnCam">
                ${ICONS.camera} Take Photo
              </button>
              <button type="button" class="pcs-btn-studio-upload" id="${containerId}-btnUpload">
                ${ICONS.upload} Upload
              </button>
            </div>
          </div>

          <section class="pcs-source-finder" aria-label="Search reusable product images">
            <div>
              <h3>Find a reusable product image</h3>
              <p>Search public-domain and CC0 images. Results are suggestions; confirm the exact model and variant.</p>
            </div>
            <div class="pcs-source-search-row">
              <label class="pcs-source-search-label" for="${containerId}-source-query">Product name or model
                <input id="${containerId}-source-query" type="search" maxlength="100" placeholder="e.g. Brand model number" autocomplete="off" />
              </label>
              <button type="button" class="pcs-source-search" id="${containerId}-source-search">Find images</button>
            </div>
            <div class="pcs-source-results-wrap" id="${containerId}-source-results" aria-live="polite"></div>
          </section>

          <!-- Desktop drag and drop area -->
          <div class="pcs-dropzone" id="${containerId}-dropzone">
            <div class="pcs-dropzone-icon">${ICONS.upload}</div>
            <div class="pcs-dropzone-text">Drag product images here, or browse files</div>
            <div class="pcs-dropzone-hint">JPG, PNG, WebP, or HEIC when supported (up to 10MB each)</div>
          </div>

          <!-- Thumbnail grid -->
          <div class="pcs-thumbnail-grid" id="${containerId}-grid">
      `;

      this.images.forEach((img, idx) => {
        html += `
          <div class="pcs-thumb-card ${img.isPrimary ? 'pcs-is-primary' : ''}" data-id="${img.id}">
            ${img.isPrimary ? '<div class="pcs-primary-badge">MAIN IMAGE</div>' : ''}
            <img class="pcs-thumb-img" src="${img.url}" alt="Product image ${idx + 1}" loading="lazy" decoding="async" />
            
            <div class="pcs-thumb-overlay">
              ${idx > 0 ? `<button type="button" class="pcs-thumb-btn" data-action="left" data-id="${img.id}" title="Move left">${ICONS.arrowLeft}</button>` : ''}
              ${idx < count - 1 ? `<button type="button" class="pcs-thumb-btn" data-action="right" data-id="${img.id}" title="Move right">${ICONS.arrowRight}</button>` : ''}
              ${img.originalUrl && img.originalUrl !== img.url ? `<button type="button" class="pcs-thumb-btn" data-action="restore" data-id="${img.id}" title="Restore original photo">${ICONS.refresh}</button>` : ''}
              <button type="button" class="pcs-thumb-btn pcs-btn-delete" data-action="delete" data-id="${img.id}" title="Remove photo">${ICONS.trash}</button>
            </div>
          </div>
        `;
      });

      if (count < max) {
        html += `
          <div class="pcs-thumb-add-card" id="${containerId}-btnAddCard">
            ${ICONS.camera}
            <span>+ Add Photo</span>
          </div>
        `;
      }

      html += `
          </div>
        </div>
      `;

      container.innerHTML = html;

      // Bind Gallery Actions
      const btnCam = document.getElementById(`${containerId}-btnCam`);
      const btnUpload = document.getElementById(`${containerId}-btnUpload`);
      const btnAddCard = document.getElementById(`${containerId}-btnAddCard`);
      const dropzone = document.getElementById(`${containerId}-dropzone`);
      const sourceInput = document.getElementById(`${containerId}-source-query`);
      const sourceSearch = document.getElementById(`${containerId}-source-search`);
      const sourceResults = document.getElementById(`${containerId}-source-results`);
      const hiddenFile = document.getElementById('pcsHiddenFileInput');

      if (sourceSearch && sourceInput) sourceSearch.onclick = () => this.searchReusableImages(sourceInput, sourceResults);
      if (sourceInput) sourceInput.onkeydown = (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          this.searchReusableImages(sourceInput, sourceResults);
        }
      };

      if (btnCam) btnCam.onclick = () => this.startPhotoCapture();
      if (btnUpload && hiddenFile) btnUpload.onclick = () => hiddenFile.click();
      if (btnAddCard) btnAddCard.onclick = () => this.startPhotoCapture();

      // Dropzone events
      if (dropzone && hiddenFile) {
        dropzone.onclick = () => hiddenFile.click();
        dropzone.ondragover = (e) => {
          e.preventDefault();
          dropzone.classList.add('pcs-drag-over');
        };
        dropzone.ondragleave = () => dropzone.classList.remove('pcs-drag-over');
        dropzone.ondrop = (e) => {
          e.preventDefault();
          dropzone.classList.remove('pcs-drag-over');
          if (e.dataTransfer && e.dataTransfer.files) {
            this.handleDeviceFiles(e.dataTransfer.files);
          }
        };
      }

      // Thumbnail Action Buttons
      const grid = document.getElementById(`${containerId}-grid`);
      if (grid) {
        grid.querySelectorAll('.pcs-thumb-btn').forEach(btn => {
          btn.onclick = (e) => {
            e.stopPropagation();
            const action = btn.dataset.action;
            const id = btn.dataset.id;
            if (action === 'delete') this.deleteImage(id);
            else if (action === 'left') this.moveImage(id, -1);
            else if (action === 'right') this.moveImage(id, 1);
            else if (action === 'restore') this.restoreOriginalImage(id);
          };
        });

        // Mobile tap toggle for overlay
        grid.querySelectorAll('.pcs-thumb-card').forEach(card => {
          card.onclick = () => {
            card.classList.toggle('pcs-touch-active');
          };
        });
      }
    }
  }

  return ProductCameraStudio;
}));
