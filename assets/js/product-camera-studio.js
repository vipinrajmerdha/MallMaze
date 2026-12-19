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
                  Fit product inside frame • Keep centered
                </div>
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
                <input type="file" id="pcsHiddenFileInput" accept="image/jpeg,image/png,image/webp" multiple style="display:none;" />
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
              <div class="pcs-top-bar" style="position:relative; background:none;">
                <button type="button" class="pcs-icon-btn" id="pcsBtnReviewBack" aria-label="Retake photo">
                  ${ICONS.arrowLeft}
                </button>
                <div class="pcs-top-title">
                  <span>Photo Review & Enhancer</span>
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

                <!-- Product photo adjustments -->
                <p class="pcs-studio-note">Your photo is sent to the selected provider only when you request a preview. Provider requests may use paid credits; review the result before saving.</p>
                <section class="pcs-ai-studio-card" aria-label="AI Product Studio">
                  <div class="pcs-ai-studio-heading">
                    <div class="pcs-ai-studio-copy"><strong>${ICONS.sparkles} AI Product Studio</strong><span>Build a polished listing image while keeping the product as the subject.</span></div>
                    <span class="pcs-ai-request-badge">One preview per click</span>
                  </div>
                  <div class="pcs-ai-studio-controls">
                    <label class="pcs-ai-style-label" for="pcsAiProvider"><span>Enhancement provider</span><select id="pcsAiProvider"><option value="photoroom">Photoroom · Product Studio</option><option value="claid">Claid · Catalog Enhance</option><option value="pixelcut">Pixelcut · Product Scenes</option></select></label>
                    <label class="pcs-ai-style-label pcs-ai-scene-choice" for="pcsAiPhotoStyle"><span>Background / scene</span><select id="pcsAiPhotoStyle"><option value="white">Marketplace white</option><option value="warm">Warm cream</option><option value="dark">Dark slate</option><option value="lavender">Soft lavender</option><option value="home">Home & living</option><option value="beauty">Beauty & skincare</option><option value="fashion">Fashion studio</option><option value="jewelry">Jewelry studio</option><option value="tech">Tech desk</option><option value="food">Food tabletop</option><option value="custom">Describe a scene</option></select></label>
                    <label class="pcs-ai-style-label" for="pcsAiLighting"><span>Product lighting</span><select id="pcsAiLighting"><option value="natural">Keep product colors</option><option value="studio">Brighter studio relight</option></select></label>
                    <label class="pcs-ai-style-label" for="pcsAiShadow"><span>Shadow on solid backgrounds</span><select id="pcsAiShadow"><option value="natural">Natural</option><option value="soft">Soft and subtle</option><option value="crisp">Crisp</option><option value="none">No added shadow</option></select></label>
                    <label class="pcs-ai-style-label" for="pcsAiFraming"><span>Image shape</span><select id="pcsAiFraming"><option value="square">Square listing</option><option value="portrait">Portrait 4:5</option></select></label>
                    <label class="pcs-ai-style-label" for="pcsAiScale"><span>Product size in frame</span><select id="pcsAiScale"><option value="tight">Large product</option><option value="balanced" selected>Balanced</option><option value="airy">More breathing room</option></select></label>
                    <label class="pcs-ai-style-label" for="pcsAiUpscale"><span>Low-resolution detail</span><select id="pcsAiUpscale"><option value="off">Standard quality</option><option value="fast">AI upscale 4x - fast (max 1000px)</option><option value="slow">AI upscale 4x - quality (max 512px)</option></select></label>
                  </div>
                  <details class="pcs-ai-shadow-details">
                    <summary>Advanced shadow setup</summary>
                    <div class="pcs-ai-studio-controls pcs-ai-shadow-controls">
                      <label class="pcs-ai-style-label" for="pcsAiShadowSpread"><span>Shadow length</span><select id="pcsAiShadowSpread"><option value="short">Short</option><option value="medium">Medium</option><option value="long">Long</option></select></label>
                      <label class="pcs-ai-style-label" for="pcsAiSubjectPose"><span>Product placement</span><select id="pcsAiSubjectPose"><option value="upright">Standing</option><option value="flatlay">Flat lay</option></select></label>
                      <label class="pcs-ai-style-label" for="pcsAiShadowDirection"><span>Light direction</span><select id="pcsAiShadowDirection"><option value="behind">Behind product</option><option value="behindLeft">Back left</option><option value="behindRight">Back right</option><option value="left">Left side</option><option value="right">Right side</option></select></label>
                    </div>
                  </details>
                  <label class="pcs-ai-scene-prompt" id="pcsAiCustomSceneWrap" for="pcsAiCustomScene" hidden><span>Describe only the background</span><input id="pcsAiCustomScene" type="text" maxlength="180" autocomplete="off" placeholder="Example: pale stone surface beside a sunlit window" /><small>Keep the product clear; the AI changes the scene around it.</small></label>
                  <p class="pcs-ai-studio-hint" id="pcsAiStudioHint" aria-live="polite">AI scene backgrounds include their own natural shadows. Compare the result with your original before publishing.</p>
                  <p class="pcs-ai-studio-hint" id="pcsAiProviderStatus" aria-live="polite">Checking configured image providers…</p>
                  <button type="button" class="pcs-btn-ai-studio" id="pcsBtnAiStudio">Generate one AI preview</button>
                </section>
                <div class="pcs-tool-row">
                  <button type="button" class="pcs-tool-pill-btn" id="pcsBtnToolEnhance">
                    ${ICONS.sparkles} Auto light &amp; color
                  </button>
                  <button type="button" class="pcs-tool-pill-btn" id="pcsBtnToolRemoveBg">
                    Remove background
                  </button>
                  <button type="button" class="pcs-tool-pill-btn" id="pcsBtnToolCenter">
                    Square fit
                  </button>
                </div>

                <details class="pcs-adjustment-panel">
                  <summary>Fine-tune brightness, contrast, and color</summary>
                  <div class="pcs-adjustment-grid">
                    <label class="pcs-adjustment-control" for="pcsBrightness">
                      <span>Brightness <output id="pcsBrightnessValue">100%</output></span>
                      <input id="pcsBrightness" data-pcs-adjustment="brightness" type="range" min="80" max="125" value="100" />
                    </label>
                    <label class="pcs-adjustment-control" for="pcsContrast">
                      <span>Contrast <output id="pcsContrastValue">100%</output></span>
                      <input id="pcsContrast" data-pcs-adjustment="contrast" type="range" min="80" max="125" value="100" />
                    </label>
                    <label class="pcs-adjustment-control" for="pcsSaturation">
                      <span>Color <output id="pcsSaturationValue">100%</output></span>
                      <input id="pcsSaturation" data-pcs-adjustment="saturation" type="range" min="0" max="140" value="100" />
                    </label>
                  </div>
                </details>

                <!-- Studio backdrop choices -->
                <div class="pcs-backdrop-palette" id="pcsPaletteContainer">
                  <span style="font-size:11.5px; color:#94a3b8; font-weight:600; margin-right:4px;">Backdrop:</span>
                  <div class="pcs-palette-chip pcs-selected" data-theme="white" style="background:#ffffff;" title="Pure Studio White"></div>
                  <div class="pcs-palette-chip" data-theme="dark" style="background:#1e293b;" title="Dark Onyx"></div>
                  <div class="pcs-palette-chip" data-theme="sand" style="background:#f8fafc;" title="Warm Sand"></div>
                  <div class="pcs-palette-chip" data-theme="blue" style="background:#f1f5f9;" title="Glacier Ice"></div>
                  <div class="pcs-palette-chip" data-theme="transparent" style="background:repeating-conic-gradient(#cbd5e1 0% 25%, #ffffff 0% 50%) 50%/10px 10px;" title="Transparent Cutout"></div>
                </div>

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
      const aiProviderSelect = document.getElementById('pcsAiProvider');
      if (aiProviderSelect) aiProviderSelect.onchange = () => this.syncAiStudioControls();
      const aiStyleSelect = document.getElementById('pcsAiPhotoStyle');
      if (aiStyleSelect) aiStyleSelect.onchange = () => this.syncAiStudioControls();
      const aiLightingSelect = document.getElementById('pcsAiLighting');
      if (aiLightingSelect) aiLightingSelect.onchange = () => this.syncAiStudioControls();
      ['pcsAiShadow', 'pcsAiUpscale', 'pcsAiShadowSpread', 'pcsAiSubjectPose', 'pcsAiShadowDirection'].forEach((id) => {
        const control = document.getElementById(id);
        if (control) control.onchange = () => this.syncAiStudioControls();
      });
      this.syncAiStudioControls();
      this.loadAiProviderAvailability();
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
      const upscaleSelect = document.getElementById('pcsAiUpscale');
      if (upscaleSelect) upscaleSelect.value = 'off';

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
      this.syncAiStudioControls();

      reviewStage.classList.add('pcs-active');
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

    async loadAiProviderAvailability() {
      const status = document.getElementById('pcsAiProviderStatus');
      const select = document.getElementById('pcsAiProvider');
      if (!select || !window.MM_API?.imageProviders) {
        if (status) status.textContent = 'Provider status is unavailable. Add provider keys in the Render service environment.';
        return;
      }
      try {
        const result = await window.MM_API.imageProviders();
        const providers = result?.providers || {};
        this.imageProviderAvailability = providers;
        const names = {
          photoroom: 'Photoroom · Product Studio',
          claid: 'Claid · Catalog Enhance',
          pixelcut: 'Pixelcut · Product Scenes'
        };
        Array.from(select.options).forEach((option) => {
          const ready = Boolean(providers[option.value]);
          option.disabled = !ready;
          option.textContent = ready ? names[option.value] : `${names[option.value]} · API key needed`;
        });
        if (select.selectedOptions[0]?.disabled) {
          const available = Array.from(select.options).find((option) => !option.disabled);
          if (available) select.value = available.value;
        }
        const activeNames = Object.keys(names).filter((name) => providers[name]);
        if (status) {
          status.textContent = activeNames.length
            ? `Ready: ${activeNames.map((name) => names[name].split(' · ')[0]).join(', ')}. API calls can incur provider charges.`
            : 'No AI photo API key is configured. Add PHOTOROOM_API_KEY, CLAID_API_KEY, or PIXELCUT_API_KEY in Render.';
        }
        this.syncAiStudioControls();
      } catch {
        if (status) status.textContent = 'Could not check provider setup. The original photo stays unchanged until you request an enhancement.';
      }
    }

    syncAiStudioControls() {
      const provider = document.getElementById('pcsAiProvider')?.value || 'photoroom';
      const style = document.getElementById('pcsAiPhotoStyle')?.value || 'white';
      const isScene = ['home', 'beauty', 'fashion', 'jewelry', 'tech', 'food', 'custom'].includes(style);
      const customScene = document.getElementById('pcsAiCustomSceneWrap');
      const shadow = document.getElementById('pcsAiShadow');
      const shadowDetails = document.querySelector('.pcs-ai-shadow-details');
      const shadowControls = ['pcsAiShadowSpread', 'pcsAiSubjectPose', 'pcsAiShadowDirection']
        .map((id) => document.getElementById(id)).filter(Boolean);
      const upscale = document.getElementById('pcsAiUpscale');
      const width = Number(this.capturedDimensions?.width || 0);
      const height = Number(this.capturedDimensions?.height || 0);
      const pixelCount = width * height;
      let fastAllowed = width > 0 && height > 0 && width <= 1000 && height <= 1000 && pixelCount <= 1000000;
      let slowAllowed = width > 0 && height > 0 && width <= 512 && height <= 512 && pixelCount <= 262144;
      const fastScaleOption = upscale?.querySelector('option[value="fast"]');
      const slowScaleOption = upscale?.querySelector('option[value="slow"]');
      if (provider === 'pixelcut') {
        fastAllowed = width >= 64 && height >= 64;
        slowAllowed = fastAllowed;
        if (fastScaleOption) fastScaleOption.textContent = 'AI upscale 2x';
        if (slowScaleOption) slowScaleOption.textContent = 'AI upscale 4x';
      } else if (provider === 'claid') {
        fastAllowed = width > 0 && height > 0 && width <= 3000 && height <= 3000;
        slowAllowed = width > 0 && height > 0 && width <= 1500 && height <= 1500;
        if (fastScaleOption) fastScaleOption.textContent = 'AI upscale 2x · Smart Resize';
        if (slowScaleOption) slowScaleOption.textContent = 'AI upscale 4x · Smart Enhance';
      } else {
        if (fastScaleOption) fastScaleOption.textContent = 'AI upscale 4x - fast (max 1000px)';
        if (slowScaleOption) slowScaleOption.textContent = 'AI upscale 4x - quality (max 512px)';
      }
      const hint = document.getElementById('pcsAiStudioHint');
      if (customScene) customScene.hidden = style !== 'custom';
      if (shadow) shadow.disabled = isScene || provider === 'pixelcut';
      const noShadow = shadow?.value === 'none';
      if (shadowDetails) shadowDetails.classList.toggle('pcs-disabled-control', isScene || noShadow || provider === 'pixelcut');
      shadowControls.forEach((control) => { control.disabled = isScene || noShadow || provider === 'pixelcut'; });
      if (upscale) {
        const fastOption = fastScaleOption;
        const slowOption = slowScaleOption;
        if (fastOption) fastOption.disabled = !fastAllowed;
        if (slowOption) slowOption.disabled = !slowAllowed;
        if ((upscale.value === 'fast' && !fastAllowed) || (upscale.value === 'slow' && !slowAllowed)) upscale.value = 'off';
      }
      const upscaleEnabled = ['fast', 'slow'].includes(upscale?.value);
      const framing = document.getElementById('pcsAiFraming');
      if (provider === 'pixelcut' && framing?.value !== 'square') framing.value = 'square';
      if (framing) framing.disabled = upscaleEnabled || provider === 'pixelcut';
      if (hint) {
        const lighting = document.getElementById('pcsAiLighting')?.value || 'natural';
        const lightingNote = provider === 'claid'
          ? ' Claid applies a light color and sharpness pass; inspect exact product color.'
          : lighting === 'studio' && provider === 'photoroom'
            ? ' Studio relighting can shift product colors; verify the exact shade.'
            : '';
        const upscaleNote = upscaleEnabled
          ? ` ${provider === 'pixelcut' ? (upscale.value === 'slow' ? '4x' : '2x') : provider === 'claid' ? (upscale.value === 'slow' ? '4x' : '2x') : '4x'} AI upscaling reconstructs detail; inspect labels and logos before publishing.`
          : !fastAllowed
            ? ` AI upscale is unavailable for this image size (${width} x ${height}).`
            : !slowAllowed
              ? ' The selected provider limits high-quality upscaling for this source image.'
              : '';
        const providerNote = provider === 'claid'
          ? ' Claid lifestyle scenes use a cutout followed by scene generation and may consume credits for both steps.'
          : provider === 'pixelcut'
            ? ' Pixelcut scene generation returns a square image; it includes its own lighting and shadow.'
            : '';
        const baseHint = style === 'custom'
          ? 'Describe only the background. The product is isolated and kept as the foreground subject.' + lightingNote
          : isScene
            ? 'AI scene backgrounds include their own natural shadows. Compare the result with your original before publishing.' + lightingNote
            : 'Choose a shadow and framing for a clean catalog image. Product colors stay protected by default.' + lightingNote;
        hint.textContent = baseHint + providerNote + upscaleNote;
      }
    }

    async applyAiStudio() {
      const button = document.getElementById('pcsBtnAiStudio');
      const mainImg = document.getElementById('pcsReviewMainImg');
      if (!this.capturedRawDataUrl || this.isProcessingBackground) return;
      if (!window.MM_API?.processProductImage) {
        this.toast('AI Product Studio is unavailable while the store service is offline.');
        return;
      }

      const style = document.getElementById('pcsAiPhotoStyle')?.value || 'white';
      const provider = document.getElementById('pcsAiProvider')?.value || 'photoroom';
      const scenePrompt = document.getElementById('pcsAiCustomScene')?.value?.trim() || '';
      const upscale = document.getElementById('pcsAiUpscale')?.value || 'off';
      const inputWidth = Number(this.capturedDimensions?.width || 0);
      const inputHeight = Number(this.capturedDimensions?.height || 0);
      if (style === 'custom' && scenePrompt.length < 8) {
        this.toast('Describe the background in at least 8 characters.');
        document.getElementById('pcsAiCustomScene')?.focus();
        return;
      }

      this.isProcessingBackground = true;
      const originalButtonText = button?.textContent;
      if (button) {
        button.disabled = true;
        button.textContent = 'Creating AI photo…';
      }
      try {
        const result = await window.MM_API.processProductImage({
          store_id: this.options.storeId,
          data_url: this.capturedRawDataUrl,
          action: 'ai_studio',
          provider,
          style,
          scene_prompt: scenePrompt,
          lighting: document.getElementById('pcsAiLighting')?.value || 'natural',
          shadow: document.getElementById('pcsAiShadow')?.value || 'natural',
          shadow_spread: document.getElementById('pcsAiShadowSpread')?.value || 'short',
          subject_pose: document.getElementById('pcsAiSubjectPose')?.value || 'upright',
          shadow_direction: document.getElementById('pcsAiShadowDirection')?.value || 'behind',
          framing: document.getElementById('pcsAiFraming')?.value || 'square',
          scale: document.getElementById('pcsAiScale')?.value || 'balanced',
          upscale
        });
        if (!result?.data_url || !['photoroom-ai-studio', 'claid-ai-studio', 'pixelcut-ai-studio'].includes(result.provider)) {
          throw new Error('AI Product Studio did not return an enhanced image. Your original is unchanged.');
        }
        this.aiStudioDataUrl = result.data_url;
        this.backgroundRemovedDataUrl = null;
        this.bgRemoved = false;
        this.enhanceApplied = false;
        this.autoAdjustmentsApplied = false;
        this.adjustments = { brightness: 100, contrast: 100, saturation: 100 };
        this.syncAdjustmentControls();
        this.currentEnhancedDataUrl = result.data_url;
        const enhancedSize = await new Promise((resolve) => {
          const probe = new Image();
          probe.onload = () => resolve({ width: probe.naturalWidth, height: probe.naturalHeight });
          probe.onerror = () => resolve(null);
          probe.src = result.data_url;
        });
        const fallbackUpscaleFactor = provider === 'photoroom' ? 4 : upscale === 'slow' ? 4 : 2;
        this.currentDimensions = enhancedSize || (result.upscaled
          ? { width: inputWidth * fallbackUpscaleFactor, height: inputHeight * fallbackUpscaleFactor }
          : document.getElementById('pcsAiFraming')?.value === 'portrait'
            ? { width: 1200, height: 1500 }
            : { width: 1200, height: 1200 });
        if (mainImg) mainImg.src = result.data_url;
        const beforeImg = document.getElementById('pcsCompareBeforeImg');
        if (beforeImg) beforeImg.src = this.capturedRawDataUrl;
        button?.classList.add('pcs-active');
        const compareBadge = document.querySelector('.pcs-compare-badge-right');
        if (compareBadge) compareBadge.textContent = provider === 'claid' ? 'Claid AI' : provider === 'pixelcut' ? 'Pixelcut AI' : 'Photoroom AI';
        this.syncAiStudioControls();
        this.toast(result.sandbox
          ? `${result.upscaled ? '4x AI photo ready' : 'AI photo ready'}. Sandbox output has a watermark; compare it before publishing.`
          : `${result.upscaled ? 'AI upscaled photo ready' : 'AI photo ready'} with ${provider === 'claid' ? 'Claid' : provider === 'pixelcut' ? 'Pixelcut' : 'Photoroom'}. Check the product details before publishing.`);
      } catch (error) {
        this.toast(error.message || 'AI photo enhancement failed. Your original is unchanged.');
      } finally {
        this.isProcessingBackground = false;
        if (button) {
          button.disabled = false;
          button.textContent = originalButtonText || 'Create AI photo';
        }
      }
    }

    async applyCleanBackground() {
      const btnRemoveBg = document.getElementById('pcsBtnToolRemoveBg');
      if (!this.capturedRawDataUrl || this.isProcessingBackground) return;

      if (this.bgRemoved) {
        this.bgRemoved = false;
        this.backgroundRemovedDataUrl = null;
        if (btnRemoveBg) btnRemoveBg.classList.remove('pcs-active');
        this.renderProcessedCanvas();
        this.toast('Original background restored in the preview.');
        return;
      }

      if (!window.MM_API?.processProductImage) {
        this.toast('Image processing service is unavailable. Try again when the store service is online.');
        return;
      }

      this.isProcessingBackground = true;
      const originalButtonHtml = btnRemoveBg?.innerHTML;
      if (btnRemoveBg) {
        btnRemoveBg.disabled = true;
        btnRemoveBg.textContent = 'Removing background…';
      }
      this.toast('Removing the background. This can take a few seconds.');
      try {
        const provider = document.getElementById('pcsAiProvider')?.value || 'photoroom';
        const result = await window.MM_API.processProductImage({
          store_id: this.options.storeId,
          data_url: this.capturedRawDataUrl,
          remove_bg: true,
          provider
        });
        if (!result?.data_url || !['remove-bg', 'pixelcut-background-removal', 'claid-background-removal'].includes(result.provider)) {
          throw new Error('The configured image provider did not return a processed photo.');
        }
        this.backgroundRemovedDataUrl = result.data_url;
        this.bgRemoved = true;
        if (btnRemoveBg) btnRemoveBg.classList.add('pcs-active');
        this.renderProcessedCanvas();
        this.toast('Background removed. Compare the preview before using it.');
      } catch (error) {
        this.toast(error.message || 'Background removal failed. Your original photo is unchanged.');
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
      else if (theme === 'transparent') box.style.background = 'repeating-conic-gradient(#cbd5e1 0% 25%, #ffffff 0% 50%) 50%/10px 10px';

      this.renderProcessedCanvas();
    }

    renderProcessedCanvas(forceCenter = false) {
      const mainImg = document.getElementById('pcsReviewMainImg');
      const baseSrc = this.backgroundRemovedDataUrl || this.aiStudioDataUrl || this.capturedRawDataUrl;
      if (!baseSrc || !mainImg) return;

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
        }
        // Transparent: no background filled

        // Auto-Center & Fit with 85% occupancy padding
        const maxProductSize = size * 0.88;
        const scale = Math.min(maxProductSize / img.width, maxProductSize / img.height);
        const drawW = Math.round(img.width * scale);
        const drawH = Math.round(img.height * scale);
        const drawX = Math.round((size - drawW) / 2);
        const drawY = Math.round((size - drawH) / 2);

        ctx.filter = `brightness(${this.adjustments.brightness / 100}) contrast(${this.adjustments.contrast / 100}) saturate(${this.adjustments.saturation / 100})`;

        ctx.drawImage(img, drawX, drawY, drawW, drawH);
        ctx.filter = 'none';

        const mime = this.activeBgTheme === 'transparent' ? 'image/png' : 'image/webp';
        const processedUrl = canvas.toDataURL(mime, 0.88);
        this.currentEnhancedDataUrl = processedUrl;
        mainImg.src = processedUrl;
        const beforeWrap = document.getElementById('pcsCompareBeforeWrapper');
        const compareSlider = document.getElementById('pcsCompareSlider');
        if (beforeWrap && compareSlider) {
          const position = Number(compareSlider.value || 50);
          beforeWrap.style.clipPath = `inset(0 ${100 - position}% 0 0)`;
          beforeWrap.style.setProperty('--pcs-compare-position', `${position}%`);
        }
      };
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
        height: this.currentDimensions.height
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

    // ---------- DEVICE FILE UPLOAD PIPELINE ----------
    async handleDeviceFiles(fileList) {
      if (!fileList || !fileList.length) return;

      const allowedMimes = ['image/jpeg', 'image/png', 'image/webp'];
      const maxBytes = 10 * 1024 * 1024; // 10MB limit

      const files = Array.from(fileList);
      const validFiles = [];
      const availableSlots = Math.max(0, this.options.maxImages - this.images.length);

      for (const file of files) {
        if (!allowedMimes.includes(file.type)) {
          this.toast(`⚠️ "${file.name}" rejected. Only JPG, PNG, and WebP are allowed.`);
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
        this.toast(`Could not prepare ${file.name}. Choose another image.`);
        if (this.fileQueue.length) this.openNextFileForReview();
        else this.closeCamera();
      }
    }

    compressImageFile(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Could not read image file'));
        reader.onload = () => {
          const img = new Image();
          img.onerror = () => reject(new Error('Could not decode image'));
          img.onload = () => {
            const maxDim = 1800;
            const scale = Math.min(maxDim / img.width, maxDim / img.height, 1);
            const w = Math.round(img.width * scale);
            const h = Math.round(img.height * scale);

            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, w, h);

            const compressedUrl = canvas.toDataURL('image/webp', 0.86);
            resolve({ url: compressedUrl, width: w, height: h });
          };
          img.src = reader.result;
        };
        reader.readAsDataURL(file);
      });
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
        status: img.status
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
        status: 'ready'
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

          <!-- Desktop drag and drop area -->
          <div class="pcs-dropzone" id="${containerId}-dropzone">
            <div class="pcs-dropzone-icon">${ICONS.upload}</div>
            <div class="pcs-dropzone-text">Drag product images here, or browse files</div>
            <div class="pcs-dropzone-hint">Supports high-res JPG, PNG, WebP (up to 10MB each)</div>
          </div>

          <!-- Thumbnail grid -->
          <div class="pcs-thumbnail-grid" id="${containerId}-grid">
      `;

      this.images.forEach((img, idx) => {
        html += `
          <div class="pcs-thumb-card ${img.isPrimary ? 'pcs-is-primary' : ''}" data-id="${img.id}">
            ${img.isPrimary ? '<div class="pcs-primary-badge">MAIN IMAGE</div>' : ''}
            <img class="pcs-thumb-img" src="${img.url}" alt="Product image ${idx + 1}" />
            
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
      const hiddenFile = document.getElementById('pcsHiddenFileInput');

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
