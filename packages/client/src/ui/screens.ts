/**
 * Title, login and character-creation screens, built from the original art at its score positions
 * Rects are top-left = loc − regpoint, from assets/original/main/layout/
 * score-spans.jsonl (frames 8-10 title, 31 login, 26 creation).
 *
 * Title: a remade screen rather than the frame-8 art. Only Load Character (→ frame 30) and New
 * Character lead anywhere in a browser: Game Setup, Server Editor and Exit belonged to the Windows
 * projector, and the frame-10 advert popup (Internal #106, #234-236) pointed at a dead website.
 */
import {
  CREATION_POINTS,
  fixedCreation,
  gameCredits,
  gameName,
  headsOf,
  nextHead,
  prevHead,
  SEXES,
  type Sex,
  START_CLASSES,
  STAT_MAX,
  STAT_MIN,
} from "@secondstaronline/shared";

import { ASSETS_URL, type Assets, drawSprite } from "../assets.ts";
import { type Sfx, SOUND } from "../sfx.ts";
import { action } from "./action.ts";
import { artImg, type StageItem } from "./stage.ts";

export interface Screen {
  items: StageItem[];
  /** Focus the first field, etc. */
  onShow?(): void;
}

function hit(label: string, actionId: string, onClick: () => void): HTMLButtonElement {
  const b = action(document.createElement("button"), actionId);
  b.className = "hit";
  b.type = "button";
  b.setAttribute("aria-label", label);
  b.addEventListener("click", onClick);
  return b;
}

/** The name and password fields are DBAdmin #3 and #4, editable (login and creation). */
function field(type: "text" | "password", label: string): HTMLInputElement {
  const i = action(
    document.createElement("input"),
    type === "password" ? "account-password" : "account-name",
  );
  i.type = type;
  i.className = "field";
  i.setAttribute("aria-label", label);
  i.autocomplete = type === "password" ? "current-password" : "username";
  i.spellcheck = false;
  return i;
}

function label(cls: string, text: string): HTMLDivElement {
  const d = document.createElement("div");
  d.className = cls;
  d.textContent = text;
  return d;
}

/**
 * The title footer that stands where the original's unFun Games credits (Internal #250) were: the
 * world's credit lines (`bindings.json` `game.credits`; Classic's credit 1.6), none when it gives none.
 */
function credits(measure: CreditMeasure = canvasCreditMeasure()): HTMLElement {
  const d = document.createElement("div");
  d.className = "title-credits";
  for (const text of gameCredits()) {
    const line = label("title-credit", text);
    const fit = fitCredit(text, measure);
    if (fit.px !== null) {
      line.style.fontSize = `${fit.px}px`;
    }
    line.classList.toggle("title-credit-wrap", fit.wrap);
    d.append(line);
  }
  return d;
}

/** The credit footer: centred on the stage (x 400) and as wide as the stage less 16 px a side. */
export const CREDITS_BOX = { x: 16, y: 540, w: 768, h: 40 } as const;
export const CREDIT_FONT_PX = 13;
export const CREDIT_MIN_FONT_PX = 8;

/** A credit line's width in px at a font size, in the footer's font. */
export type CreditMeasure = (text: string, px: number) => number;

/**
 * How a credit line fits the footer: its own 13 px when it fits on one line (every Classic line),
 * else the largest size down to 8 px that does (`px`); failing that 8 px, wrapping (`wrap`).
 */
export function fitCredit(
  text: string,
  measure: CreditMeasure,
): { px: number | null; wrap: boolean } {
  if (measure(text, CREDIT_FONT_PX) <= CREDITS_BOX.w) {
    return { px: null, wrap: false };
  }
  for (let px = CREDIT_FONT_PX - 1; px >= CREDIT_MIN_FONT_PX; px--) {
    if (measure(text, px) <= CREDITS_BOX.w) {
      return { px, wrap: false };
    }
  }
  return { px: CREDIT_MIN_FONT_PX, wrap: true };
}

/** Measures in the footer's font with a canvas; a rough guess where there is none (tests). */
function canvasCreditMeasure(): CreditMeasure {
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = document.createElement("canvas").getContext("2d");
  } catch {
    ctx = null;
  }
  return (text, px) => {
    // `letter-spacing: 0.03em` after every letter.
    const spacing = [...text].length * px * 0.03;
    if (!ctx) {
      return [...text].length * px * 0.55 + spacing;
    }
    ctx.font = `italic ${px}px "Palatino Linotype", "Book Antiqua", Palatino, "URW Palladio L", Georgia, serif`;
    return ctx.measureText(text).width + spacing;
  };
}

