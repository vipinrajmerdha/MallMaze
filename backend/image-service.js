/* eslint-disable no-unused-vars */


const crypto = require("crypto")
const https = require("https")
const http = require("http")
const productImageProcessor = require("./product-image-processor")

/**
 * Supported MIME types and magic byte headers
 */
const MAGIC_SIGNATURES = [
  { mime: "image/jpeg", ext: ".jpg", check: (buf) => buf.length >= 3 && buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF },
  { mime: "image/png", ext: ".png", check: (buf) => buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47 },
  { mime: "image/webp", ext: ".webp", check: (buf) => buf.length >= 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP" }
]

/**
 * Validate image buffer, verify magic signatures, and reject SVG/HTML/executable attacks
 */
function validateImageBuffer(buffer, maxBytes = 10 * 1024 * 1024) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new Error("EMPTY_IMAGE_BUFFER: Image data is empty or invalid.")
  }
  if (buffer.length > maxBytes) {
    throw new Error("IMAGE_TOO_LARGE: Image exceeds the 10MB maximum limit.")
  }

  // Reject SVG, HTML, PHP, Scripts, PDF, EXEs
  const headerStr = buffer.slice(0, 512).toString("utf8").toLowerCase()
  if (headerStr.includes("<svg") || headerStr.includes("<?xml") || headerStr.includes("<html") || headerStr.includes("<!doctype") || headerStr.includes("<script")) {
    throw new Error("INVALID_IMAGE_TYPE: SVG and HTML files are not permitted for security.")
  }
  if (buffer.length >= 4 && buffer.toString("ascii", 0, 4) === "%PDF") {
    throw new Error("INVALID_IMAGE_TYPE: PDF files are not allowed as product images.")
  }
  if (buffer.length >= 2 && buffer[0] === 0x4D && buffer[1] === 0x5A) {
    throw new Error("INVALID_IMAGE_TYPE: Executable files are strictly forbidden.")
  }

  // Find matching magic signature
  const matched = MAGIC_SIGNATURES.find((sig) => sig.check(buffer))
  if (!matched) {
    throw new Error("UNSUPPORTED_IMAGE_FORMAT: Only JPEG, PNG, and WebP product images are supported.")
  }

  return {
    mime: matched.mime,
    ext: matched.ext,
    bytes: buffer.length
  }
}

function getImageDimensions(buffer) {
  if (!Buffer.isBuffer(buffer)) return null
  if (buffer.length >= 24 && buffer[0] === 0x89 && buffer.toString("ascii", 1, 4) === "PNG") {
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
  }

  if (buffer.length >= 4 && buffer[0] === 0xFF && buffer[1] === 0xD8) {
    let offset = 2
    while (offset + 4 < buffer.length) {
      if (buffer[offset] !== 0xFF) { offset++; continue }
      const marker = buffer[offset + 1]
      if (marker === 0xD8 || marker === 0xD9 || (marker >= 0xD0 && marker <= 0xD7)) { offset += 2; continue }
      if (marker === 0xDA || offset + 4 >= buffer.length) break
      const segmentLength = buffer.readUInt16BE(offset + 2)
      if (segmentLength < 2 || offset + 2 + segmentLength > buffer.length) break
      const isStartOfFrame = [0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF].includes(marker)
      if (isStartOfFrame && segmentLength >= 7) {
        return { height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) }
      }
      offset += 2 + segmentLength
    }
    return null
  }

  if (buffer.length >= 30 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") {
    const chunk = buffer.toString("ascii", 12, 16)
    if (chunk === "VP8X") {
      return {
        width: 1 + buffer[24] + (buffer[25] << 8) + (buffer[26] << 16),
        height: 1 + buffer[27] + (buffer[28] << 8) + (buffer[29] << 16)
      }
    }
    if (chunk === "VP8 " && buffer.length >= 30 && buffer[23] === 0x9D && buffer[24] === 0x01 && buffer[25] === 0x2A) {
      return { width: buffer.readUInt16LE(26) & 0x3FFF, height: buffer.readUInt16LE(28) & 0x3FFF }
    }
    if (chunk === "VP8L" && buffer.length >= 25 && buffer[20] === 0x2F) {
      return {
        width: 1 + buffer[21] + ((buffer[22] & 0x3F) << 8),
        height: 1 + ((buffer[22] >> 6) | (buffer[23] << 2) | ((buffer[24] & 0x0F) << 10))
      }
    }
  }
  return null
}

/**
 * Strips GPS EXIF tags from JPEG images to ensure seller privacy (Section 70)
 */
