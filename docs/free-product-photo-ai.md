# Free product photo processing

MallMaze's product photo studio performs background segmentation and image composition in the browser. Product photos are not sent to an image-processing API, and the feature does not require paid provider credentials or Render CPU time.

## Open-source components

- **U²-NetP model weights:** Apache License 2.0. The 4.6 MB ONNX model is served by the public Hugging Face model repository [`nfa04/u2netp-onnx`](https://huggingface.co/nfa04/u2netp-onnx) at a pinned revision. MallMaze checks its expected byte size and SHA-256 before using it. The model card identifies the upstream U²-Net authors, license, and source weights.
- **ONNX Runtime Web:** MIT. The browser runtime is loaded on demand from the pinned jsDelivr package version `1.23.2`.
- **Image adjustments and composition:** browser Canvas APIs. Exposure/color, framing, solid backdrops, and shadows are applied locally.

U²-NetP is a lightweight salient-object model. Its cutout quality can vary with busy backgrounds, transparent products, and low-contrast edges; store owners should inspect the preview before saving. The studio creates catalog backgrounds and does not invent lifestyle scenes or upscale detail.

## Upstream references

- U²-Net source and license: <https://github.com/xuebinqin/U-2-Net>
- U²-Net model-weight license confirmation: <https://github.com/xuebinqin/U-2-Net/issues/208>
- ONNX model card and file provenance: <https://huggingface.co/nfa04/u2netp-onnx>
- ONNX Runtime Web license and deployment documentation: <https://github.com/microsoft/onnxruntime/blob/main/LICENSE>
- ONNX Runtime WebAssembly CDN configuration: <https://onnxruntime.ai/docs/tutorials/web/env-flags-and-session-options.html>
