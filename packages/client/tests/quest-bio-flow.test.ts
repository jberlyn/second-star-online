/**
 * Authored quests in the running app: a quest picked in an NPC's Bio window takes that window's place
 * (the server keeps the NPC open: no `npcClose`), and closing the Quest window, or accepting, asks
 * for the Bio window back (`npcReopen`), which the server draws afresh or refuses (`npcClosed`). A
 * new map or a changed NPC ends both windows.
 */
import { afterEach, describe, expect, test } from "bun:test";

import type { AssetIndex } from "@secondstaronline/data";
import type { QuestView, ServerMsg } from "@secondstaronline/shared";

import { runApp } from "../src/app.ts";
import type { Assets } from "../src/assets.ts";
import type { Connection } from "../src/net.ts";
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

const QUEST: QuestView = {
  id: "slime-cull",
  name: "Slime Cull",
  giver: "Jim",
  turnIn: "Jim",
  objectives: [{ text: "Kill Slime", have: 0, need: 3 }],
  rewards: ["50 gold"],
  choose: [],
  repeat: "once",
};

const BIO: ServerMsg = {
  t: "bio",
  name: "Jim",
  bio: ["Name: Jim"],
  profile: ["A farmer."],
  buy: false,
  sell: false,
  train: false,
  quests: [{ id: "slime-cull", name: "Slime Cull", state: "available" }],
};

const offer: ServerMsg = {
  t: "questText",
  npc: "Jim",
  state: "offer",
  text: "Thin out the slimes.",
  quest: QUEST,
};

function start() {
  const root = document.createElement("div");
  document.body.append(root);
  const sent: { t: string; quest?: string }[] = [];
  const c: Connection = {
    send: (m) => sent.push(m as { t: string; quest?: string }),
    close: () => {},
    onMessage: () => {},
    onGone: () => {},
    token: null,
  };
  const app = runApp(root, fakeAssets, c);
  c.onMessage(SNAPSHOT);
  const win = (name: string) => root.querySelector<HTMLElement>(`.window-${name}`);
  const shown = (name: string) => {
    const w = win(name);
    return w !== null && !w.hidden;
  };
  /** Opens Jim's Bio window and picks Slime Cull, as the server answers. */
  const pick = () => {
    c.onMessage(BIO);
    root.querySelector<HTMLButtonElement>(".bio-quest")?.click();
    expect(sent.at(-1)).toEqual({ t: "questOpen", quest: "slime-cull" });
    c.onMessage(offer);
    sent.length = 0;
  };
  const button = (action: string) =>
    root.querySelector<HTMLButtonElement>(`.window-quest [data-action="${action}"]`);
  return { root, sent, app, c, shown, pick, button };
}

