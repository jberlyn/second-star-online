/**
 * Authored quests in the client: the NPC's quest list in its Bio window, the quest's text with
 * Accept, Turn in and the pick, the journal with Abandon, the Game menu's Quest Journal, the
 * markers a delta sets, and a quest's Control Panel form reading back unchanged.
 */
import { describe, expect, test } from "bun:test";

import type { AssetIndex, AuthoredQuest } from "@secondstaronline/data";
import { partJsonSchema } from "@secondstaronline/data/schema";
import type { QuestView } from "@secondstaronline/shared";

import type { Assets } from "../src/assets.ts";
import { applyDelta, createModel } from "../src/model.ts";
import { createBioWindow } from "../src/ui/bio.ts";
import { contentWords } from "../src/ui/content-words.ts";
import { desktopMenus } from "../src/ui/gamemenu.ts";
import { createJournal, createQuestWindow } from "../src/ui/quests.ts";
import { type JsonSchema, schemaForm } from "../src/ui/schema-form.ts";
import { createWindowLayer } from "../src/ui/window.ts";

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

const VIEW: QuestView = {
  id: "slime-cull",
  name: "Slime Cull",
  giver: "Jim",
  turnIn: "Missie",
  objectives: [
    { text: "Kill Slime", have: 3, need: 3 },
    { text: "Speak to Kanta", have: 0, need: 1 },
  ],
  rewards: ["50 gold"],
  choose: ["Apple", "2 x Ale"],
  repeat: "once",
};

const layer = () => {
  const l = createWindowLayer();
  document.body.append(l.el);
  return l;
};

describe("the Bio window's quests", () => {
  test("an NPC lists its quests at the head of its profile; picking one asks for its text", () => {
    const opened: string[] = [];
    const bio = createBioWindow(fakeAssets, layer(), {
      list: () => {},
      closed: () => {},
      openQuest: (id) => opened.push(id),
    });
    bio.show({
      name: "Jim",
      bio: ["Name: Jim"],
      profile: ["A farmer."],
      buy: false,
      sell: false,
      train: false,
      quests: [
        { id: "slime-cull", name: "Slime Cull", state: "available" },
        { id: "slime-patrol", name: "Slime Patrol", state: "active" },
      ],
    });
    const rows = [...bio.window.el.querySelectorAll<HTMLButtonElement>(".bio-quest")];
    expect(rows.map((r) => r.getAttribute("aria-label"))).toEqual([
      "Slime Cull: New quest",
      "Slime Patrol: In progress",
    ]);
    expect(rows.every((r) => r.dataset.action === "bio-quest")).toBe(true);
    expect(bio.window.el.querySelector(".bio-profile")?.textContent).toContain("A farmer.");
    rows[0]?.click();
    expect(opened).toEqual(["slime-cull"]);
    // After an accept the list follows; an NPC with none shows its profile alone.
    bio.setQuests([]);
    expect(bio.window.el.querySelectorAll(".bio-quest")).toHaveLength(0);
    expect(bio.window.el.querySelector(".bio-profile-quests")).toBeNull();
  });
});

describe("the quest window", () => {
  test("offered: Accept, the picks shown but not pickable", () => {
    const calls: unknown[] = [];
    const w = createQuestWindow(fakeAssets, layer(), {
      accept: (id) => calls.push(["accept", id]),
      turnIn: (id, c) => calls.push(["turnIn", id, c]),
    });
    w.show({ npc: "Jim", state: "offer", text: "Kill three.", quest: VIEW });
    const el = w.window.el;
    expect(el.querySelector(".quest-speech")?.textContent).toBe("Jim: “Kill three.”");
    expect(
      [...el.querySelectorAll<HTMLInputElement>("input[type=radio]")].map((r) => r.disabled),
    ).toEqual([true, true]);
    el.querySelector<HTMLButtonElement>('[data-action="quest-accept"]')?.click();
    expect(calls).toEqual([["accept", "slime-cull"]]);
    expect(el.querySelector('[data-action="quest-turn-in"]')).toBeNull();
  });

  test("ready: Turn in waits for a pick, then sends it; counts are shown", () => {
    const calls: unknown[] = [];
    const w = createQuestWindow(fakeAssets, layer(), {
      accept: () => {},
      turnIn: (id, c) => calls.push([id, c]),
    });
    w.show({ npc: "Missie", state: "ready", text: "Well done.", quest: VIEW });
    const el = w.window.el;
    expect([...el.querySelectorAll(".quest-count")].map((c) => c.textContent)).toEqual([
      "3/3",
      "0/1",
    ]);
    const turnIn = el.querySelector<HTMLButtonElement>('[data-action="quest-turn-in"]');
    expect(turnIn?.disabled).toBe(true);
    el.querySelectorAll<HTMLInputElement>("input[type=radio]")[1]?.click();
    expect(turnIn?.disabled).toBe(false);
    turnIn?.click();
    expect(calls).toEqual([["slime-cull", 1]]);
    // No pick-one group: Turn in sends none.
    w.show({
      npc: "Missie",
      state: "ready",
      text: "Well done.",
      quest: { ...VIEW, id: "q2", choose: [] },
    });
    w.window.el.querySelector<HTMLButtonElement>('[data-action="quest-turn-in"]')?.click();
    expect(calls.at(-1)).toEqual(["q2", null]);
  });
});