function stripGpsExif(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return buffer
  // If not JPEG, return as-is
  if (buffer[0] !== 0xFF || buffer[1] !== 0xD8) return buffer

  try {
    // Quick EXIF GPS tag removal: Look for APP1 marker (0xFF 0xE1) with "Exif"
    let offset = 2
    while (offset < buffer.length - 4) {
      if (buffer[offset] === 0xFF && buffer[offset + 1] === 0xE1) {
        const segLen = buffer.readUInt16BE(offset + 2)
        const exifHeader = buffer.slice(offset + 4, offset + 10).toString("ascii")
        if (exifHeader.startsWith("Exif")) {
          // Zero out GPS tag pointer if present inside TIFF header
          const segBuf = buffer.slice(offset, offset + 2 + segLen)
          const gpsIdx = segBuf.indexOf(Buffer.from([0x88, 0x25])) // GPSInfo tag
          if (gpsIdx !== -1) {
            segBuf.fill(0, gpsIdx, Math.min(gpsIdx + 12, segBuf.length))
          }
        }
        offset += 2 + segLen
      } else if (buffer[offset] === 0xFF && (buffer[offset + 1] === 0xDA || buffer[offset + 1] === 0xD9)) {
        break // Start of scan or end of image
      } else if (buffer[offset] === 0xFF && buffer[offset + 1] >= 0xE0 && buffer[offset + 1] <= 0xEF) {
        const segLen = buffer.readUInt16BE(offset + 2)
        offset += 2 + segLen
      } else {
        offset++
      }
    }
  } catch (err) {
    // Gracefully preserve buffer if EXIF parsing encounters corrupt structure
  }
  return buffer
}

/**
 * Abstract Image Processing Provider
 */
class ImageProcessingProvider {
  async removeBackground(buffer, opts = {}) {
    throw new Error("Not implemented")
  }
  async enhanceImage(buffer, opts = {}) {
    throw new Error("Not implemented")
  }
}

/**
 * Built-in Local Processor (Default, zero external API dependency)
 */
class LocalProcessor extends ImageProcessingProvider {
  async removeBackground(buffer, opts = {}) {
    // Local fallback: returns validated buffer with neutral background metadata
    return {
      buffer,
      status: "ready",
      provider: "local-studio",
      appliedBackground: opts.backdrop || "white"
    }
  }

  async enhanceImage(buffer, opts = {}) {
    return {
      buffer,
      status: "ready",
      provider: "local-enhance",
      mode: "natural"
    }
  }
}

class MallMazeLocalCutoutProvider extends ImageProcessingProvider {
  async removeBackground(buffer) {
    const result = await productImageProcessor.removeBackground(buffer)
    return {
      ...result,
      status: "ready",
      provider: "mallmaze-u2netp-wasm"
    }
  }
}

/**
 * Remove.bg External Provider
 */
class RemoveBgProvider extends ImageProcessingProvider {
  constructor(apiKey) {
    super()
    this.apiKey = apiKey
  }

