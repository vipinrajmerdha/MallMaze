// Standards-compliant client-side QR Code generator (ISO/IEC 18004, Model 2).
// Offline-safe, zero dependencies. Supports Versions 1-10, UTF-8 byte mode, EC Level M,
// alignment patterns, multi-block Reed-Solomon interleaving, 8-mask selection, and 4-module quiet zone.
// Exposes: window.MM_QR = { draw(canvasEl, text, size), downloadPng(canvas, filename, storeName), printQr(store) }
(function () {
  if (window.MM_QR && window.MM_QR.__iso) return;

  const EC_LEVEL_M = 0; // format indicator bits = 00

  // Galois field GF(256) with primitive polynomial 0x11d
  const EXP = new Array(256);
  const LOG = new Array(256);
  for (let i = 0; i < 8; i++) EXP[i] = 1 << i;
  for (let i = 8; i < 256; i++) {
    EXP[i] = EXP[i - 4] ^ EXP[i - 5] ^ EXP[i - 6] ^ EXP[i - 8];
  }
  for (let i = 0; i < 255; i++) LOG[EXP[i]] = i;

  function gexp(n) {
    while (n < 0) n += 255;
    while (n >= 256) n -= 255;
    return EXP[n];
  }
  function glog(n) {
    if (n < 1) throw new Error("glog");
    return LOG[n];
  }

  function polyMultiply(a, b) {
    const out = new Array(a.length + b.length - 1).fill(0);
    for (let i = 0; i < a.length; i++) {
      for (let j = 0; j < b.length; j++) {
        if (a[i] !== 0 && b[j] !== 0) {
          out[i + j] ^= gexp(glog(a[i]) + glog(b[j]));
        }
      }
    }
    return out;
  }

  function polyRemainder(dividend, divisor) {
    const res = dividend.slice();
    for (let i = 0; i <= res.length - divisor.length; i++) {
      const coef = res[i];
      if (coef !== 0) {
        const logCoef = glog(coef);
        for (let j = 1; j < divisor.length; j++) {
          if (divisor[j] !== 0) {
            res[i + j] ^= gexp(glog(divisor[j]) + logCoef);
          }
        }
      }
    }
    return res.slice(res.length - divisor.length + 1);
  }

  function rsGeneratorPoly(ecCount) {
    let p = [1];
    for (let i = 0; i < ecCount; i++) {
      p = polyMultiply(p, [1, gexp(i)]);
    }
    return p;
  }

  // ISO/IEC 18004 EC Level M block definitions for versions 1-10:
  // Each entry: array of [blockCount, totalCodewordsPerBlock, dataCodewordsPerBlock]
  const RS_BLOCKS_M = {
    1:  [[1, 26, 16]],
    2:  [[1, 44, 28]],
    3:  [[1, 70, 44]],
    4:  [[2, 50, 32]],
    5:  [[2, 67, 43]],
    6:  [[4, 43, 27]],
    7:  [[4, 49, 31]],
    8:  [[2, 60, 38], [2, 61, 39]],
    9:  [[3, 58, 36], [2, 59, 37]],
    10: [[4, 69, 43], [1, 70, 44]]
  };

  // Alignment pattern center coordinates (ISO/IEC 18004 Table E.1) for versions 1-10
  const ALIGNMENT_POS = {
    1:  [],
    2:  [6, 18],
    3:  [6, 22],
    4:  [6, 26],
    5:  [6, 30],
    6:  [6, 34],
    7:  [6, 22, 38],
    8:  [6, 24, 42],
    9:  [6, 26, 46],
    10: [6, 28, 50]
  };

  function toUtf8Bytes(str) {
    const s = String(str || "");
    if (typeof TextEncoder !== "undefined") {
      return Array.from(new TextEncoder().encode(s));
    }
    const bytes = [];
    for (let i = 0; i < s.length; i++) {
      let c = s.charCodeAt(i);
      if (c < 0x80) bytes.push(c);
      else if (c < 0x800) {
        bytes.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
        const next = s.charCodeAt(++i);
        c = 0x10000 + (((c & 0x3ff) << 10) | (next & 0x3ff));
        bytes.push(
          0xf0 | (c >> 18),
          0x80 | ((c >> 12) & 0x3f),
          0x80 | ((c >> 6) & 0x3f),
          0x80 | (c & 0x3f)
        );
      } else {
        bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      }
    }
    return bytes;
  }

  function dataCapacityBytes(version) {
    const blocks = RS_BLOCKS_M[version];
    let totalData = 0;
    for (const [count, , dataCount] of blocks) totalData += count * dataCount;
    const lenBits = version < 10 ? 8 : 16;
    return Math.floor((totalData * 8 - 4 - lenBits) / 8);
  }

  function pickVersion(byteLength) {
    for (let v = 1; v <= 10; v++) {
      if (byteLength <= dataCapacityBytes(v)) return v;
    }
    return 10;
  }

  function bchDigit(data) {
    let d = 0;
    while (data !== 0) { d++; data >>>= 1; }
    return d;
  }

  function bchTypeInfo(ecLevel, maskPattern) {
    const data = (ecLevel << 3) | maskPattern;
    let d = data << 10;
    const g = 0x537; // 10100110111
    while (bchDigit(d) - bchDigit(g) >= 0) {
      d ^= g << (bchDigit(d) - bchDigit(g));
    }
    return ((data << 10) | d) ^ 0x5412; // 101010000010010
  }

  function bchTypeNumber(version) {
    let d = version << 12;
    const g = 0x1f25; // 1111100100101
    while (bchDigit(d) - bchDigit(g) >= 0) {
      d ^= g << (bchDigit(d) - bchDigit(g));
    }
    return (version << 12) | d;
  }

  function BitBuffer() {
    this.buffer = [];
    this.length = 0;
  }
  BitBuffer.prototype.put = function (num, length) {
    for (let i = 0; i < length; i++) {
      this.putBit(((num >>> (length - i - 1)) & 1) === 1);
    }
  };
  BitBuffer.prototype.putBit = function (bit) {
    const idx = Math.floor(this.length / 8);
    if (this.buffer.length <= idx) this.buffer.push(0);
    if (bit) this.buffer[idx] |= 0x80 >>> (this.length % 8);
    this.length++;
  };

  function buildCodewords(version, bytes) {
    const blockSpecs = RS_BLOCKS_M[version];
    const blocks = [];
    let totalData = 0;
    for (const [count, totalCount, dataCount] of blockSpecs) {
      for (let i = 0; i < count; i++) {
        blocks.push({ totalCount, dataCount });
        totalData += dataCount;
      }
    }

    const buf = new BitBuffer();
    const lenBits = version < 10 ? 8 : 16;
    const maxLen = Math.floor((totalData * 8 - 4 - lenBits) / 8);
    const payload = bytes.length > maxLen ? bytes.slice(0, maxLen) : bytes;

    buf.put(4, 4); // byte mode indicator (0100)
    buf.put(payload.length, lenBits);
    for (const b of payload) buf.put(b, 8);

    // Terminator (up to 4 zero bits)
    const totalBits = totalData * 8;
    if (buf.length + 4 <= totalBits) buf.put(0, 4);
    else while (buf.length < totalBits) buf.putBit(false);

    while (buf.length % 8 !== 0) buf.putBit(false);

    // Pad bytes 0xEC, 0x11 alternating
    let padToggle = true;
    while (buf.buffer.length < totalData) {
      buf.buffer.push(padToggle ? 0xec : 0x11);
      padToggle = !padToggle;
    }

    // Split data into blocks & compute RS EC codewords per block
    let offset = 0;
    let maxDataLen = 0;
    let maxEcLen = 0;
    const dcData = [];
    const ecData = [];

    for (const blk of blocks) {
      const dc = buf.buffer.slice(offset, offset + blk.dataCount);
      offset += blk.dataCount;
      const ecLen = blk.totalCount - blk.dataCount;
      const gen = rsGeneratorPoly(ecLen);
      const padded = dc.concat(new Array(ecLen).fill(0));
      const ec = polyRemainder(padded, gen);
      dcData.push(dc);
      ecData.push(ec);
      if (dc.length > maxDataLen) maxDataLen = dc.length;
      if (ec.length > maxEcLen) maxEcLen = ec.length;
    }

    // Interleave data codewords, then EC codewords
    const out = [];
    for (let i = 0; i < maxDataLen; i++) {
      for (let b = 0; b < dcData.length; b++) {
        if (i < dcData[b].length) out.push(dcData[b][i]);
      }
    }
    for (let i = 0; i < maxEcLen; i++) {
      for (let b = 0; b < ecData.length; b++) {
        if (i < ecData[b].length) out.push(ecData[b][i]);
      }
    }
    return out;
  }

  function maskFn(pattern, r, c) {
    switch (pattern) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      case 7: return (((r * c) % 3) + ((r + c) % 2)) % 2 === 0;
      default: return false;
    }
  }

  function buildMatrix(version, data, maskPattern, isTest) {
    const n = version * 4 + 17;
    const m = Array.from({ length: n }, () => new Array(n).fill(null));

    const placeFinder = (row, col) => {
      for (let r = -1; r <= 7; r++) {
        if (row + r < 0 || row + r >= n) continue;
        for (let c = -1; c <= 7; c++) {
          if (col + c < 0 || col + c >= n) continue;
          const border = r === -1 || r === 7 || c === -1 || c === 7;
          const dark = !border && (
            r === 0 || r === 6 || c === 0 || c === 6 ||
            (r >= 2 && r <= 4 && c >= 2 && c <= 4)
          );
          m[row + r][col + c] = dark;
        }
      }
    };

    placeFinder(0, 0);
    placeFinder(0, n - 7);
    placeFinder(n - 7, 0);

    // Alignment patterns
    const pos = ALIGNMENT_POS[version] || [];
    for (let i = 0; i < pos.length; i++) {
      for (let j = 0; j < pos.length; j++) {
        const row = pos[i];
        const col = pos[j];
        if (m[row][col] !== null) continue; // skip finder overlap
        for (let r = -2; r <= 2; r++) {
          for (let c = -2; c <= 2; c++) {
            m[row + r][col + c] =
              r === -2 || r === 2 || c === -2 || c === 2 || (r === 0 && c === 0);
          }
        }
      }
    }

    // Timing patterns
    for (let i = 8; i < n - 8; i++) {
      if (m[i][6] === null) m[i][6] = i % 2 === 0;
      if (m[6][i] === null) m[6][i] = i % 2 === 0;
    }

    // Dark module (always dark at [4*v + 9][8])
    m[n - 8][8] = true;

    // Format info bits
    const formatBits = bchTypeInfo(EC_LEVEL_M, maskPattern);
    for (let i = 0; i < 15; i++) {
      const bit = !isTest && ((formatBits >>> i) & 1) === 1;
      // Vertical strip
      if (i < 6) m[i][8] = bit;
      else if (i < 8) m[i + 1][8] = bit;
      else m[n - 15 + i][8] = bit;
      // Horizontal strip
      if (i < 8) m[8][n - i - 1] = bit;
      else if (i < 9) m[8][15 - i - 1 + 1] = bit;
      else m[8][15 - i - 1] = bit;
    }

    // Version info (versions >= 7)
    if (version >= 7) {
      const vBits = bchTypeNumber(version);
      for (let i = 0; i < 18; i++) {
        const bit = !isTest && ((vBits >>> i) & 1) === 1;
        m[Math.floor(i / 3)][(i % 3) + n - 8 - 3] = bit;
        m[(i % 3) + n - 8 - 3][Math.floor(i / 3)] = bit;
      }
    }

    // Map data codewords in zig-zag columns
    let dir = -1;
    let row = n - 1;
    let bitIdx = 7;
    let byteIdx = 0;

    for (let col = n - 1; col > 0; col -= 2) {
      if (col === 6) col--;
      while (true) {
        for (let c = 0; c < 2; c++) {
          const cc = col - c;
          if (m[row][cc] === null) {
            let dark = false;
            if (byteIdx < data.length) {
              dark = ((data[byteIdx] >>> bitIdx) & 1) === 1;
            }
            m[row][cc] = maskFn(maskPattern, row, cc) ? !dark : dark;
            bitIdx--;
            if (bitIdx === -1) {
              byteIdx++;
              bitIdx = 7;
            }
          }
        }
        row += dir;
        if (row < 0 || row >= n) {
          row -= dir;
          dir = -dir;
          break;
        }
      }
    }
    return m;
  }

  function penaltyScore(m) {
    const n = m.length;
    let lost = 0;

    // Rule 1: 5+ same-color modules in a row or column
    for (let r = 0; r < n; r++) {
      let run = 1;
      for (let c = 1; c < n; c++) {
        if (m[r][c] === m[r][c - 1]) {
          run++;
          if (run === 5) lost += 3;
          else if (run > 5) lost += 1;
        } else run = 1;
      }
    }
    for (let c = 0; c < n; c++) {
      let run = 1;
      for (let r = 1; r < n; r++) {
        if (m[r][c] === m[r - 1][c]) {
          run++;
          if (run === 5) lost += 3;
          else if (run > 5) lost += 1;
        } else run = 1;
      }
    }

    // Rule 2: 2x2 blocks of same color
    for (let r = 0; r < n - 1; r++) {
      for (let c = 0; c < n - 1; c++) {
        const v = m[r][c];
        if (v === m[r][c + 1] && v === m[r + 1][c] && v === m[r + 1][c + 1]) {
          lost += 3;
        }
      }
    }

    // Rule 3: finder-like patterns
    const checkLine = (arr) => {
      for (let i = 0; i <= arr.length - 11; i++) {
        const a = arr[i] && !arr[i + 1] && arr[i + 2] && arr[i + 3] && arr[i + 4] && !arr[i + 5] && arr[i + 6] && !arr[i + 7] && !arr[i + 8] && !arr[i + 9] && !arr[i + 10];
        const b = !arr[i] && !arr[i + 1] && !arr[i + 2] && !arr[i + 3] && arr[i + 4] && !arr[i + 5] && arr[i + 6] && arr[i + 7] && arr[i + 8] && !arr[i + 9] && arr[i + 10];
        if (a || b) lost += 40;
      }
    };
    for (let r = 0; r < n; r++) checkLine(m[r]);
    for (let c = 0; c < n; c++) checkLine(m.map((row) => row[c]));

    // Rule 4: dark module ratio
    let dark = 0;
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (m[r][c]) dark++;
    const pct = (dark * 100) / (n * n);
    lost += Math.floor(Math.abs(pct - 50) / 5) * 10;

    return lost;
  }

  function encodeQr(text) {
    const bytes = toUtf8Bytes(text);
    const version = pickVersion(bytes.length);
    const codewords = buildCodewords(version, bytes);

    let bestMask = 0;
    let minScore = Infinity;
    for (let mask = 0; mask < 8; mask++) {
      const mat = buildMatrix(version, codewords, mask, false);
      const score = penaltyScore(mat);
      if (score < minScore) {
        minScore = score;
        bestMask = mask;
      }
    }
    return buildMatrix(version, codewords, bestMask, false);
  }

  function draw(canvas, text, size) {
    if (!canvas) return;
    const matrix = encodeQr(String(text || ""));
    const modules = matrix.length;
    const quiet = 4; // ISO-required 4-module quiet zone
    const totalModules = modules + quiet * 2;
    const target = Math.max(160, Math.min(480, Number(size || 240)));
    const scale = Math.max(2, Math.floor(target / totalModules));
    const px = totalModules * scale;

    canvas.width = px;
    canvas.height = px;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, px, px);
    ctx.fillStyle = "#000000";
    for (let r = 0; r < modules; r++) {
      for (let c = 0; c < modules; c++) {
        if (matrix[r][c]) {
          ctx.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);
        }
      }
    }
  }

  function downloadPng(canvas, filename, storeName) {
    if (!canvas) return;
    try {
      const exportCanvas = document.createElement("canvas");
      const pad = 40;
      const qrSize = canvas.width;
      exportCanvas.width = qrSize + pad * 2;
      exportCanvas.height = qrSize + pad * 2 + 70;
      const ctx = exportCanvas.getContext("2d");

      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, exportCanvas.width, exportCanvas.height);

      ctx.strokeStyle = "#e2e8f0";
      ctx.lineWidth = 2;
      ctx.strokeRect(10, 10, exportCanvas.width - 20, exportCanvas.height - 20);

      ctx.drawImage(canvas, pad, pad, qrSize, qrSize);

      ctx.fillStyle = "#0f172a";
      ctx.font = "bold 16px 'Poppins', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(storeName || "MallMaze Store", exportCanvas.width / 2, exportCanvas.height - 55);

      ctx.fillStyle = "#64748b";
      ctx.font = "500 12px 'Poppins', sans-serif";
      ctx.fillText("Scan to shop on MallMaze", exportCanvas.width / 2, exportCanvas.height - 32);

      const dataUrl = exportCanvas.toDataURL("image/png");
      const a = document.createElement("a");
      a.href = dataUrl;
      a.download = (filename || "store-qr") + ".png";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch (e) {
      console.error("Error downloading QR:", e);
    }
  }

  function printQr(store) {
    if (!store) return;
    const printWin = window.open("", "_blank");
    if (!printWin) {
      alert("Please allow popups to print your Store QR code.");
      return;
    }

    const origin = (window.location && window.location.origin) || "https://mallmaze-h0nr.onrender.com";
    const slugOrId = store.slug || store.id || "";
    const qrUrl = store.url || `${origin}/store/${encodeURIComponent(slugOrId)}`;

    printWin.document.write(`<!DOCTYPE html>
<html>
<head>
  <title>MallMaze - Store QR: ${String(store.name || "Store").replace(/</g, "&lt;")}</title>
  <style>
    @page { size: A4; margin: 20mm; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      color: #0f172a;
      text-align: center;
      padding: 40px 20px;
      margin: 0;
      background: #ffffff;
    }
    .print-card {
      max-width: 440px;
      margin: 0 auto;
      border: 3px solid #0f172a;
      border-radius: 28px;
      padding: 36px 24px;
    }
    .logo { font-size: 24px; font-weight: 800; letter-spacing: -0.5px; color: #0f172a; margin-bottom: 4px; }
    .badge { display: inline-block; background: #fef08a; color: #854d0e; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; padding: 3px 10px; border-radius: 20px; margin-bottom: 16px; }
    .store-name { font-size: 26px; font-weight: 800; margin: 0 0 6px 0; }
    .store-sub { font-size: 14px; color: #64748b; margin: 0 0 24px 0; }
    .qr-container { background: #ffffff; padding: 12px; display: inline-block; border: 2px solid #e2e8f0; border-radius: 20px; margin-bottom: 20px; }
    canvas { display: block; width: 220px; height: 220px; image-rendering: pixelated; }
    .callout { font-size: 16px; font-weight: 700; color: #0f172a; margin: 0 0 6px 0; }
    .instructions { font-size: 12px; color: #64748b; max-width: 320px; margin: 0 auto 16px auto; line-height: 1.5; }
    .url-text { font-size: 11px; color: #94a3b8; word-break: break-all; }
    @media print { body { padding: 0; } .no-print { display: none; } }
  </style>
</head>
<body>
  <div class="print-card">
    <div class="logo">MallMaze</div>
    <div class="badge">Official Storefront QR</div>
    <h1 class="store-name">${String(store.name || "Store").replace(/</g, "&lt;")}</h1>
    <p class="store-sub">${String(store.category || "Local Retail").replace(/</g, "&lt;")} · ${String(store.city || "Verified Store").replace(/</g, "&lt;")}</p>
    <div class="qr-container"><canvas id="p-qr" width="220" height="220"></canvas></div>
    <p class="callout">Scan to Shop In-Store</p>
    <p class="instructions">Open your phone camera to browse this store's catalog, check prices &amp; start Fast Shopping on MallMaze.</p>
    <p class="url-text">${String(qrUrl).replace(/</g, "&lt;")}</p>
  </div>
  <div class="no-print" style="margin-top: 30px;">
    <button onclick="window.print()" style="padding: 10px 24px; font-weight: bold; background: #0f172a; color: #fff; border: none; border-radius: 10px; cursor: pointer; font-size: 14px;">Print Now</button>
  </div>
</body>
</html>`);
    printWin.document.close();

    setTimeout(() => {
      const pCanvas = printWin.document.getElementById("p-qr");
      if (pCanvas) draw(pCanvas, qrUrl, 280);
    }, 150);
  }

  window.MM_QR = { __iso: true, draw, downloadPng, printQr };
})();
