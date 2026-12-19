# Free product photo processing

MallMaze's product photo studio performs background segmentation and image composition in the browser. Product photos are not sent to an image-processing API, and the feature does not require paid provider credentials or Render CPU time.

## Open-source components

- **U²-NetP model weights:** Apache License 2.0. The 4.6 MB ONNX model is served by the public Hugging Face model repository [`nfa04/u2netp-onnx`](https://huggingface.co/nfa04/u2netp-onnx) at a pinned revision. MallMaze checks its expected byte size and SHA-256 before using it. The model card identifies the upstream U²-Net authors, license, and source weights.
- **ONNX Runtime Web:** MIT. The browser runtime is loaded on demand from the pinned jsDelivr package version `1.23.2`.
- **Image adjustments and composition:** browser Canvas APIs. Exposure/color, framing, solid backdrops, and shadows are applied locally.

U²-NetP is a lightweight salient-object model. Its cutout quality can vary with busy backgrounds, transparent products, and low-contrast edges; store owners should inspect the preview before saving. The studio creates catalog backgrounds and does not invent lifestyle scenes or upscale detail.

## First-time seller photo flow

The camera studio gives sellers a short, practical path instead of requiring photo-editing knowledge:

1. Start with a phone, a clean product, and window light. The capture guide recommends a plain background and steady framing, and reminds sellers to fit the full item in the square.
2. Follow a suggested gallery sequence: full product, side or back, a close-up detail, then an in-use or size view. Extra images are welcome; these are prompts, not required steps.
3. Use one tap to make a clean square preview. The seller can compare the original and edited image before adding it to the product gallery.
4. Keep advanced background, shadow, framing, and color controls optional and collapsed by default.

This flow follows Shopify's beginner guidance that a smartphone, window light, and a simple white background can be enough to create product images at home. Consistent image aspect ratios also help product images line up in a gallery. MallMaze uses these practical ideas while keeping photo cleanup in the browser and letting the seller review the result.

## Upstream references

- U²-Net source and license: <https://github.com/xuebinqin/U-2-Net>
- U²-Net model-weight license confirmation: <https://github.com/xuebinqin/U-2-Net/issues/208>
- ONNX model card and file provenance: <https://huggingface.co/nfa04/u2netp-onnx>
- ONNX Runtime Web license and deployment documentation: <https://github.com/microsoft/onnxruntime/blob/main/LICENSE>
- ONNX Runtime WebAssembly CDN configuration: <https://onnxruntime.ai/docs/tutorials/web/env-flags-and-session-options.html>
- Shopify's at-home product photo guidance: <https://help.shopify.com/en/manual/products/product-media/product-photography>
- Shopify's aspect ratio and image crop guidance: <https://help.shopify.com/en/manual/shopify-admin/productivity-tools/media-editor>
