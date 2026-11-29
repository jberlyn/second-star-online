/**
 * A world's own title picture (`art.json` `screens` `TitleBackdrop`, named in the asset index's
 * `screens`): the title screen covers the stage with it, centred, and shadows its choices and
 * credit lines so they read over it. Classic names none and is pinned unchanged.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import type { AssetIndex } from "@secondstaronline/data";
import { classicData } from "@secondstaronline/data/classic";
import { buildContentStore, type ContentData, installContent } from "@secondstaronline/shared";

import type { Assets } from "../src/assets.ts";
import { CREDITS_BOX, fitCredit, titlePictureUrl, titleScreen } from "../src/ui/screens.ts";

function assets(screens?: Record<string, string>): Assets {
  return {
    index: {
      version: 1,
      inputHash: "",
      atlases: {} as AssetIndex["atlases"],
      ui: {},
      sounds: {},
      ...(screens ? { screens } : {}),
    },
    sheets: {},
    loadGroup: async () => {},
    sprite: () => undefined,
    ui: (cast, member) => `/assets/ui/${cast}-${member}.png`,
    hash: null,
    reload: async () => [],
    onReload: () => {},
  };
}

installContent(buildContentStore(structuredClone(classicData) as ContentData));

/** Images made by the title screen, loaded (or failed) when a test says. */
const images: FakeImage[] = [];
class FakeImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  src = "";
  constructor() {
    images.push(this);
  }
}
const realImage = globalThis.Image;
beforeEach(() => {
  images.length = 0;
  globalThis.Image = FakeImage as unknown as typeof Image;
});
afterEach(() => {
  globalThis.Image = realImage;
  document.body.replaceChildren();
});

function title(a: Assets) {
  const els = titleScreen(a, { load() {}, create() {}, sound() {} }).items.map((i) => i.el);
  const backdrop = els.find((e) => e.classList.contains("title-backdrop")) as HTMLElement;
  const options = els.filter((e) => e.classList.contains("title-option"));
  const credits = els.find((e) => e.classList.contains("title-credits")) as HTMLElement;
  return { backdrop, options, credits };
}

describe("the title picture", () => {
  test("Classic: the engine's backdrop, its choices and credits as before", () => {
    const a = assets();
    expect(titlePictureUrl(a)).toBeNull();
    const { backdrop, options, credits } = title(a);
    expect(backdrop.className).toBe("title-backdrop");
    expect(backdrop.style.backgroundImage).toBe("");
    expect(options.map((o) => o.className)).toEqual([
      "hit title-option load",
      "hit title-option new",
    ]);
    expect(credits.className).toBe("title-credits");
  });

  test("a world's own picture covers the stage, with its choices and credits shadowed", () => {
    const file = `operator/packs/moonfall/screens/${"a".repeat(64)}.png`;
    const a = assets({ titlebackdrop: file });
    expect(titlePictureUrl(a)).toBe(`/assets/${file}`);
    const { backdrop, options, credits } = title(a);
    // The engine's backdrop until the picture has loaded.
    expect(backdrop.className).toBe("title-backdrop");
    expect(images.map((i) => i.src)).toEqual([`/assets/${file}`]);
    images[0]?.onload?.();
    expect(backdrop.classList.contains("title-backdrop-own")).toBe(true);
    expect(backdrop.style.backgroundImage).toContain(`/assets/${file}`);
    for (const o of options) {
      expect(o.classList.contains("title-over-picture")).toBe(true);
    }
    expect(credits.classList.contains("title-over-picture")).toBe(true);
    // The choices still work.
    expect(options.map((o) => o.getAttribute("aria-label") ?? o.textContent)).toEqual([
      "Load Character",
      "New Character",
    ]);
  });

  test("a picture that fails to load leaves the engine's backdrop, unshadowed", () => {
    const a = assets({ titlebackdrop: `operator/screens/${"d".repeat(64)}.png` });
    const { backdrop, options, credits } = title(a);
    images[0]?.onerror?.();
    expect(backdrop.className).toBe("title-backdrop");
    expect(backdrop.style.backgroundImage).toBe("");
    for (const o of [...options, credits]) {
      expect(o.classList.contains("title-over-picture")).toBe(false);
    }
  });

  test("a name that is not its own entry is never a picture", () => {
    expect(titlePictureUrl(assets({}))).toBeNull();
  });
});

describe("the credit lines fit the stage", () => {
  /** A font whose every letter is `w` px wide at 13 px, in proportion at other sizes. */
  const mono = (w: number) => (text: string, px: number) => [...text].length * w * (px / 13);

  test("Classic's lines keep their 13 px, centred on the stage as before", () => {
    const { credits } = title(assets());
    for (const line of credits.querySelectorAll<HTMLElement>(".title-credit")) {
      expect(line.style.fontSize).toBe("");
      expect(line.classList.contains("title-credit-wrap")).toBe(false);
    }
    // The footer is centred where it always was (x 400), only wider.
    expect(CREDITS_BOX.x + CREDITS_BOX.w / 2).toBe(400);
    expect(CREDITS_BOX.x + CREDITS_BOX.w).toBeLessThanOrEqual(800);
  });

  test("a line too wide for the stage gets smaller, and wraps only past the least size", () => {
    const line = "W".repeat(80);
    expect(fitCredit(line, mono(9))).toEqual({ px: null, wrap: false }); // 720 px fits
    expect(fitCredit(line, mono(12))).toEqual({ px: 10, wrap: false }); // 960 px: 10 px fits
    expect(fitCredit(line, mono(20))).toEqual({ px: 8, wrap: true }); // too wide even at 8 px
  });
});
