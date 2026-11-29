/**
 * The menu bar on the classic layout (ui/gamemenu.ts).
 */
import { afterEach, describe, expect, test } from "bun:test";

import type { AssetIndex } from "@secondstaronline/data";
import type { ServerMsg } from "@secondstaronline/shared";
import { MODERATOR, PERMISSIONS } from "@secondstaronline/shared";

import { runApp } from "../src/app.ts";
import type { Assets } from "../src/assets.ts";
import type { Connection } from "../src/net.ts";
import { menuClick, menuTexts, openMenu, SNAPSHOT, titles } from "./helpers/menu-helpers.ts";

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

const conn = (): Connection & { sent: { t: string }[] } => {
  const sent: { t: string }[] = [];
  return {
    sent,
    send: (m) => sent.push(m as { t: string }),
    close: () => {},
    onMessage: () => {},
    onGone: () => {},
    token: null,
  };
};
const welcome: ServerMsg = {
  t: "welcome",
  protocol: 1,
  id: "me",
  name: "Me",
  token: "00000000-0000-4000-8000-000000000000",
  resumed: false,
  rules: { chatMaxChars: 200 },
};

afterEach(() => {
  localStorage.clear();
  document.body.replaceChildren();
});

function start(
  w = 1024,
  h = 768,
  reconnect?: (stopped: () => boolean) => Promise<Connection | null>,
) {
  window.innerWidth = w;
  window.innerHeight = h;
  const root = document.createElement("div");
  document.body.append(root);
  const c = conn();
  const app = runApp(root, fakeAssets, c, reconnect);
  return { root, c, app };
}

function openSettingsPage(root: ParentNode, page: string): HTMLElement {
  menuClick(root, "Game", "Settings");
  const win = root.querySelector<HTMLElement>(".window-player-settings");
  if (!win) {
    throw new Error("no player settings window");
  }
  win.querySelector<HTMLButtonElement>(`.settings-link[data-page="${page}"]`)?.click();
  return win;
}

