/**
 * The map header in the running app: a long title is fitted again whenever the game view is built
 * again (back from the Control Panel onto the same map), not only when the title changes.
 */
import { afterEach, expect, test } from "bun:test";

import type { AssetIndex } from "@secondstaronline/data";
import type { ServerMsg } from "@secondstaronline/shared";

import { runApp } from "../src/app.ts";
import type { Assets } from "../src/assets.ts";
import type { Connection } from "../src/net.ts";
import { HEADER_WIDE } from "../src/ui/map-header.ts";
import { SNAPSHOT } from "./helpers/menu-helpers.ts";

const fakeAssets: Assets = {
  index: { version: 1, inputHash: "", atlases: {} as AssetIndex["atlases"], ui: {}, sounds: {} },
  sheets: {},
  loadGroup: async () => {},
  sprite: () => undefined,
  ui: (cast, member) => `/assets/ui/${cast.toLowerCase()}-${member}.png`,
  hash: null,
  reload: async () => [],
  onReload: () => {},
};

afterEach(() => {
  localStorage.clear();
  document.body.replaceChildren();
});

const frames = () => new Promise((r) => setTimeout(r, 60));

test("back from the Control Panel onto the same map, a long title is fitted again", async () => {
  if (SNAPSHOT.t !== "snapshot") {
    throw new Error("not a snapshot");
  }
  const root = document.createElement("div");
  document.body.append(root);
  const c: Connection = {
    send: () => {},
    close: () => {},
    onMessage: () => {},
    onGone: () => {},
    token: null,
  };
  const app = runApp(root, fakeAssets, c);
  const long: ServerMsg = {
    ...SNAPSHOT,
    map: {
      ...SNAPSHOT.map,
      title: "Fishing Tutorial - Open your Temporary Storage Chest to get your Fishing Pole.",
    },
  };
  const header = () => root.querySelector<HTMLElement>(".map-header");
  c.onMessage(long);
  await frames();
  expect(header()?.style.left).toBe(`${HEADER_WIDE.x}px`);
  c.onMessage({ t: "controlPanel" } as ServerMsg);
  c.onMessage({ t: "editor", editing: false });
  c.onMessage(long);
  await frames();
  expect(header()?.style.left).toBe(`${HEADER_WIDE.x}px`);
  expect(header()?.style.width).toBe(`${HEADER_WIDE.w}px`);
  app.stop();
});
