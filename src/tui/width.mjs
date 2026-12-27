const ANSI_REGEX = /\x1b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\))/g;

export function stripAnsi(text) {
  return String(text ?? "").replace(ANSI_REGEX, "");
}

function isZeroWidthCodePoint(cp) {
  return (
    cp === 0 ||
    cp < 0x20 ||
    (cp >= 0x7f && cp <= 0x9f) ||
    (cp >= 0x0300 && cp <= 0x036f) || // Combining Diacritical Marks
    (cp >= 0x1ab0 && cp <= 0x1aff) ||
    (cp >= 0x1dc0 && cp <= 0x1dff) ||
    (cp >= 0x200b && cp <= 0x200f) || // Zero-width space/joiners/direction marks
    (cp >= 0x202a && cp <= 0x202e) ||
    (cp >= 0x2060 && cp <= 0x206f) ||
    (cp >= 0x20d0 && cp <= 0x20ff) ||
    (cp >= 0xfe00 && cp <= 0xfe0f) || // Variation Selectors
    (cp >= 0xfe20 && cp <= 0xfe2f) ||
    cp === 0xfeff ||
    (cp >= 0xe0100 && cp <= 0xe01ef)
  );
}

function isFullWidthCodePoint(cp) {
  return (
    cp >= 0x1100 &&
    (
      cp <= 0x115f || // Hangul Jamo init. consonants
      cp === 0x2329 ||
      cp === 0x232a ||
      (cp >= 0x2e80 && cp <= 0x303e && cp !== 0x303f) || // CJK Radicals .. CJK Symbols and Punctuation
      (cp >= 0x3040 && cp <= 0xa4cf) || // Hiragana, Katakana, Bopomofo, CJK Unified Ideographs, Yi
      (cp >= 0xac00 && cp <= 0xd7a3) || // Hangul Syllables
      (cp >= 0xf900 && cp <= 0xfaff) || // CJK Compatibility Ideographs
      (cp >= 0xfe10 && cp <= 0xfe19) || // Vertical forms
      (cp >= 0xfe30 && cp <= 0xfe6f) || // CJK Compatibility Forms
      (cp >= 0xff01 && cp <= 0xff60) || // Fullwidth ASCII variants
      (cp >= 0xffe0 && cp <= 0xffe6) || // Fullwidth symbol variants
      (cp >= 0x1f300 && cp <= 0x1f64f) || // Misc Symbols & Pictographs / Emoticons
      (cp >= 0x1f680 && cp <= 0x1f6ff) || // Transport & Map
      (cp >= 0x1f900 && cp <= 0x1f9ff) || // Supplemental Symbols & Pictographs
      (cp >= 0x1fa70 && cp <= 0x1faff) || // Symbols & Pictographs Extended-A
      (cp >= 0x20000 && cp <= 0x2fffd) || // CJK Extension B-F
      (cp >= 0x30000 && cp <= 0x3fffd)    // CJK Extension G+
    )
  );
}

export function charDisplayWidth(codePoint) {
  if (typeof codePoint !== "number" || Number.isNaN(codePoint)) return 0;
  if (isZeroWidthCodePoint(codePoint)) return 0;
  if (isFullWidthCodePoint(codePoint)) return 2;
  return 1;
}

export function displayWidth(text) {
  const plain = stripAnsi(text);
  let width = 0;
  for (const ch of plain) {
    width += charDisplayWidth(ch.codePointAt(0));
  }
  return width;
}

export function truncateToWidth(text, maxCols, ellipsis = "...") {
  const limit = Math.max(0, Math.floor(maxCols));
  if (limit === 0) return "";
  const raw = String(text ?? "");
  if (displayWidth(raw) <= limit) return raw;

  const ellipsisWidth = displayWidth(ellipsis);
  const useEllipsis = ellipsisWidth > 0 && ellipsisWidth < limit;
  const target = useEllipsis ? limit - ellipsisWidth : limit;

  let out = "";
  let col = 0;
  let hasAnsi = false;
  let i = 0;

  while (i < raw.length) {
    if (raw[i] === "\x1b") {
      ANSI_REGEX.lastIndex = i;
      const match = ANSI_REGEX.exec(raw);
      if (match && match.index === i) {
        out += match[0];
        hasAnsi = true;
        i += match[0].length;
        continue;
      }
    }
    const cp = raw.codePointAt(i);
    const ch = String.fromCodePoint(cp);
    const w = charDisplayWidth(cp);
    if (col + w > target) break;
    out += ch;
    col += w;
    i += ch.length;
  }

  if (useEllipsis) out += ellipsis;
  if (hasAnsi) out += "\x1b[0m";
  return out;
}

export function padRight(text, targetCols, fill = " ") {
  const target = Math.max(0, Math.floor(targetCols));
  const raw = String(text ?? "");
  const width = displayWidth(raw);
  if (width >= target) return truncateToWidth(raw, target, "");
  return raw + fill.repeat(target - width);
}

export function padLeft(text, targetCols, fill = " ") {
  const target = Math.max(0, Math.floor(targetCols));
  const raw = String(text ?? "");
  const width = displayWidth(raw);
  if (width >= target) return truncateToWidth(raw, target, "");
  return fill.repeat(target - width) + raw;
}

export function fitLine(text, targetCols, ellipsis = "...") {
  const target = Math.max(0, Math.floor(targetCols));
  const clipped = truncateToWidth(text, target, ellipsis);
  const width = displayWidth(clipped);
  return width < target ? clipped + " ".repeat(target - width) : clipped;
}

export function wrapText(text, maxCols, maxLines = Infinity) {
  const limit = Math.max(1, Math.floor(maxCols));
  const paragraphs = String(text ?? "").replace(/\r\n/g, "\n").split("\n");
  const lines = [];

  for (const para of paragraphs) {
    if (lines.length >= maxLines) break;
    if (!para) {
      lines.push("");
      continue;
    }

    let current = "";
    let currentWidth = 0;
    const chars = Array.from(para);

    for (let i = 0; i < chars.length; i += 1) {
      const ch = chars[i];
      const w = charDisplayWidth(ch.codePointAt(0));

      if (currentWidth + w > limit) {
        // Prefer breaking at the last ASCII space if we're in the middle of an ASCII word.
        const lastSpace = current.lastIndexOf(" ");
        if (w === 1 && ch !== " " && lastSpace > 0 && displayWidth(current.slice(lastSpace + 1)) <= Math.floor(limit * 0.45)) {
          const head = current.slice(0, lastSpace).trimEnd();
          const tail = current.slice(lastSpace + 1);
          lines.push(head);
          if (lines.length >= maxLines) break;
          current = tail + ch;
          currentWidth = displayWidth(current);
        } else {
          lines.push(current.trimEnd());
          if (lines.length >= maxLines) break;
          if (ch === " ") {
            current = "";
            currentWidth = 0;
          } else {
            current = ch;
            currentWidth = w;
          }
        }
      } else {
        current += ch;
        currentWidth += w;
      }
    }

    if (lines.length < maxLines && (current.length > 0 || para.length === 0)) {
      lines.push(current);
    }
  }

  return lines.slice(0, maxLines);
}
