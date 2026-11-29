/**
 * A world's own title picture: the `art` dataset's `screens` row `TitleBackdrop`, carried by a pack
 * (its file in the pack's `files/` folder) or uploaded by an operator. It is served as the file it
 * is, named in the asset index's `screens`, so the title screen has it before login. A world
 * without one (Classic) is served the index it always was, with no `screens` at all.
 */
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { AssetIndex } from "@secondstaronline/data";
import { createRgba, encodePng } from "@secondstaronline/data/art";
import { RELEASE_PACK_DIRS } from "@secondstaronline/data/packs";

import { ArtLibrary } from "../src/content/art.ts";
import { mergePackArt } from "../src/content/served-assets.ts";
import type { ContentActor } from "../src/content/service.ts";
import { type RunningServer, startServer } from "../src/main.ts";
import { memoryArtFiles, sha256 } from "../src/persistence/art-files.ts";
import { manualClock } from "./helpers/manual-clock.ts";

const ADMIN: ContentActor = { accountId: "acc-admin", name: "Admin" };

/** A picture of one colour, `w`×`h`. */
function picture(r: number, w = 32, h = 24): Uint8Array {
  const img = createRgba(w, h);
  for (let i = 0; i < img.data.length; i += 4) {
    img.data.set([r, 30, 60, 255], i);
  }
  return encodePng(img);
}

const NO_ART = { items: [], paperdoll: [], bodies: [], fx: [], tiles: [], sounds: [] };

