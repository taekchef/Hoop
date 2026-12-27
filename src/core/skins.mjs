import fs from "node:fs";
import path from "node:path";

const SAFE_SKIN_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const ALLOWED_GLASS_STYLES = new Set(["regular", "clear"]);

function resolveSkinAsset(skinDir, relativePath, expectedExt) {
  if (typeof relativePath !== "string" || !relativePath.trim()) return null;
  if (path.isAbsolute(relativePath) || relativePath.includes("\0")) return null;
  const normalized = path.posix.normalize(relativePath.replaceAll("\\", "/"));
  if (normalized.startsWith("../") || normalized === ".." || normalized.startsWith("/")) return null;
  if (expectedExt && path.posix.extname(normalized) !== expectedExt) return null;
  const absolute = path.resolve(skinDir, normalized);
  if (!absolute.startsWith(skinDir + path.sep)) return null;
  try {
    if (!fs.statSync(absolute).isFile()) return null;
  } catch {
    return null;
  }
  return normalized;
}

function positiveNumber(value, fallback, min, max) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

export function validateSkinManifest(raw, folderName, skinDir) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  if (!SAFE_SKIN_ID.test(id) || id !== folderName) return null;
  const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : "";
  const school = typeof raw.school === "string" && raw.school.trim() ? raw.school.trim() : "";
  if (!name || !school) return null;

  const cssFile = resolveSkinAsset(skinDir, raw.css || "skin.css", ".css");
  if (!cssFile) return null;

  let rendererUrl = null;
  if (raw.renderer !== undefined && raw.renderer !== null && raw.renderer !== "") {
    const rendererFile = resolveSkinAsset(skinDir, raw.renderer, ".js");
    if (!rendererFile) return null;
    rendererUrl = `/skins/${id}/${rendererFile}`;
  }

  const compactSize = {
    width: positiveNumber(raw.compactSize?.width, 264, 180, 520),
    height: positiveNumber(raw.compactSize?.height, 60, 40, 220)
  };
  const expandedWidth = positiveNumber(raw.expandedWidth, 384, 280, 560);

  const nativeGlass = {
    cornerRadius: positiveNumber(raw.nativeGlass?.cornerRadius, 20, 0, 36),
    style: ALLOWED_GLASS_STYLES.has(raw.nativeGlass?.style) ? raw.nativeGlass.style : "regular"
  };

  return {
    id,
    name,
    school,
    summary: typeof raw.summary === "string" ? raw.summary.trim() : "",
    badge: typeof raw.badge === "string" ? raw.badge.trim() : school,
    css: `/skins/${id}/${cssFile}`,
    ...(rendererUrl ? { renderer: rendererUrl } : {}),
    compactSize,
    expandedWidth,
    nativeGlass
  };
}

export function discoverSkins(publicDir) {
  const skinsRoot = path.join(publicDir, "skins");
  let entries = [];
  try {
    entries = fs.readdirSync(skinsRoot, { withFileTypes: true });
  } catch {
    return [];
  }

  const skins = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !SAFE_SKIN_ID.test(entry.name)) continue;
    const skinDir = path.join(skinsRoot, entry.name);
    const manifestPath = path.join(skinDir, "manifest.json");
    try {
      const raw = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      const manifest = validateSkinManifest(raw, entry.name, skinDir);
      if (manifest) skins.push(manifest);
    } catch {
      // Ignore malformed skin manifests so broken plugins never break the server.
    }
  }

  skins.sort((a, b) => {
    if (a.id === "default") return -1;
    if (b.id === "default") return 1;
    return a.id.localeCompare(b.id);
  });
  return skins;
}

export function resolveSkin(skins, requestedId) {
  const list = Array.isArray(skins) ? skins : [];
  const requested = typeof requestedId === "string" ? requestedId.trim() : "";
  if (requested && SAFE_SKIN_ID.test(requested)) {
    const match = list.find((skin) => skin.id === requested);
    if (match) return match;
  }
  return list.find((skin) => skin.id === "default") || list[0] || null;
}
