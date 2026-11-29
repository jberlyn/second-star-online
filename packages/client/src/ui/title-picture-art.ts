/**
 * The title picture on the Pictures & Sounds page: the picture behind the title screen's Load
 * Character and New Character, the `art` dataset's `screens` row `TitleBackdrop`. An upload puts
 * the row in the draft; "Take out the upload" takes it out again, so the installed packs' picture
 * shows (or the engine's, when no pack has one). Players see either once the draft is published.
 * The panel reads the row as the server has it (the pack's, the published and the draft's), so an
 * upload only the draft holds is discarded and a published one removed, as the other art panels do.
 */
import type { ContentRowDetail } from "@secondstaronline/shared";

import type { Assets } from "../assets.ts";
import { action } from "./action.ts";
import type { StoredUpload } from "./art-uploads.ts";
import { uploadUrl } from "./art-uploads.ts";
import { panelButton } from "./control-panel-kit.ts";
import { titlePictureUrl } from "./screens.ts";

/** The row the title picture is. */
export const TITLE_PICTURE_REF = { dataset: "art", part: "screens", key: "TitleBackdrop" } as const;

export interface TitlePictureOptions {
  assets: Pick<Assets, "index">;
  /** Uploads one PNG: the stored file, or why it was refused. */
  upload(file: File): Promise<{ ok: true; stored: StoredUpload } | { ok: false; error: string }>;
  /** Puts the row in the draft (`set`) or takes it out (`remove`): the server's answer. */
  draft(op: "set" | "remove", data: unknown): Promise<{ ok: boolean; text: string }>;
  /** Takes the draft's change to the row out: the server's answer. */
  discard(): Promise<{ ok: boolean; text: string }>;
  /** The row as the server has it (null: no pack, upload or draft names it). */
  row(): Promise<ContentRowDetail | null>;
  /** A change went into the draft. */
  saved(): void;
}

export interface TitlePicture {
  readonly el: HTMLElement;
  /** Shows the published picture again and clears the last message (after a publish). */
  refresh(): void;
  /** Reads the row again: the draft's upload, or none (the page refreshing its art). */
  reload(): void;
}

/** A small copy of the title stage: the engine's backdrop, or `url` covering it as players see it. */
function preview(label: string, url: string | null): HTMLElement {
  const fig = document.createElement("figure");
  fig.className = "title-picture-figure";
  const box = document.createElement("div");
  box.className = url ? "title-backdrop title-backdrop-own" : "title-backdrop";
  box.classList.add("title-picture-preview");
  box.setAttribute("role", "img");
  box.setAttribute("aria-label", label);
  if (url) {
    box.style.backgroundImage = `url(${JSON.stringify(url)})`;
  }
  const cap = document.createElement("figcaption");
  cap.textContent = label;
  fig.append(box, cap);
  return fig;
}

export function createTitlePicture(opts: TitlePictureOptions): TitlePicture {
  const el = document.createElement("div");
  el.className = "title-picture";
  const shown = document.createElement("div");
  shown.className = "title-picture-shown";
  const status = document.createElement("p");
  status.className = "content-status";
  status.setAttribute("role", "status");
  let drafted: HTMLElement | null = null;

  const say = (text: string) => {
    status.textContent = text;
  };
  const draw = () => {
    const live = titlePictureUrl(opts.assets);
    shown.replaceChildren(
      preview(
        live ? "Players see: this world's picture" : "Players see: the engine's picture",
        live,
      ),
      ...(drafted ? [drafted] : []),
    );
  };

  const input = action(document.createElement("input"), "title-picture-file");
  input.type = "file";
  input.accept = ".png,image/png";
  input.setAttribute("aria-label", "Title picture (PNG)");
  const use = panelButton(
    "title-picture-upload",
    "Use this picture",
    () => {
      const file = input.files?.[0];
      if (!file) {
        say("Choose a PNG picture first.");
        return;
      }
      input.value = "";
      say("Uploading…");
      void (async () => {
        const up = await opts.upload(file);
        if (!up.ok) {
          say(`Refused: ${up.error}`);
          return;
        }
        const r = await opts.draft("set", { name: "TitleBackdrop", file: up.stored.file });
        say(r.ok ? "In the draft: players see it once it is published." : r.text);
        if (r.ok) {
          drafted = preview("In the draft", uploadUrl(up.stored));
          draw();
          opts.saved();
        }
      })();
    },
    "primary",
  );
  /** The row as last read: what "Take out the upload" does depends on it. */
  let row: ContentRowDetail | null = null;
  /** The upload that plays now is the operator's own (not the pack's picture, nor none). */
  const uploadPublished = (r: ContentRowDetail | null) =>
    r !== null && r.published !== null && JSON.stringify(r.published) !== JSON.stringify(r.pack);
  /** What taking the upload out means now: discard a draft-only one, remove a published one. */
  const takeOutOp = (r: ContentRowDetail | null): "discard" | "remove" | null => {
    if (uploadPublished(r)) {
      return r?.draft?.op === "remove" ? null : "remove";
    }
    return r?.draft ? "discard" : null;
  };
  const engine = panelButton("title-picture-engine", "Take out the upload", () => {
    const op = takeOutOp(row);
    if (op === null) {
      say("There is no upload to take out.");
      return;
    }
    void (async () => {
      const r = op === "discard" ? await opts.discard() : await opts.draft("remove", null);
      say(
        !r.ok
          ? r.text
          : op === "discard"
            ? "The upload is out of the draft: players keep seeing the picture they see now."
            : "In the draft: once it is published, players see the packs' title picture, or the engine's when no pack has one.",
      );
      if (r.ok) {
        drafted = null;
        opts.saved();
      }
    })();
  });
  // Nothing to take out until the row has been read.
  engine.disabled = true;
  let loads = 0;
  /** Reads the row and shows its draft: an upload waiting to be published, or one taken out. */
  const load = () => {
    const mine = ++loads;
    void opts
      .row()
      .then((r) => {
        if (mine !== loads) {
          return;
        }
        row = r;
        const d = r?.draft ?? null;
        const file =
          d?.op === "set" && d.data !== null && typeof d.data === "object"
            ? (d.data as { file?: unknown }).file
            : undefined;
        drafted =
          typeof file === "string"
            ? preview("In the draft", uploadUrl({ file, ext: "png" }))
            : d?.op === "remove"
              ? preview("In the draft: the upload taken out", null)
              : null;
        engine.disabled = takeOutOp(r) === null;
        draw();
      })
      .catch(() => {});
  };
  const buttons = document.createElement("div");
  buttons.className = "content-buttons";
  buttons.append(input, use, engine);
  el.append(shown, buttons, status);
  // Read when the page shows its art (`reload`), never at once: the page is built for every
  // player, and only staff on the Control Panel ask for rows.
  draw();
  return {
    el,
    refresh() {
      drafted = null;
      say("");
      draw();
      load();
    },
    reload: load,
  };
}