  async removeBackground(buffer, opts = {}) {
    if (!this.apiKey) throw new Error("Remove.bg API key not configured")

    return new Promise((resolve, reject) => {
      const boundary = "----MallMazeBoundary" + crypto.randomBytes(8).toString("hex")
      const mime = opts.mime || "image/jpeg"
      const ext = mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg"
      const backdrop = String(opts.backdrop || "transparent")
      const bgColor = backdrop === "white" ? "ffffff" : /^#?[0-9a-f]{6}$/i.test(backdrop) ? backdrop.replace(/^#/, "") : ""
      const parts = [
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="size"\r\n\r\npreview\r\n`)
      ]
      if (bgColor) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="bg_color"\r\n\r\n${bgColor}\r\n`))
      parts.push(
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="image_file"; filename="product.${ext}"\r\nContent-Type: ${mime}\r\n\r\n`),
        buffer,
        Buffer.from(`\r\n--${boundary}--\r\n`)
      )
      const body = Buffer.concat(parts)

      const req = https.request("https://api.remove.bg/v1.0/removebg", {
        method: "POST",
        headers: {
          "X-Api-Key": this.apiKey,
          "Content-Type": `multipart/form-data; boundary=${boundary}`,
          "Content-Length": body.length
        },
        timeout: 30000
      }, (res) => {
        const chunks = []
        res.on("data", (c) => chunks.push(c))
        res.on("end", () => {
          const resBuf = Buffer.concat(chunks)
          if (res.statusCode >= 200 && res.statusCode < 300) {
            try {
              const image = validateImageBuffer(resBuf)
              resolve({ buffer: resBuf, mime: image.mime, ext: image.ext, status: "ready", provider: "remove-bg" })
            } catch (error) {
              reject(new Error("Image provider returned an unsupported image"))
            }
          } else {
            const error = new Error(`Remove.bg error (${res.statusCode})`)
            error.status = 502
            reject(error)
          }
        })
      })

      req.on("error", reject)
      req.on("timeout", () => {
        req.destroy()
        reject(new Error("Remove.bg request timed out after 30s"))
      })

      req.write(body)
      req.end()
    })
  }
}

const PROVIDER_RESPONSE_LIMIT = 18 * 1024 * 1024

function providerRequestError(statusCode, providerName) {
  const error = new Error(`${providerName} image request failed`)
  error.status = statusCode === 429 ? 429 : 502
  return error
}

function postJsonHttps(url, headers, payload, timeoutMs = 60000) {
  const body = Buffer.from(JSON.stringify(payload))
  return new Promise((resolve, reject) => {
    const req = https.request(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": body.length,
        Accept: "application/json",
        ...headers
      },
      timeout: timeoutMs
    }, (res) => {
      const chunks = []
      let bytes = 0
      res.on("data", (chunk) => {
        bytes += chunk.length
        if (bytes > PROVIDER_RESPONSE_LIMIT) {
          req.destroy(new Error("Image provider response is too large"))
          return
        }
        chunks.push(chunk)
      })
      res.on("end", () => {
        const response = Buffer.concat(chunks)
        let data = null
        try { data = JSON.parse(response.toString("utf8")) } catch {}
        if (res.statusCode < 200 || res.statusCode >= 300) {
          reject(providerRequestError(res.statusCode, "Image provider"))
          return
        }
        if (!data || typeof data !== "object") {
          reject(new Error("Image provider returned an invalid response"))
          return
        }
        resolve(data)
      })
    })
    req.on("error", reject)
    req.on("timeout", () => {
      req.destroy(new Error("Image provider request timed out. The original photo is unchanged."))
    })
    req.end(body)
  })
}

function postMultipartHttps(url, apiKey, imageBuffer, mime, operations, timeoutMs = 60000) {
  const boundary = "----MallMazeImageProvider" + crypto.randomBytes(12).toString("hex")
  const ext = mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg"
  const data = JSON.stringify(operations)
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="product.${ext}"\r\nContent-Type: ${mime}\r\n\r\n`),
    imageBuffer,
    Buffer.from(`\r\n--${boundary}\r\nContent-Disposition: form-data; name="data"\r\nContent-Type: application/json\r\n\r\n${data}\r\n--${boundary}--\r\n`)
  ])
  return new Promise((resolve, reject) => {
    const req = https.request(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": `multipart/form-data; boundary=${boundary}`,
        "Content-Length": body.length,
        Accept: "application/json"
      },
      timeout: timeoutMs
    }, (res) => {
      const chunks = []
      let bytes = 0
      res.on("data", (chunk) => {
        bytes += chunk.length
        if (bytes > PROVIDER_RESPONSE_LIMIT) {
          req.destroy(new Error("Image provider response is too large"))
          return
        }
        chunks.push(chunk)
      })
      res.on("end", () => {
        let data = null
        try { data = JSON.parse(Buffer.concat(chunks).toString("utf8")) } catch {}
        if (res.statusCode < 200 || res.statusCode >= 300) {
          reject(providerRequestError(res.statusCode, "Claid"))
          return
        }
        if (!data || typeof data !== "object") {
          reject(new Error("Claid returned an invalid image response"))
          return
        }
        resolve(data)
      })
    })
    req.on("error", reject)
    req.on("timeout", () => req.destroy(new Error("Claid image request timed out. The original photo is unchanged.")))
    req.end(body)
  })
}

function isAllowedProviderHost(hostname, allowedDomains) {
  const host = String(hostname || "").toLowerCase()
  return allowedDomains.some((domain) => host === domain || host.endsWith(`.${domain}`))
}

function downloadProviderImage(imageUrl, allowedDomains, redirects = 0) {
  let parsed
  try { parsed = new URL(imageUrl) } catch { return Promise.reject(new Error("Image provider returned an invalid image URL")) }
  if (parsed.protocol !== "https:" || !isAllowedProviderHost(parsed.hostname, allowedDomains) || redirects > 3) {
    return Promise.reject(new Error("Image provider returned an unsafe image URL"))
  }
  return new Promise((resolve, reject) => {
    const req = https.get(parsed, { headers: { Accept: "image/png,image/jpeg,image/webp" }, timeout: 30000 }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode)) {
        const location = res.headers.location
        res.resume()
        if (!location) return reject(new Error("Image provider returned an invalid redirect"))
        const nextUrl = new URL(location, parsed).toString()
        return resolve(downloadProviderImage(nextUrl, allowedDomains, redirects + 1))
      }
      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.resume()
        return reject(new Error("Could not download the enhanced image"))
      }
      const chunks = []
      let bytes = 0
      res.on("data", (chunk) => {
        bytes += chunk.length
        if (bytes > 10 * 1024 * 1024) {
          req.destroy(new Error("Enhanced image exceeds the 10MB output limit"))
          return
        }
        chunks.push(chunk)
      })
      res.on("end", () => {
        const buffer = Buffer.concat(chunks)
        try {
          const image = validateImageBuffer(buffer, 10 * 1024 * 1024)
          resolve({ buffer, mime: image.mime, ext: image.ext })
        } catch (error) {
          reject(new Error("Image provider returned an unsupported image"))
        }
      })
    })
    req.on("error", reject)
    req.on("timeout", () => req.destroy(new Error("Enhanced image download timed out")))
  })
}