/**
 * A title menu choice: a button drawn by its art (`.title-option.<variant>`, title/title-*.webp), with a
 * hover image that fades in on hover and keyboard focus.
 */
function titleOption(
  text: string,
  variant: "load" | "new",
  actionId: string,
  onClick: () => void,
): HTMLButtonElement {
  const b = hit(text, actionId, onClick);
  b.classList.add("title-option", variant);
  return b;
}

const ui = (a: Assets, m: number) => a.ui("internal", m);

/**
 * The URL of the world's own title picture (`art.json` `screens` `TitleBackdrop`, served in the asset
 * index), or null for the engine's.
 */
export function titlePictureUrl(a: Pick<Assets, "index">): string | null {
  const screens = a.index.screens;
  const file =
    screens && Object.hasOwn(screens, "titlebackdrop") ? screens.titlebackdrop : undefined;
  return file ? ASSETS_URL + file : null;
}

/**
 * The remade title: a full-stage red-curtain backdrop with the Second Star Online logo
 * (`title/title-backdrop.webp`, drawn by `.title-backdrop`, named for screen readers by the game's
 * name), the two working choices as art, and a footer with the world's credit lines (Classic's
 * credit the original). The original's Game Setup, Server Editor and Exit art is not shown. A
 * world's own title picture (`titlePictureUrl`) covers the stage in place of the backdrop, centred,
 * and the choices and credits are shadowed so they read over any picture. The engine's backdrop
 * stays until the picture has loaded, so a picture that fails to load leaves the engine's.
 */
export function titleScreen(
  a: Assets,
  go: { load(): void; create(): void; sound(s: Sfx): void },
): Screen {
  const picture = titlePictureUrl(a);
  const backdrop = document.createElement("div");
  backdrop.className = "title-backdrop";
  backdrop.setAttribute("role", "img");
  backdrop.setAttribute("aria-label", gameName());
  const load = titleOption("Load Character", "load", "title-load-character", () => {
    go.sound(SOUND.click);
    go.load();
  });
  const create = titleOption("New Character", "new", "title-new-character", () => {
    go.sound(SOUND.newCharacter);
    go.create();
  });
  const footer = credits();
  if (picture) {
    const img = new Image();
    img.onload = () => {
      backdrop.classList.add("title-backdrop-own");
      backdrop.style.backgroundImage = `url(${JSON.stringify(picture)})`;
      for (const el of [load, create, footer]) {
        el.classList.add("title-over-picture");
      }
    };
    img.src = picture;
  }
  const items: StageItem[] = [
    { el: backdrop, x: 0, y: 0, w: 800, h: 600, z: 1 },
    { el: load, x: 240, y: 341.5, w: 320, h: 46, z: 20 },
    { el: create, x: 240, y: 394, w: 320, h: 46, z: 20 },
    { el: footer, ...CREDITS_BOX, z: 2 },
  ];
  return {
    items,
  };
}

export function loginScreen(
  a: Assets,
  go: { ok(name: string, password: string): void; cancel(): void; sound(s: Sfx): void },
  prefill = "",
): Screen {
  const name = field("text", "Name");
  const password = field("password", "Password");
  name.value = prefill;
  name.maxLength = 20;
  password.maxLength = 64;
  // OK clicks first; Enter in a field is the same button.
  const ok = () => {
    go.sound(SOUND.click);
    go.ok(name.value.trim(), password.value);
  };
  for (const f of [name, password]) {
    f.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        ok();
      }
    });
  }
  const items: StageItem[] = [
    { el: artImg(ui(a, 195), "Log in"), x: 289, y: 137, w: 258, h: 136, z: 3, art: true },
    { el: name, x: 409, y: 171, w: 94, h: 16, z: 5 },
    { el: password, x: 409, y: 195, w: 107, h: 16, z: 6 },
    { el: artImg(ui(a, 201)), x: 431, y: 231, w: 52, h: 24, z: 10, art: true },
    { el: artImg(ui(a, 202)), x: 488, y: 230, w: 45, h: 24, z: 11, art: true },
    // Cancel clicks first too.
    {
      el: hit("Cancel", "login-cancel", () => {
        go.sound(SOUND.click);
        go.cancel();
      }),
      x: 431,
      y: 231,
      w: 52,
      h: 24,
      z: 20,
    },
    {
      el: hit("OK", "login-submit", ok),
      x: 488,
      y: 230,
      w: 45,
      h: 24,
      z: 20,
    },
  ];
  return {
    items,
    onShow: () => (prefill ? password : name).focus(),
  };
}