describe("the desktop menu bar", () => {
  test("out of the game only what works there shows: the title has Game with Settings; login and creation add Return To Title Screen", () => {
    const { root, app } = start();
    expect(titles(root)).toEqual(["Game"]);
    expect(menuTexts(root, "Game")).toEqual(["Settings"]);
    const win = openSettingsPage(root, "sound");
    const box = win.querySelector<HTMLInputElement>('[aria-label="Sound effects"]');
    expect(box?.checked).toBe(true);
    if (box) {
      box.checked = false;
      box.dispatchEvent(new Event("change", { bubbles: true }));
    }
    win.querySelector<HTMLButtonElement>(".settings-save")?.click();
    expect(JSON.parse(localStorage.getItem("sso.prefs") ?? "{}").sfxEnabled).toBe(false);
    win.querySelector<HTMLButtonElement>(".window-close")?.click();

    for (const screen of ["Load Character", "New Character"]) {
      (root.querySelector(`[aria-label="${screen}"]`) as HTMLElement).click();
      expect(titles(root)).toEqual(["Game"]);
      expect(menuTexts(root, "Game")).toEqual(["Settings", "Return To Title Screen"]);
      menuClick(root, "Game", "Return To Title Screen");
      expect(titles(root)).toEqual(["Game"]);
      expect(menuTexts(root, "Game")).toEqual(["Settings"]);
    }
    app.stop();
  });

  test("an administrator's role before entry shows no Admin until a character is in play", () => {
    const { root, c, app } = start();
    c.onMessage(welcome);
    c.onMessage({ t: "permissions", permissions: [...PERMISSIONS] });
    expect(titles(root)).not.toContain("Admin");
    c.onMessage(SNAPSHOT);
    expect(titles(root)).toEqual(["Game", "Chat", "Admin"]);
    app.stop();
  });

  test("Game and Chat: their order, shortcuts and what each item sends", () => {
    const { root, c, app } = start();
    c.onMessage(welcome);
    c.onMessage(SNAPSHOT);
    expect(menuTexts(root, "Game")).toEqual([
      "Open Friend's List",
      "Who's Online",
      "Send Instant Message",
      "Edit Newspaper",
      "-",
      "Settings",
      "Return To Title Screen",
    ]);
    // Modern controls show F and O right-aligned on Friend's List and Who's Online.
    const drop = openMenu(root, "Game");
    const shortcutOf = (label: string) =>
      [...(drop?.querySelectorAll<HTMLElement>(".menu-item") ?? [])].find(
        (e) => e.textContent === label,
      )?.dataset.shortcut;
    expect(shortcutOf("Open Friend's List")).toBe("F");
    expect(shortcutOf("Who's Online")).toBe("O");

    expect(menuTexts(root, "Chat")).toEqual([
      "General Chat",
      "New Player Chat",
      "Trading Post Chat",
      "Guild Chat",
      "-",
      "Clear Chat Text",
    ]);
    c.onMessage({ t: "chat", text: "old line", color: 0 });
    menuClick(root, "Chat", "Clear Chat Text");
    expect(root.querySelector(".chat-log")?.childElementCount).toBe(0);
    menuClick(root, "Game", "Open Friend's List");
    expect(root.querySelector(".window-friends")?.hasAttribute("hidden")).toBe(false);
    menuClick(root, "Game", "Who's Online");
    expect(c.sent).toContainEqual({ t: "whoOpen" });
    menuClick(root, "Game", "Send Instant Message");
    expect(root.querySelector(".window-imsend")?.hasAttribute("hidden")).toBe(false);
    for (const r of ["General Chat", "New Player Chat", "Trading Post Chat", "Guild Chat"]) {
      menuClick(root, "Chat", r);
    }
    expect(c.sent.filter((m) => m.t === "roomEnter")).toEqual([
      { t: "roomEnter", room: "general" },
      { t: "roomEnter", room: "newPlayer" },
      { t: "roomEnter", room: "tradingPost" },
      { t: "roomEnter", room: "guild" },
    ] as never);
    app.stop();
  });

  test("an administrator gets Admin after Chat, and Admin Chat among the rooms", () => {
    const { root, c, app } = start();
    c.onMessage(welcome);
    c.onMessage(SNAPSHOT);
    for (const permissions of [[], [...MODERATOR.permissions]]) {
      c.onMessage({ t: "permissions", permissions });
      expect(titles(root)).toEqual(["Game", "Chat"]);
      expect(menuTexts(root, "Chat")).not.toContain("Admin Chat");
    }
    c.onMessage({ t: "permissions", permissions: [...PERMISSIONS] });
    expect(titles(root)).toEqual(["Game", "Chat", "Admin"]);
    expect(menuTexts(root, "Chat")).toEqual([
      "General Chat",
      "New Player Chat",
      "Trading Post Chat",
      "Guild Chat",
      "Admin Chat",
      "-",
      "Clear Chat Text",
    ]);
    menuClick(root, "Chat", "Admin Chat");
    expect(c.sent).toContainEqual({ t: "roomEnter", room: "admin" } as never);
    c.onMessage({ t: "permissions", permissions: [] });
    expect(titles(root)).not.toContain("Admin");
    expect(menuTexts(root, "Chat")).not.toContain("Admin Chat");
    app.stop();
  });

  test("no menu offers Quit Game: a page cannot close its own tab", () => {
    const { root, c, app } = start();
    c.onMessage(welcome);
    c.onMessage({ t: "permissions", permissions: [...PERMISSIONS] });
    c.onMessage(SNAPSHOT);
    const all = titles(root).flatMap((t) => menuTexts(root, t));
    expect(all).not.toContain("Quit Game");
    expect(all.filter((l) => l === "Return To Title Screen")).toHaveLength(1);
    app.stop();
  });

  test("Game > Return To Title Screen: in play it logs out; on the login screen it shows the title", () => {
    const { root, c, app } = start();
    (root.querySelector('[aria-label="Load Character"]') as HTMLElement | null)?.click();
    menuClick(root, "Game", "Return To Title Screen");
    expect(c.sent.filter((m) => m.t === "logout")).toHaveLength(0);
    expect(root.querySelector('[aria-label="Load Character"]')).not.toBeNull();
    c.onMessage(welcome);
    c.onMessage(SNAPSHOT);
    menuClick(root, "Game", "Return To Title Screen");
    expect(c.sent.filter((m) => m.t === "logout")).toHaveLength(1);
    app.stop();
  });

  test("a click on the bar casts nothing", () => {
    const { root, c, app } = start();
    c.onMessage(welcome);
    c.onMessage(SNAPSHOT);
    const t = root.querySelector(".menu-title") as HTMLElement;
    t.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    expect(c.sent.filter((m) => m.t === "cast")).toHaveLength(0);
    app.stop();
  });

  test("Game → Settings offers Modern, Classic and Custom Controls, Modern by default, and remembers the choice", () => {
    const a = start();
    expect(menuTexts(a.root, "Game")).toEqual(["Settings"]);
    const winA = openSettingsPage(a.root, "controls");
    const selA = winA.querySelector<HTMLSelectElement>('[aria-label="Control set"]');
    expect(selA?.value).toBe("modern");
    if (selA) {
      selA.value = "classic";
      selA.dispatchEvent(new Event("change", { bubbles: true }));
    }
    winA.querySelector<HTMLButtonElement>(".settings-save")?.click();
    expect(JSON.parse(localStorage.getItem("sso.prefs") ?? "{}").controlSet).toBe("classic");
    a.app.stop();

    const b = start();
    const winB = openSettingsPage(b.root, "controls");
    const selB = winB.querySelector<HTMLSelectElement>('[aria-label="Control set"]');
    expect(selB?.value).toBe("classic");
    if (selB) {
      selB.value = "modern";
      selB.dispatchEvent(new Event("change", { bubbles: true }));
    }
    winB.querySelector<HTMLButtonElement>(".settings-save")?.click();
    expect(JSON.parse(localStorage.getItem("sso.prefs") ?? "{}").controlSet).toBe("modern");
    b.app.stop();
  });

  test("the bar scales with the stage", () => {
    const a = start(1600, 1240);
    const win = openSettingsPage(a.root, "display");
    const sel = win.querySelector<HTMLSelectElement>('[aria-label="Game size"]');
    if (sel) {
      sel.value = "sharp";
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    }
    win.querySelector<HTMLButtonElement>(".settings-save")?.click();
    const holder = a.root.querySelector(".menu-bar-holder") as HTMLElement;
    expect(holder.style.width).toBe("1600px");
    expect(holder.style.height).toBe("40px");
    expect((a.root.querySelector(".stage") as HTMLElement).style.transform).toBe("scale(2)");
    if (sel) {
      sel.value = "fit";
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    }
    win.querySelector<HTMLButtonElement>(".settings-save")?.click();
    a.app.stop();
    const b = start(800, 600);
    const s = 600 / 620;
    expect((b.root.querySelector(".stage") as HTMLElement).style.transform).toBe(`scale(${s})`);
    b.app.stop();
  });
});