function parseProviderDataUrl(value) {
  const match = String(value || "").match(/^data:(image\/(?:png|jpeg|webp));base64,([a-z0-9+/=\r\n]+)$/i)
  if (!match) return null
  try {
    const buffer = Buffer.from(match[2], "base64")
    const image = validateImageBuffer(buffer, 10 * 1024 * 1024)
    return { buffer, mime: image.mime, ext: image.ext }
  } catch {
    return null
  }
}

function extractClaidOutputUrl(response) {
  const root = response?.data || response
  const output = Array.isArray(root?.output) ? root.output[0] : root?.output
  const imageUrl = output?.tmp_url || output?.url || root?.tmp_url
  if (!imageUrl) throw new Error("Claid did not return an enhanced image")
  return String(imageUrl)
}

function productScene(style, scenePrompt = "") {
  const solidBackgrounds = {
    white: "#FFFFFF",
    warm: "#F4EBDD",
    dark: "#202633",
    lavender: "#F1EDFA"
  }
  const prompts = {
    lifestyle: "a clean, softly lit neutral product photography studio with warm stone surface and subtle depth",
    home: "a pale oak table in a calm modern home, soft window daylight, neutral decor far behind the product",
    beauty: "a pale travertine vanity, soft diffused daylight, muted cream and beige bathroom details in the distance",
    fashion: "a minimal warm fashion studio with a soft beige backdrop and subtle fabric texture",
    jewelry: "a refined warm ivory display surface with soft controlled highlights and no extra jewelry",
    tech: "a clean light grey desk with a cool soft studio daylight and minimal modern workspace details",
    food: "a warm stone counter with soft natural light and subtle ingredient accents far behind the product"
  }
  const color = solidBackgrounds[String(style)] || ""
  if (color) return { color, prompt: "" }
  if (style === "custom") {
    const custom = String(scenePrompt || "").replace(/[<>\r\n]/g, " ").replace(/\s+/g, " ").trim().slice(0, 180)
    if (custom.length < 8) {
      const error = new Error("Describe a background scene using at least 8 characters")
      error.status = 400
      throw error
    }
    return { color: "", prompt: custom }
  }
  return { color: "", prompt: prompts[String(style)] || prompts.lifestyle }
}

function pixelcutPrompt(style, scenePrompt = "") {
  const scene = productScene(style, scenePrompt)
  const description = scene.color
    ? `a seamless solid background in exact color ${scene.color}, clean studio lighting`
    : scene.prompt
  return `Create a realistic ecommerce product photo. Keep the supplied product as the exact foreground object: preserve its silhouette, materials, colors, packaging, text, labels, logos, and details. Change only the surrounding background to ${description}. Keep the whole product visible, centered, and unobstructed. Do not add objects, duplicate products, text, badges, or watermarks.`
}

class PixelcutProvider extends ImageProcessingProvider {
  constructor(apiKey) {
    super()
    this.apiKey = apiKey
  }

  async call(endpoint, buffer, mime, payload) {
    if (!this.apiKey) {
      const error = new Error("Pixelcut is not configured")
      error.code = "PIXELCUT_NOT_CONFIGURED"
      error.status = 503
      throw error
    }
    const imageData = `data:${mime};base64,${buffer.toString("base64")}`
    const response = await postJsonHttps(`https://api.developer.pixelcut.ai/v1/${endpoint}`, {
      "X-API-KEY": this.apiKey
    }, { ...payload, image: imageData })
    const directImage = parseProviderDataUrl(response.data)
    if (directImage) return { ...directImage, status: "ready" }
    if (response.result_url) {
      const output = await downloadProviderImage(response.result_url, ["pixelcut.app"])
      return { ...output, status: "ready" }
    }
    throw new Error("Pixelcut did not return an enhanced image")
  }

  async removeBackground(buffer, opts = {}) {
    const image = validateImageBuffer(buffer)
    const result = await this.call("remove-background", buffer, image.mime, {
      format: "png",
      crop: false,
      margin: "10%",
      shadow: { enabled: true, opacity: 0.3 }
    })
    return { ...result, provider: "pixelcut-background-removal" }
  }