export interface CreationValues {
  name: string;
  password: string;
  sex: Sex;
  head: number;
  classCode: number;
  str: number;
  sta: number;
  int: number;
  wis: number;
  dex: number;
}

const STAT_ROWS = [
  { key: "str", y: 158 },
  { key: "sta", y: 178 },
  { key: "int", y: 200 },
  { key: "wis", y: 220 },
  { key: "dex", y: 242 }, // labelled "Mysticism" on the art
] as const;

/** The rows 1.6's class list had room for, 15 px apart. */
const CLASS_ROWS = 3;
const CLASS_ROW_H = 15;
/** The sex radios: 1.6's two rows, 15 px apart, scrolling when the content offers more. */
const SEX_ROWS = 2;
const SEX_ROW_H = 15;

/** A label as part of an action id: "Fighter" → "fighter", "Dark Knight" → "dark-knight". */
function actionSlug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/**
 * Character creation (frame 26). The + and − buttons, the stat bars that slide 7 px per
 * point (I220/I221), the two head arrows, the sex and class radio buttons and the name and
 * password fields all behave as the original's scripts did; the server checks the result.
 */
export function creationScreen(
  a: Assets,
  go: { ok(v: CreationValues): void; cancel(): void; sound(s: Sfx): void },
): Screen {
  const v: CreationValues = {
    name: "",
    password: "",
    // The first sex offered and its first head (Classic: Male, Head1), and the first class offered.
    sex: SEXES[0]?.code ?? 1,
    head: SEXES[0]?.heads[0] ?? 1,
    classCode: 1, // the first class offered, below
    str: STAT_MIN,
    sta: STAT_MIN,
    int: STAT_MIN,
    wis: STAT_MIN,
    dex: STAT_MIN,
  };
  const items: StageItem[] = [];
  // A world that makes every character from one template (`creation.fixed`): no stats or class
  // to pick, only a name, a sex and a head; the server makes the rest.
  const fixed = fixedCreation();
  let fixedClass = "";
  const points = () => CREATION_POINTS - (v.str + v.sta + v.int + v.wis + v.dex - 5 * STAT_MIN);
  const pointsLabel = label("cc-points", "");
  const bars: HTMLImageElement[] = [];
  const nums: HTMLDivElement[] = [];
  const refreshStats = () => {
    if (fixed) {
      return;
    }
    pointsLabel.textContent = `Points remaining: ${points()}`;
    STAT_ROWS.forEach((row, i) => {
      const val = v[row.key];
      (nums[i] as HTMLDivElement).textContent = String(val);
      // The bar's locH starts at 72 and moves 7 px per point.
      (bars[i] as HTMLImageElement).style.transform = `translateX(${7 * (val - STAT_MIN)}px)`;
    });
  };

  items.push({
    el: artImg(ui(a, 155), "Character creation"),
    x: -28,
    y: 93,
    w: 749,
    h: 230,
    z: 1,
    art: true,
  });
  if (fixed) {
    // Over the stat rows, which have nothing to set: what the world gives everyone.
    const note = label("cc-fixed", "");
    note.setAttribute("role", "note");
    const cls = START_CLASSES.find((c) => c.code === fixed.classCode)?.label ?? "";
    note.textContent = `Every new character starts the same${cls ? `, as a ${cls}` : ""}. Choose a name, a sex and a head.`;
    fixedClass = cls;
    // The backdrop's stat bars and their names, covered (its x 112-418, y 147-272).
    items.push({ el: note, x: 112, y: 147, w: 306, h: 125, z: 30 });
  }
  STAT_ROWS.forEach((row, i) => {
    if (fixed) {
      return;
    }
    const bar = artImg(ui(a, 183));
    bars.push(bar);
    items.push({ el: bar, x: 0, y: row.y - 6, w: 145, h: 13, z: 0 });
    const num = label("cc-stat", "");
    nums.push(num);
    items.push({ el: num, x: 244, y: row.y - 5, w: 34, h: 15, z: 390 + i });
    const plus = artImg(ui(a, 218));
    const minus = artImg(ui(a, 219));
    items.push({ el: plus, x: 286, y: row.y - 6, w: 11, h: 11, z: 40 + i * 3, art: true });
    items.push({ el: minus, x: 120, y: row.y - 6, w: 11, h: 11, z: 41 + i * 3, art: true });
    // The plus buttons are on channels 40/43/46/49/52, the minus buttons on 41/44/47/50/53 (score
    // frame 25).
    const inc = hit(`More ${row.key}`, `creation-increase-${row.key}`, () => {
      if (points() > 0 && v[row.key] < STAT_MAX) {
        v[row.key] += 1;
      }
      refreshStats();
    });
    const dec = hit(`Less ${row.key}`, `creation-decrease-${row.key}`, () => {
      if (v[row.key] > STAT_MIN) {
        v[row.key] -= 1;
      }
      refreshStats();
    });
    items.push({ el: inc, x: 282, y: row.y - 10, w: 19, h: 19, z: 100 });
    items.push({ el: dec, x: 116, y: row.y - 10, w: 19, h: 19, z: 100 });
  });
  if (!fixed) {
    items.push({ el: pointsLabel, x: 136, y: 257, w: 146, h: 16, z: 38 });
  }

  // Body preview (Internal #159) and the chosen head (Characters HEAD<n>-F2-S).
  const preview = document.createElement("canvas");
  preview.width = 46;
  preview.height = 45;
  preview.className = "art";
  const drawHead = () => {
    const c = preview.getContext("2d");
    if (!c) {
      return;
    }
    c.clearRect(0, 0, 46, 45);
    c.imageSmoothingEnabled = false;
    drawSprite(c, a, "paperdoll", `Head${v.head}-F2-S`, 0, 0, true);
  };
  void a.loadGroup("paperdoll").then(drawHead);
  items.push({ el: artImg(ui(a, 159)), x: 438, y: 202, w: 46, h: 45, z: 17 });
  items.push({ el: preview, x: 438, y: 202, w: 46, h: 45, z: 18 });
  const stepHead = (step: typeof nextHead) => () => {
    v.head = step(v.sex, v.head);
    drawHead();
  };
  items.push({ el: artImg(ui(a, 197)), x: 433, y: 252, w: 29, h: 23, z: 28, art: true });
  items.push({ el: artImg(ui(a, 198)), x: 459, y: 252, w: 30, h: 23, z: 29, art: true });
  items.push({
    el: hit("Previous head", "creation-previous-head", stepHead(prevHead)),
    x: 433,
    y: 252,
    w: 29,
    h: 23,
    z: 100,
  });
  items.push({
    el: hit("Next head", "creation-next-head", stepHead(nextHead)),
    x: 459,
    y: 252,
    w: 30,
    h: 23,
    z: 100,
  });

  // Radio buttons: member 62 = selected, 63 = not (I64-I68).
  const radio = () => artImg(ui(a, 63));
  // The sexes the content offers. Classic's Male and Female are the backdrop's own words beside
  // 1.6's two radios; any other list is written over them, scrolling past two rows.
  const sexes = SEXES;
  const sexesAreArt =
    sexes.length === 2 &&
    sexes[0]?.label.toLowerCase() === "male" &&
    sexes[1]?.label.toLowerCase() === "female";
  const sexRadios = sexes.map(() => radio());
  // The classes the content offers, in its order: Classic's Fighter, Ranger, Mage (field Internal
  // #196). fighter on channel 22, ranger on 24, mage on 23 (score frame 25). The fourth radio,
  // business (channel 25), sits off-stage at (189, 638) and nothing moves it.
  const offered = START_CLASSES;
  const classRadios = offered.map(() => radio());
  const applyClass = (c: (typeof offered)[number] | undefined) => {
    if (fixed) {
      v.classCode = fixed.classCode;
      Object.assign(v, fixed.stats);
      return;
    }
    v.classCode = c?.code ?? 1;
    if (c?.recommendedStats) {
      Object.assign(v, c.recommendedStats);
    }
    refreshStats();
  };
  applyClass(offered[0]);
  const refreshRadios = () => {
    sexRadios.forEach((r, i) => {
      r.src = ui(a, v.sex === sexes[i]?.code ? 62 : 63);
    });
    classRadios.forEach((r, i) => {
      r.src = ui(a, v.classCode === offered[i]?.code ? 62 : 63);
    });
  };
  const setSex = (sex: Sex) => {
    v.sex = sex;
    v.head = headsOf(sex)[0] ?? v.head; // the sex's first head: Classic's male HEAD1, female HEAD2
    refreshRadios();
    drawHead();
  };
  if (sexesAreArt) {
    sexRadios.forEach((r, i) => {
      const sex = sexes[i];
      items.push({ el: r, x: 426, y: 153 + i * 15, w: 12, h: 12, z: 20 + i });
      items.push({
        el: hit(sex?.label ?? "", `creation-${actionSlug(sex?.label ?? "")}`, () =>
          setSex(sex?.code ?? 1),
        ),
        x: 424,
        y: 151 + i * 15,
        w: 50,
        h: 15,
        z: 100,
      });
    });
  } else {
    // Over the backdrop's MALE and FEMALE: the content's names, two rows, scrolling beyond.
    const sexList = document.createElement("div");
    sexList.className = "cc-sex-list";
    sexList.classList.toggle("cc-sex-scroll", sexes.length > SEX_ROWS);
    sexes.forEach((sex, i) => {
      const r = sexRadios[i] as HTMLImageElement;
      r.style.position = "absolute";
      r.style.left = "2px";
      r.style.top = `${2 + i * SEX_ROW_H}px`;
      const name = label("cc-sex", sex.label);
      name.style.top = `${i * SEX_ROW_H}px`;
      const pick = hit(sex.label, `creation-${actionSlug(sex.label)}`, () => setSex(sex.code));
      pick.style.position = "absolute";
      pick.style.left = "0";
      pick.style.top = `${i * SEX_ROW_H}px`;
      pick.style.width = "100%";
      pick.style.height = `${SEX_ROW_H}px`;
      sexList.append(r, name, pick);
    });
    items.push({ el: sexList, x: 424, y: 151, w: 98, h: SEX_ROWS * SEX_ROW_H + 2, z: 20 });
  }
  // The class list holds 1.6's three rows; more classes scroll within them.
  const classList = document.createElement("div");
  classList.className = "cc-class-list";
  classList.classList.toggle("cc-class-scroll", offered.length > CLASS_ROWS);
  const inList = (el: HTMLElement, x: number, y: number, w: number, h: number, z: number) => {
    el.style.position = "absolute";
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.style.width = `${w}px`;
    el.style.height = `${h}px`;
    el.style.zIndex = String(z);
    classList.append(el);
  };
  const classText = label("cc-classes", "");
  for (const [i, c] of offered.entries()) {
    if (i > 0) {
      classText.append(document.createElement("br"));
    }
    classText.append(c.label);
  }
  inList(classText, 20, 0, 90, CLASS_ROW_H * Math.max(CLASS_ROWS, offered.length) + 3, 26);
  classRadios.forEach((r, i) => {
    const c = offered[i];
    inList(r, 2, 2 + i * CLASS_ROW_H, 12, 12, 22 + i);
    inList(
      hit(c?.label ?? "", `creation-class-${actionSlug(c?.label ?? "")}`, () => {
        applyClass(c);
        refreshRadios();
      }),
      0,
      i * CLASS_ROW_H,
      110,
      CLASS_ROW_H,
      100,
    );
  });
  // Above the backdrop (channel 1), so a scrolling list's bar shows; its rows keep their order. A
  // template world has no class to pick: the list is covered.
  if (fixed) {
    items.push({
      el: label("cc-classes cc-fixed-class", fixedClass),
      x: 524,
      y: 223,
      w: 110,
      h: CLASS_ROWS * CLASS_ROW_H + 3,
      z: 22,
    });
  } else {
    items.push({ el: classList, x: 524, y: 223, w: 110, h: CLASS_ROWS * CLASS_ROW_H + 3, z: 22 });
  }

  const name = field("text", "Name");
  name.maxLength = 20;
  const password = field("password", "Password");
  password.autocomplete = "new-password";
  password.maxLength = 64;
  items.push({ el: name, x: 586, y: 150, w: 83, h: 14, z: 4 });
  items.push({ el: password, x: 586, y: 175, w: 80, h: 16, z: 5 });

  const submit = () => go.ok({ ...v, name: name.value.trim(), password: password.value });
  items.push({ el: artImg(ui(a, 193)), x: 584, y: 275, w: 74, h: 48, z: 15, art: true });
  items.push({ el: artImg(ui(a, 192)), x: 663, y: 275, w: 52, h: 40, z: 14, art: true });
  // Cancel clicks. OK uses the create-user behavior on channel 14; the member's own handler
  // names an invalid event, so it never runs. OK and the other controls are silent.
  const cancel = () => {
    go.sound(SOUND.click);
    go.cancel();
  };
  items.push({
    el: hit("Cancel", "creation-cancel", cancel),
    x: 584,
    y: 275,
    w: 74,
    h: 48,
    z: 100,
  });
  items.push({ el: hit("OK", "creation-submit", submit), x: 663, y: 275, w: 52, h: 40, z: 100 });

  refreshRadios();
  return {
    items,
    onShow: () => name.focus(),
  };
}
