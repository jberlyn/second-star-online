/**
 * The Control Panel (issue #24): a full-page dashboard that takes the game's place. An admin opens
 * it from Admin → Control Panel and goes back with Return to Game. 1.6 had nothing like it; it is a
 * plain SSO page, not original art, and its pages replace the floating admin windows over time.
 *
 * - While it is open the admin is online but off the map, as in the World Editor (the server's
 *   `openControlPanel`).
 * - The sidebar: the admin pages your role may use, grouped, then the classic editors (they leave
 *   the Control Panel for their own screens without putting you back on the map). Groups keep the
 *   order their first page is listed in; the entries under each are in A–Z order.
 * - A page with unsaved changes asks before anything leaves it.
 */
import type { Permission } from "@secondstaronline/shared";

import { action } from "./action.ts";
import { confirmBox } from "./control-panel-kit.ts";
/** One admin page. */
export interface PanelPage {
  /** Stable id, kept on its sidebar link as `data-page`. */
  id: string;
  title: string;
  /** The sidebar heading it sits under. */
  group: string;
  /** Your role needs this to see the page (the server checks every request again). */
  permission: Permission;
  /**
   * Its saves go live at once (Server Settings, World), not into the draft the content pages
   * share: its sidebar link says so.
   */
  live?: boolean;
  el: HTMLElement;
  /** Runs each time the page is shown: ask the server for what it lists. */
  onShow?(): void;
  /** Runs when the page stops showing (another page, or the Control Panel closes): stop sound. */
  onHide?(): void;
  /** Unsaved changes on the page: leaving it asks first and discards them. */
  changes?(): number;
  /** Drops the page's unsaved changes (the operator chose Discard changes). */
  discard?(): void;
}

/** A sidebar entry that leaves the Control Panel for another screen (a classic editor). */
export interface PanelLink {
  id: string;
  title: string;
  group: string;
  permission: Permission;
  run(): void;
}

export interface ControlPanelActions {
  returnToGame(): void;
}

export interface ControlPanelOptions {
  pages: readonly PanelPage[];
  links: readonly PanelLink[];
  actions: ControlPanelActions;
  adminChat?: { el: HTMLElement; open(): void; close(): void; clear(): void };
  /** Whether your role holds a permission, as the server last said. */
  can(permission: Permission): boolean;
}

export interface ControlPanel {
  readonly el: HTMLElement;
  readonly adminChatOpen: boolean;
  /** The page showing, or null. */
  readonly page: string | null;
  /** Shows the Control Panel: the last page you had open, if you may still use it, else the first listed. */
  open(): void;
  /** Shows a page (asking first if the open one has changes). */
  /** Shows page `id` (asking first if the open page has changes), then runs `then` on it. */
  go(id: string, then?: () => void): void;
  /** Your permissions changed: redraws the sidebar and leaves a page you may no longer use. */
  refresh(): void;
  /** Answers an open leave question with "stay" (the Control Panel is going away under it). */
  closeQuestions(): void;
  /** The Control Panel is no longer on screen: questions close and no page is open. */
  close(): void;
  /** As `close`, and the next opening starts on the first page (a new session). */
  reset(): void;
  /**
   * Shows a line from the server (a refused chat room or IM, a broadcast) above the page: the
   * game's chat log is not on screen here.
   */
  notice(text: string): void;
}