  async enhanceImage(buffer, opts = {}) {
    const image = validateImageBuffer(buffer)
    const style = String(opts.style || "white")
    const generated = await this.call("generate-background", buffer, image.mime, {
      image_transform: { scale: 1, x_center: 0.5, y_center: 0.5 },
      prompt: pixelcutPrompt(style, opts.scenePrompt),
      negative_prompt: "changed product, changed label, changed logo, incorrect text, altered color, warped shape, cropped product, duplicate product, extra object, watermark"
    })
    const upscaleMode = String(opts.upscaleMode || "")
    if (!upscaleMode) {
      return { ...generated, status: "ready", provider: "pixelcut-ai-studio", upscaled: false }
    }
    const inputDimensions = getImageDimensions(generated.buffer)
    const scale = upscaleMode === "ai.slow" ? 4 : 2
    if (!inputDimensions?.width || !inputDimensions?.height || inputDimensions.width * scale > 6000 || inputDimensions.height * scale > 6000) {
      const error = new Error("Pixelcut upscale supports an output no larger than 6000 x 6000 pixels")
      error.status = 400
      throw error
    }
    const upscaled = await this.call("upscale", generated.buffer, generated.mime, { scale })
    return { ...upscaled, status: "ready", provider: "pixelcut-ai-studio", upscaled: true }
  }
}

class ClaidProvider extends ImageProcessingProvider {
  constructor(apiKey) {
    super()
    this.apiKey = apiKey
  }

  async edit(buffer, mime, operations) {
    if (!this.apiKey) {
      const error = new Error("Claid is not configured")
      error.code = "CLAID_NOT_CONFIGURED"
      error.status = 503
      throw error
    }
    const response = await postMultipartHttps("https://api.claid.ai/v1/image/edit/upload", this.apiKey, buffer, mime, operations)
    const resultUrl = extractClaidOutputUrl(response)
    return { ...(await downloadProviderImage(resultUrl, ["dl.claid.ai", "storage.googleapis.com"])), tmpUrl: resultUrl }
  }

  async createScene(imageUrl, scene, output = {}) {
    const response = await postJsonHttps("https://api.claid.ai/v1/scene/create", {
      Authorization: `Bearer ${this.apiKey}`
    }, {
      object: { image_url: imageUrl, placement_type: "original", scale: 0.8, position: { x: 0.5, y: 0.5 } },
      scene: { ...scene },
      output: { number_of_images: 1, format: "webp", ...output }
    })
    return downloadProviderImage(extractClaidOutputUrl(response), ["dl.claid.ai", "storage.googleapis.com"])
  }

  async removeBackground(buffer, opts = {}) {
    const image = validateImageBuffer(buffer)
    const result = await this.edit(stripGpsExif(buffer), image.mime, {
      operations: {
        background: { remove: { category: "products" }, color: "transparent" }
      },
      output: { format: { type: "png", quality: 92 } }
    })
    return { ...result, status: "ready", provider: "claid-background-removal" }
  }

  async enhanceImage(buffer, opts = {}) {
    const image = validateImageBuffer(buffer)
    const background = productScene(String(opts.style || "white"), opts.scenePrompt)
    const upscaleMode = String(opts.upscaleMode || "")
    const inputDimensions = getImageDimensions(buffer)
    const scaleFactor = upscaleMode === "ai.slow" ? 4 : upscaleMode ? 2 : 1
    if (scaleFactor > 1 && (!inputDimensions?.width || !inputDimensions?.height || inputDimensions.width * scaleFactor > 6000 || inputDimensions.height * scaleFactor > 6000)) {
      const error = new Error("Claid upscale supports an output no larger than 6000 x 6000 pixels")
      error.status = 400
      throw error
    }

    const operations = {
      background: { remove: { category: "products" }, color: "transparent" },
      adjustments: { hdr: 20, sharpness: 10 },
      ...(scaleFactor > 1 ? {
        restorations: { upscale: upscaleMode === "ai.slow" ? "smart_enhance" : "smart_resize" },
        resizing: { width: `${scaleFactor * 100}%`, height: `${scaleFactor * 100}%`, fit: "bounds" }
      } : {})
    }
    let finalImage
    if (background.prompt || opts.shadow !== "none") {
      const cutout = await this.edit(stripGpsExif(buffer), image.mime, {
        operations,
        output: { format: { type: "png", quality: 92 } }
      })
      if (background.prompt) {
      const outputFormat = opts.framing === "portrait" ? "4:5" : "1:1"
        finalImage = await this.createScene(cutout.tmpUrl, {
        model: "v2",
        view: opts.subjectPose === "flatlay" ? "top" : "front",
        prompt: `${background.prompt}. Product photography background only. Preserve the exact product design, colors, labels, and logo. Keep the entire product visible and do not add text, duplicate products, or props touching the product.`,
        negative_prompt: "text, watermark, duplicate product, altered packaging, changed label, changed logo, cropped product",
        aspect_ratio: outputFormat,
        preference: "optimal"
      })
      } else {
        finalImage = await this.createScene(cutout.tmpUrl, {
        effect: "shadows",
        view: opts.subjectPose === "flatlay" ? "top" : "front",
        color: background.color || "#FFFFFF"
      })
      }
    } else {
      finalImage = await this.edit(stripGpsExif(buffer), image.mime, {
        operations: { ...operations, background: { remove: { category: "products" }, color: background.color || "#FFFFFF" } },
        output: { format: { type: "webp", quality: 90 } }
      })
    }

    return {
      ...finalImage,
      status: "ready",
      provider: "claid-ai-studio",
      upscaled: scaleFactor > 1
    }
  }
}