describe("instant return to title and reconnect", () => {
  const vitals: ServerMsg = {
    t: "vitals",
    vitals: {
      hp: 40,
      hpMax: 50,
      sp: 20,
      spMax: 30,
      exp: 10,
      expNeeded: 100,
      level: 2,
    },
  };

  function deferredReconnect() {
    const waiters: ((c: Connection | null) => void)[] = [];
    const reconnect = () =>
      new Promise<Connection | null>((resolve) => {
        waiters.push(resolve);
      });
    return { reconnect, waiters };
  }

  test("Return To Title Screen shows the title immediately without flashing cleared bars, and ignores late messages from the dying socket", () => {
    const { reconnect, waiters } = deferredReconnect();
    const { root, c, app } = start(1024, 768, reconnect);
    c.onMessage(welcome);
    c.onMessage(SNAPSHOT);
    c.onMessage(vitals);
    // Open a room window whose onClose normally sends roomLeave.
    c.onMessage({
      t: "room",
      title: "General Chat",
      entering: "Entering General Chat",
      users: ["Me"],
    });
    expect(root.querySelector(".bars")).not.toBeNull();

    menuClick(root, "Game", "Return To Title Screen");

    // Synchronously on the title screen, with the game view and bars already detached.
    expect(c.sent).toEqual([{ t: "logout" }]);
    expect(root.querySelector('[aria-label="Load Character"]')).not.toBeNull();
    expect(root.querySelector(".bars")).toBeNull();
    expect(titles(root)).toEqual(["Game"]);
    expect(menuTexts(root, "Game")).toEqual(["Settings"]);
    expect(waiters).toHaveLength(0);

    // Late messages from the old socket before its close arrives cannot re-enter or alert.
    c.onMessage(welcome);
    c.onMessage({ t: "kicked", text: "stale kick" });
    expect(root.querySelector('[aria-label="Load Character"]')).not.toBeNull();
    expect(root.querySelector('[role="alertdialog"]')).toBeNull();
    app.stop();
  });

  test("logging in right after Return To Title Screen keeps the login screen and sends login once the fresh socket opens", async () => {
    const { reconnect, waiters } = deferredReconnect();
    const { root, c, app } = start(1024, 768, reconnect);
    c.onMessage(welcome);
    c.onMessage(SNAPSHOT);

    menuClick(root, "Game", "Return To Title Screen");
    (root.querySelector('[aria-label="Load Character"]') as HTMLElement).click();
    const name = root.querySelector<HTMLInputElement>('[aria-label="Name"]')!;
    const password = root.querySelector<HTMLInputElement>('[aria-label="Password"]')!;
    name.value = "Me";
    password.value = "secret";
    (root.querySelector('[aria-label="OK"]') as HTMLElement).click();

    // Must not send login on the dying socket.
    expect(c.sent).toEqual([{ t: "logout" }]);

    // Old socket finishes closing (4001): login screen stays intact and reconnect starts.
    c.onGone(null);
    expect(root.querySelector('[aria-label="Password"]')).not.toBeNull();
    expect(waiters).toHaveLength(1);

    // Fresh socket opens and immediately flushes the queued login.
    const c2 = conn();
    waiters[0]!(c2);
    await Promise.resolve();
    expect(c2.sent).toEqual([{ t: "login", name: "Me", password: "secret" }] as never);

    // The new connection can enter the game normally.
    c2.onMessage(welcome);
    c2.onMessage(SNAPSHOT);
    expect(root.querySelector(".bars")).not.toBeNull();
    app.stop();
  });

  test("cancelling Login before the fresh connection opens drops the queued login", async () => {
    const { reconnect, waiters } = deferredReconnect();
    const { root, c, app } = start(1024, 768, reconnect);
    c.onMessage(welcome);
    c.onMessage(SNAPSHOT);

    menuClick(root, "Game", "Return To Title Screen");
    (root.querySelector('[aria-label="Load Character"]') as HTMLElement).click();
    root.querySelector<HTMLInputElement>('[aria-label="Name"]')!.value = "Me";
    root.querySelector<HTMLInputElement>('[aria-label="Password"]')!.value = "secret";
    (root.querySelector('[aria-label="OK"]') as HTMLElement).click();
    (root.querySelector('[aria-label="Cancel"]') as HTMLElement).click();

    c.onGone(null);
    const c2 = conn();
    waiters[0]!(c2);
    await Promise.resolve();
    expect(c2.sent).toEqual([]);
    app.stop();
  });

  test("unexpected disconnect and refused resume switch screens immediately without waiting for reconnect", async () => {
    // Unexpected disconnect -> title screen + alert right away.
    {
      const { reconnect, waiters } = deferredReconnect();
      const { root, c, app } = start(1024, 768, reconnect);
      c.onMessage(welcome);
      c.onMessage(SNAPSHOT);
      c.onMessage(vitals);
      c.onGone("Disconnected!", false);
      expect(root.querySelector(".bars")).toBeNull();
      expect(root.querySelector('[aria-label="Load Character"]')).not.toBeNull();
      expect(root.querySelector('[role="alertdialog"]')?.textContent).toContain("Disconnected!");
      expect(waiters).toHaveLength(1);
      app.stop();
    }

    // Refused resume (relogin) -> Load Character prefilled + alert right away, login queues until reconnect.
    {
      const { reconnect, waiters } = deferredReconnect();
      const { root, c, app } = start(1024, 768, reconnect);
      c.onMessage(welcome);
      c.onMessage(SNAPSHOT);
      c.onGone("Your session has ended. Please log in again.", true);
      expect(root.querySelector(".bars")).toBeNull();
      expect(root.querySelector<HTMLInputElement>('[aria-label="Name"]')?.value).toBe("Me");
      expect(root.querySelector('[role="alertdialog"]')?.textContent).toContain(
        "Your session has ended. Please log in again.",
      );
      root.querySelector<HTMLButtonElement>('[role="alertdialog"] .alert-ok')?.click();
      root.querySelector<HTMLInputElement>('[aria-label="Password"]')!.value = "pw";
      (root.querySelector('[aria-label="OK"]') as HTMLElement).click();
      const c2 = conn();
      waiters[0]!(c2);
      await Promise.resolve();
      expect(c2.sent).toEqual([{ t: "login", name: "Me", password: "pw" }] as never);
      app.stop();
    }
  });

  test("kick alert stays over the game until OK, then returns to title before reconnect finishes", async () => {
    const { reconnect, waiters } = deferredReconnect();
    const { root, c, app } = start(1024, 768, reconnect);
    c.onMessage(welcome);
    c.onMessage(SNAPSHOT);
    c.onMessage(vitals);
    c.onMessage({ t: "kicked", text: "You have been kicked." });
    c.onGone(null);

    // Behind the alert the game and bars remain intact until OK.
    expect(root.querySelector(".bars")).not.toBeNull();
    expect(root.querySelector<HTMLElement>(".hp-fill")?.style.width).not.toBe("0px");
    expect(waiters).toHaveLength(0);

    root.querySelector<HTMLButtonElement>('[role="alertdialog"] .alert-ok')?.click();
    await Promise.resolve();
    await Promise.resolve();

    // Immediately on the title screen while reconnect is still pending.
    expect(root.querySelector(".bars")).toBeNull();
    expect(root.querySelector('[aria-label="Load Character"]')).not.toBeNull();
    expect(waiters).toHaveLength(1);
    app.stop();
  });

  test("an idle disconnect on the login screen preserves what the player typed and queues login", async () => {
    const { reconnect, waiters } = deferredReconnect();
    const { root, c, app } = start(1024, 768, reconnect);
    (root.querySelector('[aria-label="Load Character"]') as HTMLElement).click();
    const name = root.querySelector<HTMLInputElement>('[aria-label="Name"]')!;
    const password = root.querySelector<HTMLInputElement>('[aria-label="Password"]')!;
    name.value = "Hero";
    password.value = "pass";

    c.onGone(null);
    expect(root.querySelector<HTMLInputElement>('[aria-label="Name"]')?.value).toBe("Hero");
    expect(root.querySelector<HTMLInputElement>('[aria-label="Password"]')?.value).toBe("pass");
    (root.querySelector('[aria-label="OK"]') as HTMLElement).click();
    expect(c.sent).toEqual([]);

    const c2 = conn();
    waiters[0]!(c2);
    await Promise.resolve();
    expect(c2.sent).toEqual([{ t: "login", name: "Hero", password: "pass" }] as never);
    app.stop();
  });
});
