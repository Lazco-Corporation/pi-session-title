/**
 * How many terminal columns a title takes.
 *
 * A session list is a column grid, and a CJK character fills two of its
 * columns. Counting characters would let a Chinese title run to twice the
 * room it was given.
 */

/**
 * Characters a terminal draws two columns wide.
 *
 * The ranges are the East Asian Wide and Fullwidth blocks of Unicode: CJK,
 * kana, Hangul, and full-width forms. Emoji come from their own property.
 */
const WIDE_CHARACTER =
  /[\u1100-\u115F\u2329\u232A\u2E80-\u303E\u3041-\u33FF\u3400-\u4DBF\u4E00-\u9FFF\uA000-\uA4CF\uA960-\uA97F\uAC00-\uD7A3\uF900-\uFAFF\uFE10-\uFE19\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6\u{16FE0}-\u{16FE4}\u{16FF0}\u{16FF1}\u{17000}-\u{18CD5}\u{18D00}-\u{18D08}\u{1AFF0}-\u{1AFFE}\u{1B000}-\u{1B2FB}\u{20000}-\u{3FFFD}]|\p{Emoji_Presentation}/u;

/** Characters that take no column of their own: combining marks and format characters. */
const ZERO_WIDTH_CHARACTER = /[\p{Mn}\p{Me}\p{Cf}]/u;

const ELLIPSIS = "…";

function characterWidth(character: string): number {
  if (ZERO_WIDTH_CHARACTER.test(character)) return 0;
  return WIDE_CHARACTER.test(character) ? 2 : 1;
}

export function displayWidth(text: string): number {
  let width = 0;
  for (const character of text) width += characterWidth(character);
  return width;
}

/** Cut text to a column limit. A cut text ends with `…`, and the mark is inside the limit. */
export function truncateToWidth(text: string, maxWidth: number): string {
  if (displayWidth(text) <= maxWidth) return text;

  const room = Math.max(0, maxWidth - displayWidth(ELLIPSIS));
  let kept = "";
  let width = 0;
  for (const character of text) {
    const next = width + characterWidth(character);
    if (next > room) break;
    kept += character;
    width = next;
  }
  return `${kept.trimEnd()}${ELLIPSIS}`;
}