/**
 * Photoroom AI Image Editing provider for product-safe studio photos.
 * Sandbox keys are supported and return watermarked results.
 */
class PhotoRoomProvider extends ImageProcessingProvider {
  constructor(apiKey) {
    super()
    this.apiKey = apiKey
    this.sandbox = apiKey.startsWith("sandbox_")
  }

  async enhanceImage(buffer, opts = {}) {
    if (!this.apiKey) {
      const error = new Error("AI product photo enhancement is not configured")
      error.code = "PHOTOROOM_NOT_CONFIGURED"
      error.status = 503
      throw error
    }

    const validated = validateImageBuffer(buffer)
    const sourceDimensions = getImageDimensions(buffer)
    const style = String(opts.style || "white")
    const backgrounds = {
      white: { color: "FFFFFF" },
      warm: { color: "F4EBDD" },
      dark: { color: "202633" },
      lavender: { color: "F1EDFA" },
      lifestyle: { prompt: "A clean, softly lit neutral product photography studio with a warm stone surface and subtle depth" },
      home: { prompt: "A premium ecommerce product photo on a pale oak table in a calm modern home, soft window daylight, subtle neutral decor in the distant background, clear space around the product" },
      beauty: { prompt: "A premium skincare product photo on a pale travertine vanity, soft diffused daylight, muted cream and beige bathroom details far behind the product, clean uncluttered composition" },
      fashion: { prompt: "A premium apparel product photo in a minimal warm fashion studio, soft beige backdrop, subtle fabric textures and gentle directional light, clean uncluttered composition" },
      jewelry: { prompt: "A premium jewelry product photo on a refined warm ivory display surface, soft controlled highlights, subtle elegant studio details in the distant background, no extra jewelry, uncluttered composition" },
      tech: { prompt: "A premium electronics product photo on a clean light grey desk, cool soft studio daylight, subtle modern workspace details far in the background, minimal uncluttered composition" },
      food: { prompt: "A premium packaged food product photo on a warm stone counter, soft natural light, a few subtle ingredient accents far behind the product, clean appetizing ecommerce composition" },
      custom: { prompt: "custom" }
    }
    const selectedBackground = backgrounds[style]
    if (!selectedBackground) {
      const error = new Error("Choose a valid AI background style")
      error.status = 400
      throw error
    }
    const generatedBackground = Boolean(selectedBackground.prompt) || style === "custom"
    const scenePrompt = style === "custom"
      ? String(opts.scenePrompt || "").replace(/[<>\r\n]/g, " ").replace(/\s+/g, " ").trim().slice(0, 180)
      : selectedBackground.prompt || ""
    if (style === "custom" && scenePrompt.length < 8) {
      const error = new Error("Describe a background scene using at least 8 characters")
      error.status = 400
      throw error
    }
    const backgroundFields = selectedBackground.color
      ? { "background.color": selectedBackground.color }
      : {
          "background.prompt": `A product photography background only: ${scenePrompt}. Keep the existing product unchanged and clearly visible in the foreground. Do not add text, logos, or copies of the product.`,
          "background.expandPrompt.mode": "ai.auto"
        }
    const lighting = opts.lighting === "studio" ? "ai.auto" : "ai.preserve-hue-and-saturation"
    const shadowPresets = {
      natural: { softness: "0.72", intensity: "0.48" },
      soft: { softness: "0.95", intensity: "0.34" },
      crisp: { softness: "0.25", intensity: "0.58" }
    }
    const selectedShadow = shadowPresets[String(opts.shadow || "natural")] || null
    const shadowSpreads = new Set(["short", "medium", "long"])
    const shadowPoses = new Set(["upright", "flatlay"])
    const shadowDirections = new Set(["behind", "behindLeft", "behindRight", "left", "right"])
    const shadowSpread = shadowSpreads.has(String(opts.shadowSpread)) ? String(opts.shadowSpread) : "short"
    const shadowPose = shadowPoses.has(String(opts.subjectPose)) ? String(opts.subjectPose) : "upright"
    const shadowDirection = shadowDirections.has(String(opts.shadowDirection)) ? String(opts.shadowDirection) : "behind"
    const framing = opts.framing === "portrait" ? "portrait" : "square"
    const paddings = { tight: "0.07", balanced: "0.12", airy: "0.2" }
    const padding = paddings[String(opts.scale || "balanced")] || paddings.balanced
    const upscaleMode = ["ai.fast", "ai.slow"].includes(String(opts.upscaleMode)) ? String(opts.upscaleMode) : ""
    if (upscaleMode) {
      const dimensionLimit = upscaleMode === "ai.slow" ? 512 : 1000
      const pixelLimit = upscaleMode === "ai.slow" ? 262144 : 1000000
      const inputWidth = Number(sourceDimensions?.width || 0)
      const inputHeight = Number(sourceDimensions?.height || 0)
      if (!inputWidth || !inputHeight || inputWidth > dimensionLimit || inputHeight > dimensionLimit || inputWidth * inputHeight > pixelLimit) {
        const error = new Error(`AI ${upscaleMode === "ai.slow" ? "quality" : "fast"} upscale requires a source photo no larger than ${dimensionLimit} x ${dimensionLimit} pixels`)
        error.status = 400
        throw error
      }
    }
    const boundary = "----MallMazePhotoRoom" + crypto.randomBytes(12).toString("hex")
    const ext = validated.ext
    const parts = []
    const addField = (name, value) => {
      parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`))
    }

    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="imageFile"; filename="product${ext}"\r\nContent-Type: ${validated.mime}\r\n\r\n`))
    parts.push(stripGpsExif(buffer), Buffer.from("\r\n"))
    addField("removeBackground", "true")
    addField("referenceBox", "originalImage")
    if (!upscaleMode) addField("outputSize", framing === "portrait" ? "1200x1500" : "1200x1200")
    addField("padding", padding)
    addField("lighting.mode", lighting)
    if (upscaleMode) addField("upscale.mode", upscaleMode)
    // AI-generated backgrounds already create scene lighting and shadows.
    // Adding a second AI shadow can make that composition look artificial.
    const hasAiShadow = !generatedBackground && style !== "custom" && selectedShadow
    if (hasAiShadow) {
      addField("shadow.mode", "ai.auto-with-overrides")
      addField("shadow.softnessOverride", selectedShadow.softness)
      addField("shadow.intensityOverride", selectedShadow.intensity)
      addField("shadow.spreadOverride", shadowSpread)
      addField("shadow.directionOverride", shadowDirection)
      addField("shadow.subjectPoseOverride", shadowPose)
    }
    addField("export.format", "webp")
    Object.entries(backgroundFields).forEach(([name, value]) => addField(name, value))
    parts.push(Buffer.from(`--${boundary}--\r\n`))
    const body = Buffer.concat(parts)

