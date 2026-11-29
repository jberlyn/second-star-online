/**
 * The map header under the playfield: the map's title on the map-header field of sprite 299, 319×16
 * at (139, 426), Arial 12 white with a shadow (`.map-header`). A title that fits there is drawn
 * there, as 1.6 drew it. A longer one (a title may be up to 200 characters; 1.6's were short) gets
 * the whole bar under the playfield frame, centred where the field is centred, and the largest size
 * from 12 down to 9 px that holds it on one line; failing that the largest that holds it on two
 * lines (ending above the chat box); failing that 9 px on three. SSO's own rule: 1.6 cut long titles
 * off.
 */
import { place, type Rect } from "./stage.ts";

/** The field as 1.6 placed it. */
export const HEADER_FIELD: Rect = { x: 139, y: 426, w: 319, h: 16 };
/**
 * The bar under the playfield frame, between its two lower corner orbs (x 12-38 and 562-588) with
 * a 2 px margin, centred on the field's own centre (298.5). Wrapped lines end above the chat box's
 * border (y 447), growing up over the frame's lower edge.
 */
export const HEADER_WIDE = { x: 40, w: 517, bottom: 446 } as const;
export const HEADER_FONT_PX = 12;
export const HEADER_MIN_FONT_PX = 9;
/** The most lines a title takes. */
export const HEADER_MAX_LINES = 3;
/** The 1 px text shadow, beside the glyphs. */
const SHADOW = 1;

/** A text's width in px at a font size, in the header's font. */
export type MeasureText = (text: string, px: number) => number;

export interface HeaderFit {
  box: Rect;
  /** Font size and line height in px; null keeps the field's own (12 on 16). */
  font: { size: number; lineHeight: number } | null;
  lines: number;
}

/** The lines `text` wraps to in `width` px, breaking at spaces, and inside a word too long alone. */
export function wrapLines(text: string, px: number, width: number, measure: MeasureText): string[] {
  const fits = (s: string) => measure(s, px) + SHADOW <= width;
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter((w) => w !== "")) {
    const next = line === "" ? word : `${line} ${word}`;
    if (fits(next)) {
      line = next;
      continue;
    }
    if (line !== "") {
      lines.push(line);
    }
    line = "";
    // A word wider than the bar breaks anywhere (`overflow-wrap: anywhere`).
    for (const ch of word) {
      if (line !== "" && !fits(line + ch)) {
        lines.push(line);
        line = "";
      }
      line += ch;
    }
  }
  if (line !== "") {
    lines.push(line);
  }
  return lines;
}

/** Where and how large the header draws `title`. */
export function fitMapHeader(title: string, measure: MeasureText): HeaderFit {
  if (measure(title, HEADER_FONT_PX) + SHADOW <= HEADER_FIELD.w) {
    return { box: HEADER_FIELD, font: null, lines: 1 };
  }
  const wide = (lines: number, lineHeight: number): Rect => {
    const h = lines === 1 ? HEADER_FIELD.h : lines * lineHeight;
    return {
      x: HEADER_WIDE.x,
      y: Math.min(HEADER_FIELD.y, HEADER_WIDE.bottom - h),
      w: HEADER_WIDE.w,
      h,
    };
  };
  for (let px = HEADER_FONT_PX; px >= HEADER_MIN_FONT_PX; px--) {
    if (measure(title, px) + SHADOW <= HEADER_WIDE.w) {
      return {
        box: wide(1, HEADER_FIELD.h),
        font: { size: px, lineHeight: HEADER_FIELD.h },
        lines: 1,
      };
    }
  }
  for (let px = HEADER_FONT_PX; px >= HEADER_MIN_FONT_PX; px--) {
    if (wrapLines(title, px, HEADER_WIDE.w, measure).length <= 2) {
      const lineHeight = px + 1;
      return { box: wide(2, lineHeight), font: { size: px, lineHeight }, lines: 2 };
    }
  }
  // At the least size on three lines, reaching up over the frame's edge (only a title of very wide
  // letters needs it); anything past them is clipped.
  const px = HEADER_MIN_FONT_PX;
  const lineHeight = px + 1;
  const lines = Math.min(wrapLines(title, px, HEADER_WIDE.w, measure).length, HEADER_MAX_LINES);
  return { box: wide(lines, lineHeight), font: { size: px, lineHeight }, lines };
}

/** Measures in the header's font with a canvas; a rough guess where there is none (tests). */
export function canvasMeasure(): MeasureText {
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = document.createElement("canvas").getContext("2d");
  } catch {
    ctx = null;
  }
  return (text, px) => {
    if (!ctx) {
      return text.length * px * 0.55;
    }
    ctx.font = `${px}px Arial, Helvetica, sans-serif`;
    return ctx.measureText(text).width;
  };
}

/**
 * The text the header shows for `title`: every run of whitespace (tabs, line breaks, no-break and
 * other wide spaces) one plain space, none at the ends, so the browser breaks it where `wrapLines`
 * measured it breaking.
 */
export function headerText(title: string): string {
  return title.replace(/\s+/g, " ").trim();
}

/**
 * Draws `title` on the header `el`, fitted: measured and shown as the same text (`headerText`).
 * `el.dataset.title` keeps the title drawn, so a caller redraws only when it changes.
 */
export function drawMapHeader(el: HTMLElement, title: string, measure: MeasureText): HeaderFit {
  const text = headerText(title);
  el.textContent = text;
  el.dataset.title = title;
  const fit = fitMapHeader(text, measure);
  place(el, fit.box);
  el.style.fontSize = fit.font ? `${fit.font.size}px` : "";
  el.style.lineHeight = fit.font ? `${fit.font.lineHeight}px` : "";
  el.classList.toggle("map-header-wrap", fit.lines > 1);
  return fit;
}
