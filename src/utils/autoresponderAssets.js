const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const ROOT = path.join(__dirname, "..", "..");
const ASSET_DIR = path.join(ROOT, "assets", "autoresponder");
const RELATIVE_PREFIX = "assets/autoresponder/";
const MAX_BYTES = 8 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 15_000;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function detectImageExtension(buffer) {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return ".png";
  }

  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return ".jpg";
  }

  if (buffer.length >= 6) {
    const header = buffer.toString("ascii", 0, 6);

    if (header === "GIF87a" || header === "GIF89a") {
      return ".gif";
    }
  }

  if (
    buffer.length >= 12
    && buffer.toString("ascii", 0, 4) === "RIFF"
    && buffer.toString("ascii", 8, 12) === "WEBP"
  ) {
    return ".webp";
  }

  return null;
}

async function readLimitedBody(response) {
  const reader = response.body?.getReader();

  if (!reader) {
    const buffer = Buffer.from(await response.arrayBuffer());

    if (buffer.length > MAX_BYTES) {
      throw new Error("Image must be 8 MB or smaller");
    }

    return buffer;
  }

  const chunks = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) {
        break;
      }

      total += value.length;

      if (total > MAX_BYTES) {
        throw new Error("Image must be 8 MB or smaller");
      }

      chunks.push(Buffer.from(value));
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock?.();
  }

  return Buffer.concat(chunks, total);
}

async function saveAttachment(attachment) {
  if (attachment.size && attachment.size > MAX_BYTES) {
    throw new Error("Image must be 8 MB or smaller");
  }

  const response = await fetch(attachment.url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });

  if (!response.ok) {
    throw new Error(`Unable to download image (HTTP ${response.status})`);
  }

  const lengthHeader = response.headers.get("content-length");
  const declaredLength = lengthHeader === null ? null : Number(lengthHeader);

  if (declaredLength !== null && Number.isFinite(declaredLength) && declaredLength > MAX_BYTES) {
    throw new Error("Image must be 8 MB or smaller");
  }

  const buffer = await readLimitedBody(response);
  const extension = detectImageExtension(buffer);

  if (!extension) {
    throw new Error("Image must be a PNG, JPG, GIF, or WEBP file");
  }

  fs.mkdirSync(ASSET_DIR, { recursive: true });
  const fileName = `${Date.now()}-${randomUUID()}${extension}`;
  const absolutePath = path.join(ASSET_DIR, fileName);

  try {
    fs.writeFileSync(absolutePath, buffer);
  } catch (error) {
    fs.rmSync(absolutePath, { force: true });
    throw error;
  }

  return `${RELATIVE_PREFIX}${fileName}`;
}

function resolveImagePath(relativePath) {
  const normalized = String(relativePath || "").replace(/\\/g, "/").replace(/^\.\//, "");

  if (!normalized.startsWith(RELATIVE_PREFIX)) {
    return null;
  }

  const absolutePath = path.join(ROOT, ...normalized.split("/"));
  const relativeCheck = path.relative(ASSET_DIR, absolutePath);

  if (!relativeCheck || relativeCheck.startsWith("..") || path.isAbsolute(relativeCheck)) {
    return null;
  }

  try {
    return fs.statSync(absolutePath).isFile() ? absolutePath : null;
  } catch {
    return null;
  }
}

function deleteImage(relativePath) {
  const absolutePath = resolveImagePath(relativePath);

  if (!absolutePath) {
    return false;
  }

  try {
    fs.unlinkSync(absolutePath);
    return true;
  } catch {
    return false;
  }
}

module.exports = {
  ASSET_DIR,
  RELATIVE_PREFIX,
  MAX_BYTES,
  saveAttachment,
  resolveImagePath,
  deleteImage
};