    return new Promise((resolve, reject) => {
      const req = https.request("https://image-api.photoroom.com/v2/edit", {
        method: "POST",
        headers: {
          "x-api-key": this.apiKey,
          Accept: "image/png, image/jpeg, image/webp",
          "Content-Type": `multipart/form-data; boundary=${boundary}`,
          "Content-Length": body.length,
          ...(generatedBackground ? { "pr-ai-background-model-version": "background-studio-beta-2025-03-17" } : {}),
          ...(hasAiShadow ? { "pr-ai-shadows-model-version": "2026-04-15" } : {})
        },
        timeout: 60000
      }, (res) => {
        const chunks = []
        res.on("data", (chunk) => chunks.push(chunk))
        res.on("end", () => {
          const output = Buffer.concat(chunks)
          if (res.statusCode >= 200 && res.statusCode < 300) {
            try {
              const image = validateImageBuffer(output)
              resolve({
                buffer: output,
                mime: image.mime,
                ext: image.ext,
                status: "ready",
                provider: "photoroom-ai-studio",
                sandbox: this.sandbox,
                upscaled: Boolean(upscaleMode)
              })
            } catch {
              reject(new Error("AI photo provider returned an unsupported image"))
            }
            return
          }
          const error = new Error(res.statusCode === 429
            ? "AI photo limit reached. Try again later."
            : "AI product photo enhancement could not process this image.")
          error.status = res.statusCode === 429 ? 429 : 502
          reject(error)
        })
      })

      req.on("error", reject)
      req.on("timeout", () => {
        req.destroy()
        reject(new Error("AI photo enhancement timed out. Your original image is unchanged."))
      })
      req.write(body)
      req.end()
    })
  }
}

/**
 * Service Factory / Coordinator
 */
class ImageService {
  constructor() {
    this.localProvider = new LocalProcessor()
    this.mallmazeLocalCutoutProvider = new MallMazeLocalCutoutProvider()
    const apiKey = process.env.BACKGROUND_REMOVAL_API_KEY || process.env.IMAGE_AI_API_KEY || ""
    this.bgProvider = apiKey ? new RemoveBgProvider(apiKey) : this.localProvider
    this.backgroundRemovalConfigured = Boolean(apiKey)
    const photoRoomApiKey = process.env.PHOTOROOM_API_KEY || ""
    this.photoRoomProvider = photoRoomApiKey ? new PhotoRoomProvider(photoRoomApiKey) : null
    const claidApiKey = process.env.CLAID_API_KEY || ""
    this.claidProvider = claidApiKey ? new ClaidProvider(claidApiKey) : null
    const pixelcutApiKey = process.env.PIXELCUT_API_KEY || ""
    this.pixelcutProvider = pixelcutApiKey ? new PixelcutProvider(pixelcutApiKey) : null
  }