describe("the title picture", () => {
  const dirs: string[] = [];
  let logSpy: ReturnType<typeof spyOn> | null = null;
  beforeEach(() => {
    logSpy = spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => {
    logSpy?.mockRestore();
    for (const d of dirs.splice(0)) {
      rmSync(d, { recursive: true, force: true });
    }
  });

  const TITLE = picture(200, 1600, 900);

  /** A copy of the Minimal pack whose art rows name a title picture (its file left out: `missing`). */
  function packWithTitle(missing = false): string {
    const dir = mkdtempSync(join(tmpdir(), "sso-title-pack-"));
    dirs.push(dir);
    cpSync(RELEASE_PACK_DIRS.minimal as string, dir, { recursive: true });
    mkdirSync(join(dir, "files", "art"), { recursive: true });
    if (!missing) {
      writeFileSync(join(dir, "files", "art", `${sha256(TITLE)}.png`), TITLE);
    }
    writeFileSync(
      join(dir, "data", "art.json"),
      JSON.stringify({ ...NO_ART, screens: [{ name: "TitleBackdrop", file: sha256(TITLE) }] }),
    );
    const m = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({ ...m, files: "files" }));
    return dir;
  }

  function start(pack?: string): RunningServer {
    const dir = mkdtempSync(join(tmpdir(), "sso-title-world-"));
    dirs.push(dir);
    const clientDir = join(dir, "client");
    mkdirSync(clientDir);
    writeFileSync(join(clientDir, "index.html"), "<!doctype html><title>x</title>");
    const server = startServer({
      dbPath: join(dir, "world.sqlite"),
      port: 0,
      development: false,
      clientDir,
      clock: manualClock(),
      autoTick: false,
      isoNow: () => "2026-11-29T00:00:00.000Z",
      rng: { random: (n) => (n >= 1 ? 1 : 0) },
      onLag: () => {},
      ...(pack
        ? { content: "minimal", releasePacks: { ...RELEASE_PACK_DIRS, minimal: pack } }
        : {}),
    });
    server.db
      .query(
        "INSERT OR IGNORE INTO accounts (id, username, password_hash, role, created_at, updated_at) VALUES (?, ?, 'x', 'administrator', 'now', 'now')",
      )
      .run(ADMIN.accountId, "admin");
    return server;
  }

  const index = async (server: RunningServer): Promise<AssetIndex> =>
    (await (await fetch(new URL("/assets/index.json", server.url))).json()) as AssetIndex;

  const publish = (server: RunningServer) => {
    const r = server.content.publish(ADMIN, server.content.draftRev(), "");
    if (!r.ok) {
      throw new Error(r.error);
    }
  };

  test("Classic has none: its index names no screens, so the engine's picture shows", async () => {
    const server = start();
    try {
      const ix = await index(server);
      expect(ix.screens).toBeUndefined();
      expect(server.content.publishedContent().art.screens).toBeUndefined();
    } finally {
      await server.stop();
    }
  });

  test("a pack's title picture is served as its file, before anyone logs in", async () => {
    const server = start(packWithTitle());
    try {
      const ix = await index(server);
      const file = `operator/packs/minimal/screens/${sha256(TITLE)}.png`;
      expect(ix.screens).toEqual({ titlebackdrop: file });
      const res = await fetch(new URL(`/assets/${file}`, server.url));
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("image/png");
      expect(sha256(new Uint8Array(await res.arrayBuffer()))).toBe(sha256(TITLE));
      // Only the pictures its rows name are served from its layer.
      const other = await fetch(
        new URL(`/assets/operator/packs/minimal/screens/${sha256(picture(1))}.png`, server.url),
      );
      expect(other.status).toBe(404);
    } finally {
      await server.stop();
    }
  });

  test("a pack row whose file is missing is listed and leaves the engine's picture", async () => {
    const server = start(packWithTitle(true));
    try {
      expect((await index(server)).screens).toBeUndefined();
      expect(server.content.problems().content).toContainEqual({
        where: "pack Minimal: art/screens/TitleBackdrop",
        message: expect.stringContaining("its file is missing"),
      });
    } finally {
      await server.stop();
    }
  });

  test("an operator's upload replaces it, and taking the upload out brings the pack's back", async () => {
    const server = start(packWithTitle());
    try {
      const up = server.content.upload(server.content.uploadTicket(ADMIN), "image", picture(90));
      if (!up.body.ok) {
        throw new Error(up.body.error);
      }
      const ref = { dataset: "art" as const, part: "screens", key: "TitleBackdrop" };
      const set = server.content.draftSet(ADMIN, ref, "set", {
        name: "TitleBackdrop",
        file: up.body.file,
      });
      expect(set.ok).toBe(true);
      expect(server.content.check()).toEqual([]);
      publish(server);
      const file = `operator/screens/${up.body.file}.png`;
      expect((await index(server)).screens).toEqual({ titlebackdrop: file });
      const res = await fetch(new URL(`/assets/${file}`, server.url));
      expect(sha256(new Uint8Array(await res.arrayBuffer()))).toBe(up.body.file);

      // Taken out, the pack's own shows again (a pack's rows are its own layer, under uploads).
      expect(server.content.draftSet(ADMIN, ref, "remove", null).ok).toBe(true);
      publish(server);
      expect((await index(server)).screens).toEqual({
        titlebackdrop: `operator/packs/minimal/screens/${sha256(TITLE)}.png`,
      });
    } finally {
      await server.stop();
    }
  });

  test("a screen the engine does not draw is refused", async () => {
    const server = start();
    try {
      const r = server.content.draftSet(
        ADMIN,
        { dataset: "art", part: "screens", key: "LoginBackdrop" },
        "set",
        { name: "LoginBackdrop", file: sha256(TITLE) },
      );
      expect(r.ok).toBe(false);
    } finally {
      await server.stop();
    }
  });
});

describe("merging the title picture", () => {
  const engine = { version: 1, atlases: {}, ui: {}, sounds: {} } as unknown as AssetIndex;
  const layer = (id: string, screens?: Record<string, string>) => ({
    id,
    prefix: `operator/packs/${id}/`,
    art: {
      version: 1 as const,
      inputHash: id,
      atlases: {} as AssetIndex["atlases"],
      sounds: {},
      ...(screens ? { screens } : {}),
    },
  });

  test("a later layer's picture wins", () => {
    const ix = mergePackArt(engine, [
      layer("a", { titlebackdrop: "screens/a.png" }),
      layer("b", { titlebackdrop: "screens/b.png" }),
    ]);
    expect(ix.screens).toEqual({ titlebackdrop: "operator/packs/b/screens/b.png" });
  });

  test("layers with none leave the index without screens", () => {
    expect("screens" in mergePackArt(engine, [layer("a"), layer("b")])).toBe(false);
  });

  test("two rows for the title picture are refused", () => {
    const files = memoryArtFiles();
    const hash = files.put("art", "png", picture(3));
    const problems = new ArtLibrary(files).problems({
      ...NO_ART,
      screens: [
        { name: "TitleBackdrop", file: hash },
        { name: "TitleBackdrop", file: hash },
      ],
    });
    expect(problems.map((p) => p.where)).toEqual(["art/screens/TitleBackdrop"]);
  });
});
