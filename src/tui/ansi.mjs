export const CTRL = {
  ENTER_ALT: "\x1b[?1049h",
  EXIT_ALT: "\x1b[?1049l",
  HIDE_CURSOR: "\x1b[?25l",
  SHOW_CURSOR: "\x1b[?25h",
  CLEAR_HOME: "\x1b[2J\x1b[H",
  RESET: "\x1b[0m"
};

export const fg = (r, g, b) => `\x1b[38;2;${r};${g};${b}m`;
export const bg = (r, g, b) => `\x1b[48;2;${r};${g};${b}m`;

export const STYLE = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",

  // Neutral dark terminal palette
  text: fg(229, 233, 240),
  textStrong: fg(248, 250, 252),
  muted: fg(139, 148, 158),
  subtle: fg(96, 106, 118),
  border: fg(62, 68, 81),
  borderActive: fg(110, 122, 140),

  // Semantic accents (restrained, high-contrast)
  drift: fg(245, 130, 108),
  driftBg: bg(58, 28, 24),
  fork: fg(235, 192, 92),
  forkBg: bg(56, 45, 22),
  aligned: fg(114, 212, 156),
  alignedBg: bg(22, 50, 36),
  resolved: fg(136, 192, 208),
  info: fg(125, 179, 245),

  // Surfaces
  barBg: bg(24, 27, 34),
  selectedBg: bg(35, 42, 54),
  inputBg: bg(28, 34, 46),

  // Diff syntax
  diffAdd: fg(118, 216, 158),
  diffDel: fg(244, 135, 135),
  diffHunk: fg(122, 184, 245),
  diffMeta: fg(156, 163, 175)
};

export function paint(text, ...codes) {
  if (!codes.length) return String(text ?? "");
  return `${codes.join("")}${text}${STYLE.reset}`;
}