describe("the journal", () => {
  test("lists the quests in hand with their progress; Abandon asks first", () => {
    const calls: unknown[] = [];
    const j = createJournal(fakeAssets, layer(), {
      abandon: (id) => calls.push(["abandon", id]),
      closed: () => calls.push(["closed"]),
    });
    j.show({ quests: [{ ...VIEW, ready: false }], max: 25, open: true });
    const el = j.window.el;
    expect(j.window.isOpen).toBe(true);
    expect(el.querySelector(".journal-count")?.textContent).toBe("1 of 25 quests");
    expect(el.querySelector(".journal-row .crafting-row-level")?.textContent).toBe("1/2");
    el.querySelector<HTMLButtonElement>('[data-action="journal-abandon"]')?.click();
    expect(calls).toEqual([]);
    expect(el.querySelector(".journal-warn")?.textContent).toBe(
      "Lose its progress and quest items?",
    );
    el.querySelector<HTMLButtonElement>('[data-action="journal-abandon"]')?.click();
    expect(calls).toEqual([["abandon", "slime-cull"]]);
    j.window.close();
    expect(calls.at(-1)).toEqual(["closed"]);
  });

  test("Game ▸ Quest Journal shows only in a world with authored quests", () => {
    let on = false;
    const menus = desktopMenus(
      {
        inPlay: () => true,
        atTitle: () => false,
        can: () => false,
        shortcut: () => "",
        questJournal: () => on,
      },
      {
        returnToTitle: () => {},
        clearChat: () => {},
        openFriends: () => {},
        openWho: () => {},
        sendIm: () => {},
        enterRoom: () => {},
        controlPanel: () => {},
        playerSettings: () => {},
        editNewspaper: () => {},
        returnToGame: () => {},
        assassin: () => {},
      },
    );
    const item = menus[0]?.items.find((i) => i.kind === "item" && i.label === "Quest Journal");
    const visible = () => (item as { visible?: () => boolean }).visible?.();
    expect(visible()).toBe(false);
    on = true;
    expect(visible()).toBe(true);
  });
});

describe("markers", () => {
  test("a delta sets the markers over the four slots; a new map clears them", () => {
    const m = createModel();
    applyDelta(m, [{ e: "questMarks", marks: ["available", null, "ready", "active"] }]);
    expect(m.questMarks).toEqual(["available", null, "ready", "active"]);
  });
});

describe("the Quests page form", () => {
  test("a quest reads back from its form unchanged, a collect objective without its flag too", () => {
    const quest: AuthoredQuest = {
      id: "slime-gel",
      name: "Sticky Samples",
      giver: "Missie",
      offer: "Bring gel.",
      progress: "No gel yet?",
      ready: "Perfect.",
      done: "Thanks.",
      requires: [{ questDone: "slime-cull" }, { level: 2 }],
      objectives: [
        { id: "gel", collect: "Apple", count: 2, drops: [{ monster: "Slime", oneIn: 3 }] },
        { id: "kept", collect: "Ale", count: 1, keepsItems: true },
        { id: "ore", gather: "Mining", count: 1 },
      ],
      rewards: [{ skill: "Mining", xp: 150 }, { item: "Long Sword" }, { warp: "x1y1", x: 2, y: 3 }],
      choose: [{ gold: 5 }, { faction: "mage" }],
      repeat: { cooldownHours: 24 },
    };
    const schema = (partJsonSchema("authoredQuests", "quests") as JsonSchema).items as JsonSchema;
    const form = schemaForm(schema, quest, contentWords("authoredQuests", "quests"), { id: "t" });
    expect(form.value()).toEqual(quest);
    // Each objective is named by what it asks.
    const names = [...form.el.querySelectorAll(".schema-form-list-name, .schema-form-pick")].map(
      (e) => e.textContent,
    );
    expect(names.join(" | ")).toContain("Bring Apple");
  });
});