  availableProviders() {
    return {
      photoroom: Boolean(this.photoRoomProvider),
      claid: Boolean(this.claidProvider),
      pixelcut: Boolean(this.pixelcutProvider),
      removebg: this.backgroundRemovalConfigured,
      mallmaze_local: true
    }
  }

  async processProductImage(buffer, {
    removeBg = false,
    enhance = false,
    aiStudio = false,
    provider = "photoroom",
    style = "white",
    scenePrompt = "",
    lighting = "natural",
    shadow = "natural",
    shadowSpread = "short",
    subjectPose = "upright",
    shadowDirection = "behind",
    framing = "square",
    scale = "balanced",
    upscaleMode = "",
    backdrop = "white"
  } = {}) {
    // 1. Validate signature & bounds
    const validated = validateImageBuffer(buffer)

    // 2. Strip GPS metadata
    let processedBuf = stripGpsExif(buffer)
    let providerName = "local-adjustments"
    let processedMime = validated.mime
    let processedExt = validated.ext

    // 3. Optional Background Removal
    if (removeBg) {
      let bgResult
      if (provider === "pixelcut") {
        if (!this.pixelcutProvider) {
          const error = new Error("Pixelcut is not configured")
          error.code = "PIXELCUT_NOT_CONFIGURED"
          error.status = 503
          throw error
        }
        bgResult = await this.pixelcutProvider.removeBackground(processedBuf, { backdrop, mime: validated.mime })
      } else if (provider === "claid") {
        if (!this.claidProvider) {
          const error = new Error("Claid is not configured")
          error.code = "CLAID_NOT_CONFIGURED"
          error.status = 503
          throw error
        }
        bgResult = await this.claidProvider.removeBackground(processedBuf, { backdrop, mime: validated.mime })
      } else if (provider === "mallmaze-local" || provider === "mallmaze_local") {
        bgResult = await this.mallmazeLocalCutoutProvider.removeBackground(processedBuf, { backdrop, mime: validated.mime })
      } else if (!this.backgroundRemovalConfigured) {
        const error = new Error("AI background removal is not configured on this server")
        error.code = "IMAGE_AI_NOT_CONFIGURED"
        error.status = 503
        throw error
      } else {
        bgResult = await this.bgProvider.removeBackground(processedBuf, { backdrop, mime: validated.mime })
      }
      processedBuf = bgResult.buffer
      processedMime = bgResult.mime
      processedExt = bgResult.ext
      providerName = bgResult.provider
    }

    // Keep the product as the reference subject while editing its background,
    // color-safe lighting, AI shadow, and optional detail upscale in one call.
    let sandbox = false
    let didUpscale = false
    if (aiStudio) {
      let selectedProvider = String(provider || "photoroom")
      if (!new Set(["photoroom", "claid", "pixelcut"]).has(selectedProvider)) {
        const error = new Error("Choose a supported product photo provider")
        error.status = 400
        throw error
      }
      let providerInstance = selectedProvider === "claid" ? this.claidProvider
        : selectedProvider === "pixelcut" ? this.pixelcutProvider
          : this.photoRoomProvider
      if (!providerInstance) {
        const error = new Error("AI product photo enhancement is not configured")
        error.code = selectedProvider === "claid" ? "CLAID_NOT_CONFIGURED"
          : selectedProvider === "pixelcut" ? "PIXELCUT_NOT_CONFIGURED"
            : "PHOTOROOM_NOT_CONFIGURED"
        error.status = 503
        throw error
      }
      const studioResult = await providerInstance.enhanceImage(processedBuf, {
        mime: processedMime,
        style,
        scenePrompt,
        lighting,
        shadow,
        shadowSpread,
        subjectPose,
        shadowDirection,
        framing,
        scale,
        upscaleMode
      })
      processedBuf = studioResult.buffer
      processedMime = studioResult.mime
      processedExt = studioResult.ext
      providerName = studioResult.provider
      sandbox = studioResult.sandbox
      didUpscale = Boolean(studioResult.upscaled)
    }

    // 4. Optional Enhancement
    if (enhance) {
      const enhanceRes = await this.localProvider.enhanceImage(processedBuf)
      processedBuf = enhanceRes.buffer
    }

    return {
      buffer: processedBuf,
      mime: processedMime,
      ext: processedExt,
      bytes: processedBuf.length,
      provider: providerName,
      sandbox,
      upscaled: didUpscale,
      status: "ready"
    }
  }
}

const defaultImageService = new ImageService()

module.exports = {
  ImageService,
  defaultImageService,
  validateImageBuffer,
  stripGpsExif,
  LocalProcessor,
  MallMazeLocalCutoutProvider,
  RemoveBgProvider,
  PhotoRoomProvider,
  ClaidProvider,
  PixelcutProvider
}