export function createControlPanel(opts: ControlPanelOptions): ControlPanel {
  const { actions } = opts;
  const root = document.createElement("div");
  root.className = "control-panel";

  // ---- sidebar and main ----
  const body = document.createElement("div");
  body.className = "control-panel-body";
  const side = document.createElement("nav");
  side.className = "control-panel-sidebar";
  side.setAttribute("aria-label", "Admin pages");
  const main = document.createElement("main");
  main.className = "control-panel-main";
  // Delegated from the document, so the page body itself is not a control: a pick in an entry
  // list brings its layout into view.
  document.addEventListener(
    "click",
    (event) => {
      if (
        event.target instanceof Element &&
        main.contains(event.target) &&
        event.target.closest(".items-list .items-list-item")
      ) {
        const layout = event.target.closest(".items-layout");
        if (layout) {
          queueMicrotask(() => layout.scrollIntoView?.({ block: "start" }));
        }
      }
    },
    { capture: true },
  );
  const none = document.createElement("p");
  none.className = "control-panel-none";
  none.textContent = "Your role has no admin pages.";
  body.append(side, main);
  const notice = document.createElement("p");
  notice.className = "control-panel-notice";
  notice.setAttribute("role", "status");
  notice.hidden = true;
  const back = action(document.createElement("button"), "control-panel-return");
  back.type = "button";
  back.className = "control-panel-btn";
  back.textContent = "Return to Game";
  back.addEventListener("click", () => guard(actions.returnToGame, "return to the game"));
  root.append(notice, body);
  const adminChat = opts.adminChat;
  const footer = document.createElement("div");
  footer.className = "control-panel-footer";
  footer.hidden = true;
  const toggle = action(document.createElement("button"), "control-panel-chat-toggle");
  toggle.type = "button";
  toggle.className = "control-panel-chat-toggle";
  toggle.textContent = "Admin Chat";
  toggle.setAttribute("aria-expanded", "false");
  footer.append(toggle);
  if (adminChat) {
    adminChat.el.id = "control-panel-admin-chat";
    adminChat.el.hidden = true;
    toggle.setAttribute("aria-controls", adminChat.el.id);
    root.append(adminChat.el, footer);
  }
  const setChatOpen = (open: boolean) => {
    if (!adminChat || open === !adminChat.el.hidden) {
      return;
    }
    adminChat.el.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    if (open) {
      adminChat.open();
    } else {
      adminChat.close();
    }
  };
  const refreshChat = () => {
    footer.hidden = !opts.can("adminChat");
    if (footer.hidden) {
      setChatOpen(false);
      adminChat?.clear();
    }
  };
  toggle.addEventListener("click", () => {
    if (adminChat && opts.can("adminChat")) {
      setChatOpen(adminChat.el.hidden);
    }
  });

  let current: PanelPage | null = null;
  /** The page to come back to when the Control Panel opens again. */
  let last: string | null = null;
  const allowed = () => opts.pages.filter((p) => opts.can(p.permission));
  /** The page at the top of the sidebar: the first group's first entry in A–Z order. */
  const first = (): PanelPage | null => {
    const pages = allowed();
    const group = pages[0]?.group;
    return (
      pages.filter((p) => p.group === group).sort((a, b) => a.title.localeCompare(b.title))[0] ??
      null
    );
  };

  /** Runs `go` now, or once the operator agrees to drop the open page's changes. */
  const guard = (go: () => void, what: string) => {
    const n = current?.changes?.() ?? 0;
    if (n === 0) {
      go();
      return;
    }
    const changes = n === 1 ? "an unsaved change" : `${n} unsaved changes`;
    void confirmBox(root, {
      text: `You have ${changes} on ${current?.title}. If you ${what}, ${n === 1 ? "it" : "they"} will be discarded.`,
      confirm: "Discard changes",
      cancel: "Keep editing",
      danger: true,
    }).then((yes) => {
      if (yes) {
        current?.discard?.();
        go();
      }
    });
  };

  const show = (p: PanelPage | null) => {
    if (current && current !== p) {
      current.onHide?.();
    }
    current = p;
    if (p) {
      last = p.id;
    }
    main.replaceChildren(p ? p.el : none);
    main.scrollTop = 0;
    for (const a of side.querySelectorAll<HTMLElement>(".control-panel-link")) {
      if (p && a.dataset.page === p.id) {
        a.setAttribute("aria-current", "page");
      } else {
        a.removeAttribute("aria-current");
      }
    }
    p?.onShow?.();
  };

  const go = (id: string, then?: () => void) => {
    const p = allowed().find((x) => x.id === id);
    if (!p) {
      return;
    }
    if (p === current) {
      then?.();
      return;
    }
    guard(() => {
      show(p);
      then?.();
    }, "leave this page");
  };

  const drawSidebar = () => {
    const entries: { group: string; el: HTMLElement }[] = [];
    for (const p of allowed()) {
      const a = action(document.createElement("button"), "control-panel-page");
      a.type = "button";
      a.className = "control-panel-link";
      a.dataset.page = p.id;
      a.textContent = p.title;
      if (p.live) {
        const tag = document.createElement("span");
        tag.className = "control-panel-live";
        tag.textContent = "Live";
        tag.title = "Saving here applies at once, for everyone: there is nothing to publish.";
        a.append(tag);
        a.setAttribute("aria-label", `${p.title} (saves go live at once)`);
      }
      a.addEventListener("click", () => go(p.id));
      entries.push({ group: p.group, el: a });
    }
    for (const l of opts.links.filter((x) => opts.can(x.permission))) {
      const a = action(document.createElement("button"), "control-panel-tool-link");
      a.type = "button";
      a.className = "control-panel-link control-panel-link-out";
      a.dataset.link = l.id;
      a.textContent = l.title;
      a.addEventListener("click", () => guard(l.run, `open the ${l.title}`));
      entries.push({ group: l.group, el: a });
    }
    const groups = [...new Set(entries.map((e) => e.group))];
    side.replaceChildren(
      back,
      ...groups.map((g) => {
        const sec = document.createElement("section");
        sec.className = "control-panel-group";
        const h = document.createElement("h2");
        h.className = "control-panel-group-title";
        h.textContent = g;
        const inGroup = entries.filter((e) => e.group === g);
        inGroup.sort((a, b) => (a.el.textContent ?? "").localeCompare(b.el.textContent ?? ""));
        sec.append(h, ...inGroup.map((e) => e.el));
        return sec;
      }),
    );
    if (current) {
      side.querySelector(`[data-page="${current.id}"]`)?.setAttribute("aria-current", "page");
    }
  };

  const closeQuestions = () => {
    root.querySelector(".control-panel-confirm")?.dispatchEvent(new Event("control-panel-cancel"));
  };

  return {
    el: root,
    get adminChatOpen() {
      return adminChat !== undefined && !adminChat.el.hidden;
    },
    get page() {
      return current?.id ?? null;
    },
    open() {
      closeQuestions();
      notice.hidden = true;
      notice.textContent = "";
      refreshChat();
      drawSidebar();
      show(allowed().find((p) => p.id === last) ?? first());
    },
    go,
    refresh() {
      refreshChat();
      drawSidebar();
      if (current && !allowed().includes(current)) {
        // A page you may no longer use drops what it held, even with changes.
        closeQuestions();
        current.discard?.();
        if (root.isConnected) {
          show(first());
        } else {
          current.onHide?.();
          current = null;
        }
      }
    },
    close() {
      setChatOpen(false);
      closeQuestions();
      current?.onHide?.();
      current = null;
    },
    reset() {
      setChatOpen(false);
      adminChat?.clear();
      closeQuestions();
      current?.onHide?.();
      current = null;
      last = null;
    },
    closeQuestions,
    notice(text) {
      notice.textContent = text;
      notice.hidden = text === "";
    },
  };
}
