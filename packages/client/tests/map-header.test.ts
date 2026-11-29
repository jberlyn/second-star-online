/**
 * The map header under the playfield: a title that fits the 1.6 field stays exactly as it was; a
 * longer one (up to the 200-character limit) gets the whole bar and a smaller size, and two lines
 * (or, for very wide letters, three) only when one will not do.
 */
import { describe, expect, test } from "bun:test";

import {
  drawMapHeader,
  fitMapHeader,
  HEADER_FIELD,
  HEADER_MIN_FONT_PX,
  HEADER_WIDE,
  headerText,
  type MeasureText,
  wrapLines,
} from "../src/ui/map-header.ts";

/** About Arial's average: half a px per px of size per character; "W" twice as wide. */
const measure: MeasureText = (text, px) =>
  [...text].reduce((w, ch) => w + (ch === "W" ? px : px * 0.5), 0);

describe("the map header", () => {
  test("every Classic title fits the field as 1.6 drew it", () => {
    // Every title in packages/data/content/world.json; the longest has 11 characters.
    for (const t of ["Jail", "Test map", "Brinkston", "Meldein Sea"]) {
      expect(fitMapHeader(t, measure)).toEqual({ box: HEADER_FIELD, font: null, lines: 1 });
    }
  });

  test("a title too long for the field takes the bar at full size when it fits there", () => {
    const t = "Fishing Tutorial - Open your Temporary Storage Chest to get your Fishing Pole.";
    const fit = fitMapHeader(t, measure);
    expect(fit.lines).toBe(1);
    expect(fit.font).toEqual({ size: 12, lineHeight: 16 });
    expect(fit.box).toEqual({ x: HEADER_WIDE.x, y: HEADER_FIELD.y, w: HEADER_WIDE.w, h: 16 });
    // Centred where the field is.
    expect(fit.box.x + fit.box.w / 2).toBe(HEADER_FIELD.x + HEADER_FIELD.w / 2);
  });

  test("longer, it shrinks before it wraps", () => {
    const t = "a".repeat(100);
    const fit = fitMapHeader(t, measure);
    expect(fit.lines).toBe(1);
    expect(fit.font?.size).toBe(10);
  });

  test("a 200-character title wraps to two lines that end above the chat box", () => {
    const t = Array.from({ length: 40 }, () => "word")
      .join(" ")
      .slice(0, 200);
    const fit = fitMapHeader(t, measure);
    expect(fit.lines).toBe(2);
    expect(fit.font?.size).toBeGreaterThanOrEqual(HEADER_MIN_FONT_PX);
    expect(fit.box.y + fit.box.h).toBeLessThanOrEqual(HEADER_WIDE.bottom);
    expect(wrapLines(t, fit.font?.size ?? 0, HEADER_WIDE.w, measure)).toHaveLength(2);
  });

  test("200 of the widest letters take three lines at the least size", () => {
    const fit = fitMapHeader("W".repeat(200), measure);
    expect(fit.font?.size).toBe(HEADER_MIN_FONT_PX);
    expect(fit.lines).toBe(3);
    expect(fit.box.y + fit.box.h).toBeLessThanOrEqual(HEADER_WIDE.bottom);
  });

  test("a word wider than the bar breaks inside", () => {
    expect(wrapLines("abcdef", 10, 16, measure)).toEqual(["abc", "def"]);
  });

  test("drawn: a long title sets its box and size; a short one puts the field back", () => {
    const el = document.createElement("div");
    drawMapHeader(el, "W".repeat(200), measure);
    expect(el.style.left).toBe(`${HEADER_WIDE.x}px`);
    expect(el.style.fontSize).toBe(`${HEADER_MIN_FONT_PX}px`);
    expect(el.classList.contains("map-header-wrap")).toBe(true);
    drawMapHeader(el, "Brinkston", measure);
    expect(el.textContent).toBe("Brinkston");
    expect([el.style.left, el.style.top, el.style.width, el.style.height]).toEqual([
      "139px",
      "426px",
      "319px",
      "16px",
    ]);
    expect(el.style.fontSize).toBe("");
    expect(el.style.lineHeight).toBe("");
    expect(el.classList.contains("map-header-wrap")).toBe(false);
  });

  test("drawn as it was measured: odd whitespace shows as the plain spaces the wrap broke at", () => {
    const words = Array.from({ length: 40 }, (_, i) => `word${i}`);
    // No-break and ideographic spaces, a tab and a line break between the words.
    const odd = ["\u00a0", "\u3000", "\t", "\n"];
    const title = `  ${words.map((w, i) => w + (odd[i % odd.length] ?? " ")).join("")}  `;
    const el = document.createElement("div");
    const fit = drawMapHeader(el, title, measure);
    expect(el.textContent).toBe(words.join(" "));
    expect(el.textContent).toBe(headerText(title));
    expect(fit).toEqual(fitMapHeader(words.join(" "), measure));
    expect(el.dataset.title).toBe(title);
  });
});