describe("from the Bio window to a quest and back", () => {
  test("picking a quest puts the Bio window away; the server keeps the NPC open", () => {
    const { app, sent, shown, pick } = start();
    pick();
    expect(shown("quest")).toBe(true);
    expect(shown("bio")).toBe(false);
    expect(sent).toEqual([]);
    app.stop();
  });

  test("Close asks for the Bio window back, which comes back with the server's list", () => {
    const { root, app, c, sent, shown, pick, button } = start();
    pick();
    button("quest-close")?.click();
    expect(shown("quest")).toBe(false);
    expect(sent).toEqual([{ t: "npcReopen" }]);
    c.onMessage({ ...BIO, quests: [{ id: "slime-cull", name: "Slime Cull", state: "active" }] });
    expect(shown("bio")).toBe(true);
    expect(root.querySelector(".bio-quest")?.getAttribute("aria-label")).toBe(
      "Slime Cull: In progress",
    );
    app.stop();
  });

  test("the window's × asks for it back too", () => {
    const { root, app, sent, pick } = start();
    pick();
    root.querySelector<HTMLButtonElement>(`.window-quest [data-action="window-close"]`)?.click();
    expect(sent).toEqual([{ t: "npcReopen" }]);
    app.stop();
  });

  test("an accept that goes through goes back to the Bio window; a refused one stays", () => {
    const { app, c, sent, shown, pick, button } = start();
    pick();
    button("quest-accept")?.click();
    expect(sent).toEqual([{ t: "questAccept", quest: "slime-cull" }]);
    // Accepted: the server sends the quest's text in hand and the NPC's new list.
    c.onMessage({ ...offer, state: "progress" });
    expect(shown("quest")).toBe(true);
    c.onMessage({ t: "npcQuests", npc: "Jim", quests: [] });
    expect(shown("quest")).toBe(false);
    expect(sent.at(-1)).toEqual({ t: "npcReopen" });
    app.stop();
  });

  test("a turn-in shows the NPC's last words until Close", () => {
    const { app, c, sent, shown, pick, button } = start();
    pick();
    c.onMessage({ ...offer, state: "ready" });
    button("quest-turn-in")?.click();
    c.onMessage({ ...offer, state: "done", text: "Thank you!" });
    c.onMessage({ t: "npcQuests", npc: "Jim", quests: [] });
    expect(shown("quest")).toBe(true);
    expect(sent.some((m) => m.t === "npcReopen")).toBe(false);
    button("quest-close")?.click();
    expect(sent.at(-1)).toEqual({ t: "npcReopen" });
    app.stop();
  });

  test("the NPC gone: the server's npcClosed ends it, nothing comes back", () => {
    const { app, c, sent, shown, pick, button } = start();
    pick();
    button("quest-close")?.click();
    c.onMessage({ t: "npcClosed" });
    expect(shown("bio")).toBe(false);
    expect(shown("quest")).toBe(false);
    expect(sent).toEqual([{ t: "npcReopen" }]);
    app.stop();
  });

  test("a new map closes both and ends the NPC's session", () => {
    const { app, c, sent, shown, pick } = start();
    pick();
    if (SNAPSHOT.t !== "snapshot") {
      throw new Error("not a snapshot");
    }
    c.onMessage({ ...SNAPSHOT, map: { ...SNAPSHOT.map, name: "x1001y992" } });
    expect(shown("quest")).toBe(false);
    expect(shown("bio")).toBe(false);
    // The server ended the session when it drew the map: nothing is sent back.
    expect(sent).toEqual([]);
    app.stop();
  });

  test("the same map drawn again (a respawn, a warp) closes both too", () => {
    const { app, c, sent, shown, pick } = start();
    pick();
    c.onMessage(SNAPSHOT);
    expect(shown("quest")).toBe(false);
    expect(shown("bio")).toBe(false);
    expect(sent).toEqual([]);
    app.stop();
  });

  test("npcClosed while the Quest window shows closes both without answering npcClose", () => {
    const { app, c, sent, shown, pick } = start();
    pick();
    c.onMessage({ t: "npcClosed" });
    expect(shown("quest")).toBe(false);
    expect(shown("bio")).toBe(false);
    expect(sent).toEqual([]);
    app.stop();
  });

  test("a refused accept leaves the Quest window up through a later list (a publish)", () => {
    const { app, c, sent, shown, pick, button } = start();
    pick();
    button("quest-accept")?.click();
    // Refused: only a chat line. Later a publish redraws the NPC's list.
    c.onMessage({ t: "chat", text: "Your journal is full (1 quests).", color: 0 } as ServerMsg);
    c.onMessage({ t: "npcQuests", npc: "Jim", quests: [] });
    expect(shown("quest")).toBe(true);
    expect(sent).toEqual([{ t: "questAccept", quest: "slime-cull" }]);
    app.stop();
  });

  test("closing the Bio window itself still ends the NPC's session", () => {
    const { root, app, c, sent } = start();
    c.onMessage(BIO);
    root.querySelector<HTMLButtonElement>(`.window-bio [data-action="window-close"]`)?.click();
    expect(sent.at(-1)).toEqual({ t: "npcClose" });
    app.stop();
  });
});
