/**
 * The title picture on the Pictures & Sounds page: the picture behind the title screen's Load
 * Character and New Character, the `art` dataset's `screens` row `TitleBackdrop`. An upload puts
 * the row in the draft; "Take out the upload" takes it out again, so the installed packs' picture
 * shows (or the engine's, when no pack has one). Players see either once the draft is published.
 */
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
  /** A change went into the draft. */
  saved(): void;
}

export interface TitlePicture {
  readonly el: HTMLElement;
  /** Shows the published picture again (after a publish). */
  refresh(): void;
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
  const engine = panelButton("title-picture-engine", "Take out the upload", () => {
    void (async () => {
      const r = await opts.draft("remove", null);
      say(
        r.ok
          ? "In the draft: once it is published, players see the packs' title picture, or the engine's when no pack has one."
          : r.text,
      );
      if (r.ok) {
        drafted = null;
        draw();
        opts.saved();
      }
    })();
  });
  const buttons = document.createElement("div");
  buttons.className = "content-buttons";
  buttons.append(input, use, engine);
  el.append(shown, buttons, status);
  draw();
  return {
    el,
    refresh() {
      drafted = null;
      say("");
      draw();
    },
  };
}
