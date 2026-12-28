# Free product photo processing

MallMaze's product photo studio performs background segmentation and image composition in the browser. Product photos are not sent to an image-processing API, and the feature does not require paid provider credentials or Render CPU time.

## Open-source components

- **BiRefNet-Lite 512 model weights:** MIT. On devices with a WebGPU adapter, the browser uses the fp16 ONNX model from [`studioludens/birefnet-lite-512`](https://huggingface.co/studioludens/birefnet-lite-512), pinned to revision `962e67969ec6acec9c19fab76acee4f5e22e990c`. Its 98,484,532-byte file is checked against SHA-256 `eff9216bb2f9d3f023d9c2b7196845a7485739ab1f231593633e4d2344ffc516` before loading. The 512-pixel browser export returns logits, which MallMaze converts to an alpha matte with sigmoid.
- **U²-NetP fallback weights:** Apache License 2.0. Devices without a usable WebGPU adapter, or that fail to run BiRefNet-Lite, fall back to the 4.6 MB ONNX model from [`nfa04/u2netp-onnx`](https://huggingface.co/nfa04/u2netp-onnx) at a pinned revision. Its expected byte size and SHA-256 are verified before use.
- **ONNX Runtime Web:** MIT. The browser runtime is loaded on demand from the pinned jsDelivr package version `1.31.1`. WebGPU runs the larger high-detail model; WebAssembly runs the small fallback.
- **Image adjustments and composition:** browser Canvas APIs. Exposure/color, framing, solid backdrops, and shadows are applied locally.

BiRefNet-Lite is the preferred cutout model because its browser export is designed for higher-quality edges while reducing the input to 512×512 to fit browser memory. The model card notes that this resolution limits fine detail on large images. A small community benchmark on 200 product images found the full BiRefNet general model had the strongest masks but needed about 8 GB of RAM, which is too heavy as a default for shoppers' phones. MallMaze uses the browser-ready Lite export on WebGPU and keeps U²-NetP as a small compatibility fallback. The fallback can be less precise on busy backgrounds, transparent products, and low-contrast edges. Store owners should inspect the preview before saving. The studio creates catalog backgrounds and does not invent lifestyle scenes or upscale detail.

## First-time seller photo flow

The camera studio gives sellers a short, practical path instead of requiring photo-editing knowledge:

1. Start with a phone, a clean product, and window light. The capture guide recommends a plain background and steady framing, and reminds sellers to fit the full item in the square.
2. Follow a suggested gallery sequence: full product, side or back, a close-up detail, then an in-use or size view. Extra images are welcome; these are prompts, not required steps.
3. Use one tap to make a clean square preview. MallMaze picks BiRefNet-Lite on browsers with WebGPU and falls back to U²-NetP if the device cannot run it. The seller can compare the original and edited image before adding it to the product gallery.
4. Keep advanced background, shadow, framing, and color controls optional and collapsed by default.

This flow follows Shopify's beginner guidance that a smartphone, window light, and a simple white background can be enough to create product images at home. Consistent image aspect ratios also help product images line up in a gallery. MallMaze uses these practical ideas while keeping photo cleanup in the browser and letting the seller review the result.

## Upstream references

- U²-Net source and license: <https://github.com/xuebinqin/U-2-Net>
- U²-Net model-weight license confirmation: <https://github.com/xuebinqin/U-2-Net/issues/208>
- ONNX model card and file provenance: <https://huggingface.co/nfa04/u2netp-onnx>
- BiRefNet-Lite 512 model card, browser constraints, and MIT license: <https://huggingface.co/studioludens/birefnet-lite-512>
- BiRefNet research paper: <https://arxiv.org/abs/2401.03407>
- Community benchmark on 200 product photos: <https://github.com/alicemuzum/background_removal_benchmark>
- ONNX Runtime Web license and deployment documentation: <https://github.com/microsoft/onnxruntime/blob/main/LICENSE>
- ONNX Runtime WebAssembly CDN configuration: <https://onnxruntime.ai/docs/tutorials/web/env-flags-and-session-options.html>
- Shopify's at-home product photo guidance: <https://help.shopify.com/en/manual/products/product-media/product-photography>
- Shopify's aspect ratio and image crop guidance: <https://help.shopify.com/en/manual/shopify-admin/productivity-tools/media-editor>
