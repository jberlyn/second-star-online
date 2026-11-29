/**
 * The game's name (`bindings.json` `game`): the browser tab's title, the title picture's name and
 * the title screen's credit lines follow the world's content. Classic is pinned unchanged.
 */
import { afterEach, describe, expect, test } from "bun:test";

import type { AssetIndex } from "@secondstaronline/data";
import { classicData } from "@secondstaronline/data/classic";
import { buildContentStore, type ContentData, installContent } from "@secondstaronline/shared";

import { runApp } from "../src/app.ts";
import type { Assets } from "../src/assets.ts";
import type { Connection } from "../src/net.ts";
import { titleScreen } from "../src/ui/screens.ts";

const assets: Assets = {
  index: { version: 1, inputHash: "", atlases: {} as AssetIndex["atlases"], ui: {}, sounds: {} },
  sheets: {},
  loadGroup: async () => {},
  sprite: () => undefined,
  ui: (cast, member) => `/assets/ui/${cast}-${member}.png`,
  hash: null,
  reload: async () => [],
  onReload: () => {},
};

function install(change: (d: ContentData) => void = () => {}) {
  const d = structuredClone(classicData) as ContentData;
  change(d);
  installContent(buildContentStore(d));
}

afterEach(() => {
  install();
  document.body.replaceChildren();
  document.title = "";
});

/** The title screen's picture name and credit lines. */
function title() {
  const s = titleScreen(assets, { load() {}, create() {}, sound() {} });
  const els = s.items.map((i) => i.el);
  const backdrop = els.find((e) => e.classList.contains("title-backdrop"));
  const credits = els
    .flatMap((e) => [...e.querySelectorAll<HTMLElement>(".title-credit")])
    .map((e) => e.textContent);
  return { name: backdrop?.getAttribute("aria-label"), credits };
}

/** The tab's title once the app starts. */
function tabTitle(): string {
  const root = document.createElement("div");
  document.body.append(root);
  const c: Connection = {
    send: () => {},
    close: () => {},
    onMessage: () => {},
    onGone: () => {},
    token: null,
  };
  const app = runApp(root, assets, c);
  const t = document.title;
  app.stop();
  return t;
}

describe("the game's name", () => {
  test("Classic: Second Star Online, crediting 1.6 as before", () => {
    expect(title()).toEqual({
      name: "Second Star Online",
      credits: ["A remake of First Star Online 1.6", "originally by unFun Games"],
    });
    expect(tabTitle()).toBe("Second Star Online");
  });

  test("a world with its own name shows it, with its own credit line", () => {
    install((d) => {
      d.bindings.game = { name: "Moonfall", credits: ["by the Moonfall team"] };
    });
    expect(title()).toEqual({ name: "Moonfall", credits: ["by the Moonfall team"] });
    expect(tabTitle()).toBe("Moonfall");
  });

  test("a named world with no credit lines shows none", () => {
    install((d) => {
      d.bindings.game = { name: "Moonfall" };
    });
    expect(title()).toEqual({ name: "Moonfall", credits: [] });
  });

  test("a world that leaves the name out is the engine's, with no credit lines", () => {
    install((d) => {
      delete d.bindings.game;
    });
    expect(title()).toEqual({ name: "Second Star Online", credits: [] });
    expect(tabTitle()).toBe("Second Star Online");
  });
});
