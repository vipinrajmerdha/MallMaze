# Product image model notice

MallMaze's server-side lightweight background cleanup downloads a pinned U²-NetP ONNX model at first use. It verifies the published byte length and SHA-256 before loading the file.

- Model: U²-Net small (U²-NetP), a salient-object/background-removal model by Xuebin Qin, Zichen Zhang, Chenyang Huang, Masood Dehghan, Osmar Zaiane, and Martin Jagersand.
- Upstream model and weights license: Apache License 2.0, as identified by the [upstream U²-Net repository](https://github.com/xuebinqin/U-2-Net) and the [pinned model card](https://huggingface.co/nfa04/u2netp-onnx).
- Pinned ONNX file: 4,574,861 bytes, SHA-256 `309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8`.
- Paper citation: Xuebin Qin et al., “U2-Net: Going Deeper with Nested U-Structure for Salient Object Detection,” *Pattern Recognition* 106 (2020), 107404.

The `rembg` project license covers its code and does not itself relicense model files. The model card identifies this ONNX file as a byte-for-byte copy of the rembg-hosted U²-NetP artifact and attributes the network and weights to the upstream U²-Net project. Review the linked upstream license and terms before redistributing model files outside MallMaze.
