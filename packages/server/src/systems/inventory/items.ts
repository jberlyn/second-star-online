/**
 * Item intents on the server. Each handler runs the original client's gates in their order and then
 * the server's own handler, against server state only: the item comes from the bag slot, the tile
 * from the player's position, the target from the map.
 */
import {
  ACTION_PAUSE,
  addSlotFor,
  amountPath,
  arrangeBag,
  artRef,
  assassinOn,
  bagText,
  blocksMonster,
  blocksPlayer,
  checkEquip,
  clickGate,
  content,
  crystalPile,
  ctrlGate,
  type DeltaEvent,
  deedUse,
  dropRefusal,
  EQUIP_FIELD,
  EQUIP_TEXT,
  type EquipSlot,
  equipped,
  FACING_DELTA,
  filledLines,
  fixedInPlace,
  goldPileName,
  groundLayer,
  groundTipName,
  hasBehaviour,
  invAdd,
  invDelSlot,
  isCrystal,
  isFurniture,
  isGoldName,
  isQuestBound,
  isWalkable,
  itemLabel,
  itemRequirementRefusal,
  kitTileOk,
  lingoContains,
  lingoEq,
  MAP_HEIGHT,
  MAP_WIDTH,
  menuAction,
  NEWS_TEXT,
  NOTHING,
  PICKUP_TEXT,
  PIG_TEXT,
  pileToItem,
  QUEST_BOUND_TEXT,
  type Rng,
  SCORES_PAUSE,
  SCORES_TEXT,
  STATUE_PAUSE,
  scoresBlock,
  seedTile,
  standName,
  stationAt,
  stationOpenedBy,
  USE_TEXT,
  useDeferred,
  useItem,
} from "@secondstaronline/shared";

import { logActivity, logWorld } from "../admin/activity.ts";
import { bjSit } from "../casino/blackjack.ts";
import { ckSit } from "../casino/checkers.ts";
import type { CasinoDeps } from "../casino/index.ts";
import { slotOpen } from "../casino/slots.ts";
import { plantSeeds } from "../crafting/gather.ts";
import { openRecipeWindow, readRecipeBook } from "../crafting/recipes.ts";
import { depositContainer, dropRoute, openContainer } from "../economy/containers.ts";
import { giveGoldToNpc } from "../economy/intents.ts";
import { questGive } from "../economy/quests.ts";
import type { ShopLedger } from "../economy/shop.ts";
import { depositVault, openVault } from "../economy/vault.ts";
import { switchClick, useKey } from "../housing/doors.ts";
import { dropFlag, useDeed } from "../housing/houses.ts";
import { type ArtStore, useCanvas, useFilm, viewArt } from "../mail/art.ts";
import { type BoardStore, boardOpen } from "../mail/boards.ts";
import { type MailStore, mailOpen } from "../mail/mail.ts";
import { type NewspaperStore, readNewspaper } from "../mail/newspapers.ts";
import { ctrlPig, goldTarget } from "../monsters/npc.ts";
import { statueLines } from "../social/assassin.ts";
import { guildCenterClick } from "../social/guilds.ts";
import { npcBlocked, releaseMonster } from "../spells/cast.ts";
import { argonsFist } from "../spells/collide.ts";
import { isBook, readBook } from "../spells/learn.ts";
import { unboardVehicle, vehicleClick, vehicleDeed } from "../vehicles/vehicles.ts";
import { offeringDrop } from "../world/events.ts";
import {
  type GroundItem,
  groundView,
  type Outgoing,
  type Player,
  type Room,
  statsOf,
  type World,
  type WorldMap,
} from "../world/world.ts";

export const DROP_TEXT = {
  crowded: "You begin to drop this but realize the floor is too crowded.",
  blocked: "You begin to drop this but realize that something is blocking the floor.",
} as const;

export const GIVE_TEXT = {
  cannot: "You cannot give this.",
  offer: (item: string, to: string) => `*** You offer the ${item} to ${to}.`,
  /** A give of more than one ("*** You offer 3 Long Sword to Bob."). */
  offerMany: (n: number, item: string, to: string) => `*** You offer ${n} ${item} to ${to}.`,
  /** Drop or Give asked for more of an item than the stack holds. */
  notEnoughItems: (item: string) => `You don't have that many of the ${item}!`,
  noOne: "*** You must be standing in front of someone to give them this.",
  /** A single item, `#` number stripped ("a Painting"). */
  receiving: (giver: string, item: string) => `${giver} is giving you a ${item}.`,
  /** A pile of gold or crystals, named with its amount ("50 Gold", "5 Blue Crystal"). */
  receivingPile: (giver: string, pile: string) => `${giver} is giving you ${pile}.`,
  /** 1.6 left the crystals out ("Offering the  to Bob"). */
  offerCrystals: (pile: string, to: string) => `*** Offering the ${pile} to ${to}.`,
  notEnough: "You don't have enough crystals!",
  /** The NPC gold line's wording; 1.6 named only the amount ("Offering the 50 to Bob"). */
  offerGold: (n: number, to: string) => `*** Offering the ${n} gold to ${to}.`,
  notEnoughGold: "You don't have enough gold!",
} as const;

/** How many items one tile holds before a player's drop finds the floor too crowded. */
export const TILE_ITEM_CAP = 10;

/**
 * Ticks between a give's drop and the target's grab (`balance.timings.giveGrabFrames`; Classic 60,
 * 3 s, as 1.6's 180 frames of 1/60 s).
 */
export function giveGrabFrames(): number {
  return content().balance.timings.giveGrabFrames;
}

export interface ItemCtx {
  world: World;
  rng: Rng;
  /** Wall-clock ms (loot decay). */
  now: number;
  /** An NPC's shop ledger, loaded or made from its template; null with no file. */
  shop?(npc: string): ShopLedger | null;
  /** Mailboxes and message boards as rows; absent in tests that do not use them. */
  mail?: MailStore;
  boards?: BoardStore;
  /** Art and newspapers as rows; absent in tests that do not use them. */
  art?: ArtStore;
  newspapers?: NewspaperStore;
  /** A map's roster slots changed outside the tick (a pig grab): write them. */
  slotsChanged?(map: WorldMap): void;
  /** For an offering's warp: the map, and the casino a map change settles. */
  loadMap?(name: string): WorldMap | null;
  casino?: CasinoDeps;
}

/** What an intent produced: chat lines and events for the map. */
export class ItemOut {
  readonly out: Outgoing[] = [];
  constructor(private readonly room: Room) {}
  tell(p: Player, text: string): void {
    this.out.push({ to: p.id, msg: { t: "chat", text, color: 0 } });
  }
  /** An event for everyone on the map. */
  all(ev: DeltaEvent): void {
    for (const o of this.room.players) {
      this.out.push({ to: o.id, msg: { t: "delta", events: [ev] } });
    }
  }
}

const busy = (p: Player) => p.deadLock > 0 || p.loading > 0;
/**
 * Use, Equip, Drop, a click and Ctrl wait out the item-action pause and exit while a window holds
 * the input lock (1.6's Ctrl ignored the lock, so it worked behind an open window and reopened an
 * open mailbox).
 */
const paused = (p: Player) => busy(p) || p.itemPause > 0 || p.keyLock;

function faced(p: Player): { x: number; y: number } {
  const [dx, dy] = FACING_DELTA[p.facing];
  return { x: p.x + dx, y: p.y + dy };
}

/** Puts an item on the ground and records it for the database. */
export function addGround(
  ctx: ItemCtx,
  room: Room,
  io: ItemOut,
  g: Omit<GroundItem, "id">,
): GroundItem {
  const item: GroundItem = { id: Bun.randomUUIDv7(), ...g };
  room.map.ground.push(item);
  ctx.world.groundLog.push({ mapId: room.map.id, add: item });
  io.all({ e: "gadd", item: groundView(item) });
  return item;
}

export function removeGround(ctx: ItemCtx, room: Room, io: ItemOut, id: string): void {
  const i = room.map.ground.findIndex((g) => g.id === id);
  if (i < 0) {
    return;
  }
  room.map.ground.splice(i, 1);
  ctx.world.groundLog.push({ mapId: room.map.id, del: id });
  io.all({ e: "gdel", id });
}

const changed = (p: Player) => {
  p.invDirty = true;
};

// ---- use -------------------------------------------------------------------------------

/** The Use button. Deferred items (film, canvas, maps…) do nothing yet. */
export function useIntent(ctx: ItemCtx, room: Room, p: Player, slot: number): Outgoing[] {
  const io = new ItemOut(room);
  const line = p.char.bag[slot - 1];
  if (paused(p) || !line) {
    return io.out;
  }
  // What content says the item needs before anything uses it (`item-rules.json` `requires`).
  const needs = itemRequirementRefusal(line.item, "use", {
    level: p.char.vitals.level,
    skills: p.char.skills,
    classCode: p.char.classCode,
  });
  if (needs !== null) {
    io.tell(p, needs);
    return io.out;
  }
  // A recipe book teaches its recipes, and a crafting tool opens its recipe station (issue #45).
  const book = readRecipeBook(p, line.item);
  if (book) {
    for (const l of book.lines) {
      io.tell(p, l);
    }
    if (book.consume) {
      logActivity(ctx.world, p, "use", { item: line.item, qty: -1, details: { learned: true } });
      invDelSlot(p.char.bag, slot - 1, 1);
      changed(p);
    }
    return io.out;
  }
  const opens = stationOpenedBy(line.item);
  if (opens) {
    io.out.push(...openRecipeWindow(p, opens));
    return io.out;
  }
  // Seeds are planted on the faced tile, and used up only when they take.
  if (seedTile(line.item)) {
    const r = plantSeeds(ctx.world, room, p, line.item);
    io.out.push(...r.out);
    if (r.planted) {
      logActivity(ctx.world, p, "use", { item: line.item, qty: -1, details: { planted: true } });
      invDelSlot(p.char.bag, slot - 1, 1);
      changed(p);
    }
    return io.out;
  }
  // A vehicle deed builds an Airship on the faced landing pad or a ship on the faced water.
  const deedKind = deedUse(line.item);
  if (deedKind?.kind === "vehicle") {
    return vehicleDeed(ctx, room, p, slot, deedKind.vehicle);
  }
  // A house deed starts placement.
  const deed = useDeed(p, slot, line.item);
  if (deed) {
    return deed;
  }
  // A key (the item name contains "Key").
  if (useKey(ctx, room, io, p, slot, line.item)) {
    return io.out;
  }
  // A film or canvas (their behaviours), then a Painting and Photo, in 1.6's order.
  if (hasBehaviour(line.item, "film") || hasBehaviour(line.item, "canvas")) {
    const r = hasBehaviour(line.item, "canvas") ? useCanvas(p) : useFilm(p);
    io.out.push(...r.out);
    if (r.consume) {
      logActivity(ctx.world, p, "use", { item: line.item, qty: -1 });
      invDelSlot(p.char.bag, slot - 1, 1);
      changed(p);
    }
    return io.out;
  }
  if (artRef(line.item)) {
    if (ctx.art) {
      io.out.push(...viewArt(p, line.item, ctx.art, "bag"));
    }
    return io.out;
  }
  if (useDeferred(line.item)) {
    return io.out;
  }
  // A book is read.
  if (isBook(line.item)) {
    const { item, qty } = line;
    for (const text of readBook(p, slot - 1, ctx.rng)) {
      io.tell(p, text);
    }
    if (p.char.bag[slot - 1] !== line || line.qty < qty) {
      logActivity(ctx.world, p, "use", { item, qty: -1 });
    }
    return io.out;
  }
  const v = p.char.vitals;
  const r = useItem(
    line.item,
    { hp: v.hp, hpMax: v.hpMax, sp: v.sp, spMax: v.spMax, hunger: p.char.hunger },
    ctx.rng,
  );
  for (const text of r.lines) {
    io.tell(p, text);
  }
  if (!r.consume) {
    return io.out;
  }
  v.hp = r.hp;
  v.sp = r.sp;
  p.char.hunger = r.hunger;
  p.vitalsDirty = true;
  if (r.argon) {
    argonsFist(p);
  }
  logActivity(ctx.world, p, "use", { item: line.item, qty: -1 });
  invDelSlot(p.char.bag, slot - 1, 1);
  changed(p);
  return io.out;
}

// ---- equip and unequip -----------------------------------------------------------------

/**
 * The Equip button: one unit moves into the derived slot. Whatever the slot held goes back into the
 * bag, so a swap needs room for it (1.6 refused an occupied slot).
 */
export function equipIntent(ctx: ItemCtx, room: Room, p: Player, slot: number): Outgoing[] {
  const io = new ItemOut(room);
  const line = p.char.bag[slot - 1];
  // Items whose menu shows Cook/Mix/Build/Smith/Storage have no Equip button.
  if (paused(p) || !line || menuAction(line.item) !== "Equip") {
    return io.out;
  }
  const c = checkEquip(line.item, {
    str: statsOf(p).str,
    wanted: p.char.wanted,
    equip: p.char.equip,
    classCode: p.char.classCode,
    level: p.char.vitals.level,
    skills: p.char.skills,
  });
  if (!c.ok) {
    io.tell(p, c.text);
    return io.out;
  }
  const field = EQUIP_FIELD[c.slot];
  const worn = p.char.equip[field];
  const swap = !lingoEq(worn, NOTHING);
  // The worn item needs a stack, an empty line, or the line the new item leaves.
  if (swap && line.qty > 1 && addSlotFor(p.char.bag, worn) < 0) {
    io.tell(p, EQUIP_TEXT.swapFull);
    return io.out;
  }
  const item = line.item;
  invDelSlot(p.char.bag, slot - 1, 1);
  if (swap) {
    invAdd(p.char, worn, 1, ctx.rng);
  }
  p.char.equip[field] = item;
  changed(p);
  p.lookDirty = true;
  return io.out;
}

/** A click on the × beside an equipment box. */
export function unequipIntent(ctx: ItemCtx, room: Room, p: Player, slot: EquipSlot): Outgoing[] {
  const io = new ItemOut(room);
  const item = equipped(p.char.equip, slot);
  // The input lock, Ctrl's item-action pause and the empty slot exit first.
  if (paused(p) || lingoEq(item, NOTHING)) {
    return io.out;
  }
  const bag = p.char.bag;
  // `flinv`: no empty line and the bag text does not contain the name.
  if (filledLines(bag) >= bag.length && !lingoContains(bagText(bag), item)) {
    io.tell(p, EQUIP_TEXT.full);
    return io.out;
  }
  const r = invAdd(p.char, item, 1, ctx.rng);
  if (r.kind === "full") {
    // InvAdd found no exact stack and no line: nothing is written.
    return io.out;
  }
  p.char.equip[EQUIP_FIELD[slot]] = NOTHING;
  changed(p);
  p.lookDirty = true;
  return io.out;
}

// ---- drop ------------------------------------------------------------------------------

/**
 * Dropping an item that releases a monster (Classic: a Pig): a live monster of the item's name is
 * summoned on the faced tile. Every test the summon makes runs before the item leaves the bag, so a
 * refused one stays in the bag (1.6 took it first and lost it on a
 * tile monsters cannot stand on, or above the top row).
 */
function releaseDrop(
  ctx: ItemCtx,
  room: Room,
  io: ItemOut,
  p: Player,
  slot: number,
  monster: string,
): Outgoing[] {
  // Monster slots 1-4 all live (sprites 180-183; slot 5 is never counted).
  if (room.map.slots.every((s) => s.live !== null)) {
    io.tell(p, PIG_TEXT.crowded);
    return io.out;
  }
  const t = faced(p);
  if (
    t.x > MAP_WIDTH ||
    t.x < 1 ||
    t.y > MAP_HEIGHT ||
    t.y < 1 ||
    npcBlocked(room.map.walk, t.x, t.y)
  ) {
    io.tell(p, PIG_TEXT.blocked);
    return io.out;
  }
  // No pause is set here: 1.6's item-action pause and modify flag are cleared by the reply's `inx`.
  const r = releaseMonster(room, monster, t.x, t.y, ctx.rng);
  if (!r.changed) {
    io.tell(p, PIG_TEXT.blocked);
    return io.out;
  }
  logActivity(ctx.world, p, "drop", {
    item: p.char.bag[slot - 1]?.item,
    qty: -1,
    details: { as: "monster" },
  });
  invDelSlot(p.char.bag, slot - 1, 1);
  changed(p);
  io.out.push(...r.out);
  return io.out;
}

/**
 * Whether a player's drop of one more item finds the faced tile too crowded: something on it stands
 * in the way, or it already holds `TILE_ITEM_CAP` items. 1.6 refused any tile holding an item.
 */
function tileCrowded(room: Room, x: number, y: number): boolean {
  const here = room.map.ground.filter((g) => g.x === x && g.y === y);
  return here.length >= TILE_ITEM_CAP || here.some((g) => blocksMonster(g.item));
}

/**
 * The Drop button: `n` of the stack (the client asks how many when it holds more than one; 1.6
 * always dropped one) onto the faced tile as one pile, or into a vault or container.
 */
export function dropIntent(ctx: ItemCtx, room: Room, p: Player, slot: number, n = 1): Outgoing[] {
  const io = new ItemOut(room);
  const line = p.char.bag[slot - 1];
  // A quest item stays in the bag: not dropped, offered, or put in a vault or container.
  if (line && isQuestBound(line.item)) {
    io.tell(p, QUEST_BOUND_TEXT);
    return io.out;
  }
  if (line && !busy(p) && line.qty < n && !isCrystal(line.item)) {
    io.tell(p, GIVE_TEXT.notEnoughItems(itemLabel(line.item)));
    return io.out;
  }
  // With a vault or container window open, Drop puts the item into it (in 1.6 the window's key
  // lock made the bag ignore clicks, so nothing could be stored until a take freed the keys).
  if (line && !busy(p) && !isCrystal(line.item)) {
    if (p.vaultOpen) {
      io.out.push(...depositVault(ctx.world, p, slot, n));
      return io.out;
    }
    if (p.container) {
      io.out.push(...depositContainer(ctx.world, p, slot, p.container.name, n));
      return io.out;
    }
  }
  // The bag takes no click while a window holds the keys.
  if (busy(p) || p.keyLock || !line) {
    return io.out;
  }
  const name = line.item;
  // The do-not-drop flag is cleared, then set by the house test for the six furniture items,
  // before Drop's pause gates: placed only where the header names you.
  p.headFlag = 0;
  if (isFurniture(name)) {
    p.headFlag = dropFlag(ctx.world, p);
    if (p.headFlag === 1) {
      io.tell(p, content().houses.furnitureDrop.text);
      return io.out;
    }
  }
  if (paused(p)) {
    return io.out;
  }
  // Crystals belong to the amount dialog.
  if (isCrystal(name)) {
    return io.out;
  }
  // Aboard a vehicle nothing leaves the bag, a Pig included: not from the sky, not into the
  // ocean. The gold and crystal dialogs refuse the same way.
  if (p.vehicle) {
    io.tell(p, dropRefusal(p.vehicle));
    return io.out;
  }
  if (p.stepFrames > 0) {
    return io.out; // mid-step: silent
  }
  // An item that releases a monster (Classic: the Pig) after the pause, vehicle and mid-step tests
  // like every other item (1.6 tested it first, so pigs dropped when nothing else could). With no
  // monster of its name it drops as an item.
  if (hasBehaviour(name, "releasesMonster") && content().monster(name)) {
    return releaseDrop(ctx, room, io, p, slot, name);
  }
  const t = faced(p);
  // An offering (issue #3): the item dropped onto a placed item that takes it (Classic: an orb on
  // an orb platform) runs it instead, and only one of the stack is offered.
  const offered = offeringDrop(ctx.world, room, p, slot, t, {
    rng: ctx.rng,
    ...(ctx.loadMap ? { loadMap: ctx.loadMap } : {}),
    ...(ctx.casino ? { casino: ctx.casino } : {}),
  });
  if (offered) {
    return offered;
  }
  // The first item on the faced tile decides (sprites 158-177 in order): a house or guild vault, a
  // `Cabinet#`, `Crate#` or `Cauldron#`, the Gold, Steel, Water, Emerald, Dark or Wind Chest (1.6
  // left the Wind Chest out), or the Vault takes the item; a plain "Crate" stands in the way, so
  // the floor is too crowded. Ordinary items share a tile.
  const first = room.map.ground.find((g) => g.x === t.x && g.y === t.y);
  const route = first ? dropRoute(first) : null;
  if (first && hasBehaviour(first.item, "personalVault")) {
    io.out.push(...depositVault(ctx.world, p, slot, n));
    return io.out;
  }
  if (route !== null) {
    io.out.push(...depositContainer(ctx.world, p, slot, route, n));
    return io.out;
  }
  if (tileCrowded(room, t.x, t.y)) {
    io.tell(p, DROP_TEXT.crowded);
    return io.out;
  }
  if (t.x < 1 || t.x > MAP_WIDTH || t.y < 1 || t.y > MAP_HEIGHT) {
    return io.out; // off the screen: silent
  }
  if (!isWalkable(room.map.walk, t.x, t.y)) {
    io.tell(p, DROP_TEXT.blocked);
    return io.out;
  }
  // A newspaper kit (the `newspaperKit` behaviour) needs the faced tile's layer-1 code `K2`, and
  // the item put down is `<owner>'s Newspaper`.
  let placed = name;
  // A stand or a piece of furniture is placed one at a time.
  let qty = isFurniture(name) ? 1 : n;
  if (hasBehaviour(name, "newspaperKit")) {
    if (!kitTileOk(room.map.layers[0], t.x, t.y)) {
      io.tell(p, NEWS_TEXT.noStand);
      return io.out;
    }
    placed = standName(p.name);
    qty = 1;
  }
  addGround(ctx, room, io, {
    item: placed,
    ...(qty > 1 ? { qty } : {}),
    x: t.x,
    y: t.y,
    kind: "drop",
    expiresAt: null,
    droppedBy: { id: p.id, name: p.name },
  });
  const at = { map: p.map.name, x: t.x, y: t.y };
  if (placed === name) {
    logActivity(ctx.world, p, "drop", { item: name, qty: -qty, at });
  } else {
    // The kit is used up: the stand it puts down is an owned fixture, not an item (issue #35).
    logActivity(ctx.world, p, "use", { item: name, qty: -qty, at, details: { stand: placed } });
  }
  invDelSlot(p.char.bag, slot - 1, qty);
  changed(p);
  return io.out;
}

// ---- arrange ---------------------------------------------------------------------------

/**
 * Drag to rearrange (1.6 had none): bag slots `from` and `to` (1-based) change places. Refused
 * silently while dead or loading, and during a trade, whose offer names its lines by slot.
 */
export function arrangeIntent(p: Player, from: number, to: number): Outgoing[] {
  if (busy(p) || p.trade || !arrangeBag(p.char.bag, from - 1, to - 1)) {
    return [];
  }
  changed(p);
  return [];
}

// ---- give ------------------------------------------------------------------------------

/** The standing player on a tile, other than `p` (the sprite-pixel test). */
function playerOn(room: Room, p: Player, x: number, y: number): Player | null {
  return room.players.find((o) => o !== p && o.stepFrames === 0 && o.x === x && o.y === y) ?? null;
}

/**
 * A monster or NPC standing one, then two tiles ahead wins first (the give-to-NPC check; the gold
 * dialog's sprite-pixel test).
 */
function monsterAhead(room: Room, p: Player): boolean {
  return goldTarget(room, p) !== null;
}

/**
 * The Give button: `n` of the stack (1.6 always gave one) go onto the target's tile as one pile, and
 * the target grabs it 60 frames later.
 */
export function giveIntent(ctx: ItemCtx, room: Room, p: Player, slot: number, n = 1): Outgoing[] {
  const io = new ItemOut(room);
  const line = p.char.bag[slot - 1];
  if (busy(p) || p.keyLock || !line || isCrystal(line.item)) {
    return io.out;
  }
  // A quest item is given to no one, player or NPC.
  if (isQuestBound(line.item)) {
    io.tell(p, QUEST_BOUND_TEXT);
    return io.out;
  }
  if (isFurniture(line.item)) {
    io.tell(p, GIVE_TEXT.cannot);
    return io.out;
  }
  if (line.qty < n) {
    io.tell(p, GIVE_TEXT.notEnoughItems(itemLabel(line.item)));
    return io.out;
  }
  // A monster or NPC one, then two tiles ahead takes it as a quest give: one item, whatever the
  // amount, since a quest takes one.
  const npc = goldTarget(room, p)?.live?.name;
  if (npc !== undefined) {
    return [...io.out, ...questGive(ctx.world, p, slot - 1, npc, ctx.rng)];
  }
  const t = faced(p);
  const target = p.stepFrames === 0 ? playerOn(room, p, t.x, t.y) : null;
  if (!target) {
    io.tell(p, GIVE_TEXT.noOne);
    return io.out;
  }
  io.tell(
    p,
    n > 1
      ? GIVE_TEXT.offerMany(n, itemLabel(line.item), target.name)
      : GIVE_TEXT.offer(itemLabel(line.item), target.name),
  );
  const g = addGround(ctx, room, io, {
    item: line.item,
    ...(n > 1 ? { qty: n } : {}),
    x: target.x,
    y: target.y,
    kind: "drop",
    expiresAt: null,
    droppedBy: { id: p.id, name: p.name },
  });
  logActivity(ctx.world, p, "give", { other: target, item: line.item, qty: -n });
  invDelSlot(p.char.bag, slot - 1, n);
  changed(p);
  ctx.world.gives.push({
    at: ctx.world.tickNo + giveGrabFrames(),
    giver: p.id,
    giverName: p.name,
    target: target.id,
    mapId: room.map.id,
    groundId: g.id,
  });
  return io.out;
}

// ---- crystals --------------------------------------------------------------------------

/**
 * The crystal dialog's OK (C120), opened by the bag's Drop or Give: Give hands them to the player on
 * the faced tile, Drop puts them on it. 1.6 ignored the button and gave whenever a player stood in
 * front.
 */
export function crystalsIntent(
  ctx: ItemCtx,
  room: Room,
  p: Player,
  slot: number,
  n: number,
  mode: "drop" | "give",
): Outgoing[] {
  const io = new ItemOut(room);
  const line = p.char.bag[slot - 1];
  if (busy(p) || !line || !isCrystal(line.item)) {
    return io.out;
  }
  // A quest item stays in the bag, crystals too.
  if (isQuestBound(line.item)) {
    io.tell(p, QUEST_BOUND_TEXT);
    return io.out;
  }
  const t = faced(p);
  const ahead = p.stepFrames === 0 ? playerOn(room, p, t.x, t.y) : null;
  const target = mode === "give" ? ahead : null;
  const pile = `${n} ${line.item}`;
  const path = amountPath({
    gold: false,
    enough: line.qty >= n,
    playerAhead: target !== null,
    monsterAhead: false,
  });
  if (path === "short") {
    // Before the path split, so a short drop also says this; the drop's own "…to drop!" test can
    // never fail after it.
    io.tell(p, GIVE_TEXT.notEnough);
    return io.out;
  }
  // With a vault or container window open, the drop puts the crystals into it, one line each,
  // as many as fit, as Drop does with any other stack (in 1.6 the window's key lock made the bag
  // ignore the dialog, and the pile went on the tile, which the vault itself blocks).
  if (mode === "drop" && p.vaultOpen) {
    io.out.push(...depositVault(ctx.world, p, slot, n));
    return io.out;
  }
  if (mode === "drop" && p.container) {
    io.out.push(...depositContainer(ctx.world, p, slot, p.container.name, n));
    return io.out;
  }
  if (mode === "give" && !target) {
    io.tell(p, GIVE_TEXT.noOne);
    return io.out;
  }
  if (target) {
    io.tell(p, GIVE_TEXT.offerCrystals(pile, target.name));
    const g = addGround(ctx, room, io, {
      item: pile,
      x: target.x,
      y: target.y,
      kind: "drop",
      expiresAt: null,
      droppedBy: { id: p.id, name: p.name },
    });
    logActivity(ctx.world, p, "give", { other: target, item: line.item, qty: -n });
    invDelSlot(p.char.bag, slot - 1, n);
    changed(p);
    // The give's grab goes at once for crystals.
    io.out.push(...receiveGive(ctx, room, target, g, p.name));
    return io.out;
  }
  if (p.vehicle) {
    io.tell(p, dropRefusal(p.vehicle));
    return io.out;
  }
  if (p.stepFrames > 0) {
    return io.out;
  }
  if (tileCrowded(room, t.x, t.y)) {
    io.tell(p, DROP_TEXT.crowded); // no container redirect
    return io.out;
  }
  if (!isWalkable(room.map.walk, t.x, t.y)) {
    io.tell(p, DROP_TEXT.blocked); // no map-edge test on this path
    return io.out;
  }
  addGround(ctx, room, io, {
    item: pile,
    x: t.x,
    y: t.y,
    kind: "drop",
    expiresAt: null,
    droppedBy: { id: p.id, name: p.name },
  });
  logActivity(ctx.world, p, "drop", {
    item: line.item,
    qty: -n,
    at: { map: p.map.name, x: t.x, y: t.y },
  });
  invDelSlot(p.char.bag, slot - 1, n);
  changed(p);
  return io.out;
}

// ---- gold ------------------------------------------------------------------------------

/**
 * The gold dialog's OK. In order: the balance test for both paths; a standing player on the faced
 * tile gets a `"<n> Gold"` pile on their tile and grabs it at once; a monster or NPC one or two
 * tiles ahead gets the gold (a `MONSTER` list name exits silently); otherwise the pile is dropped
 * on the faced tile. The server takes the gold only when it has at least n; the amount is 1..9999
 * at the schema (1.6 let a negative amount add gold, which is closed).
 */
export function goldIntent(ctx: ItemCtx, room: Room, p: Player, n: number): Outgoing[] {
  const io = new ItemOut(room);
  if (busy(p)) {
    return io.out; // the give blocker is set
  }
  const pile = goldPileName(n);
  if (pile === null) {
    return io.out; // a world with no currency has no gold to give
  }
  const t = faced(p);
  const target = p.stepFrames === 0 ? playerOn(room, p, t.x, t.y) : null;
  const path = amountPath({
    gold: true,
    enough: p.char.gold >= n,
    playerAhead: target !== null,
    monsterAhead: monsterAhead(room, p),
  });
  if (path === "short") {
    io.tell(p, GIVE_TEXT.notEnoughGold);
    return io.out;
  }
  if (target) {
    io.tell(p, GIVE_TEXT.offerGold(n, target.name));
    const g = addGround(ctx, room, io, {
      item: pile,
      x: target.x,
      y: target.y,
      kind: "drop",
      expiresAt: null,
      droppedBy: { id: p.id, name: p.name },
    });
    logActivity(ctx.world, p, "give", { other: target, gold: -n });
    p.char.gold -= n;
    changed(p);
    // The grab goes at once; gold always passes the bag check.
    io.out.push(...receiveGive(ctx, room, target, g, p.name));
    return io.out;
  }
  if (path === "monster") {
    // Gold to an NPC: a name in the MONSTER list exits silently.
    io.out.push(...(giveGoldToNpc(ctx, room, p, n) ?? []));
    return io.out;
  }
  // Aboard a vehicle gold is not dropped (1.6 let it fall from an Airship).
  if (p.vehicle) {
    io.tell(p, dropRefusal(p.vehicle));
    return io.out;
  }
  if (p.stepFrames > 0) {
    return io.out;
  }
  if (tileCrowded(room, t.x, t.y)) {
    io.tell(p, DROP_TEXT.crowded); // no container redirect
    return io.out;
  }
  if (!isWalkable(room.map.walk, t.x, t.y)) {
    io.tell(p, DROP_TEXT.blocked); // no map-edge test on this path
    return io.out;
  }
  addGround(ctx, room, io, {
    item: pile,
    x: t.x,
    y: t.y,
    kind: "drop",
    expiresAt: null,
    droppedBy: { id: p.id, name: p.name },
  });
  logActivity(ctx.world, p, "drop", { gold: -n, at: { map: p.map.name, x: t.x, y: t.y } });
  p.char.gold -= n;
  changed(p);
  return io.out;
}

// ---- pickup ----------------------------------------------------------------------------

/**
 * The pickup: the one entry goes and is granted (1.6 cleared every entry with the same name on the
 * tile and granted one). Gold goes to the gold field; a crystal pile becomes n crystals; with no
 * empty line and no substring match of the name in the bag, the item is destroyed. A
 * counted `/drop` pile gives its count.
 */
export function grab(
  ctx: ItemCtx,
  room: Room,
  io: ItemOut,
  p: Player,
  g: GroundItem,
  type: "pickup" | "give" = "pickup",
): void {
  removeGround(ctx, room, io, g.id);
  // The activity log names who dropped it (not yourself) and where loot or an admin's drop came from.
  const by = g.droppedBy && g.droppedBy.id !== p.id ? g.droppedBy : null;
  const log = { other: by, at: { map: room.map.name, x: g.x, y: g.y } };
  const from = g.kind === "drop" ? null : g.kind;
  if (isGoldName(g.item)) {
    const r = invAdd(p.char, g.item, 1, ctx.rng);
    if (r.kind === "gold") {
      logActivity(ctx.world, p, type, { ...log, gold: r.amount, details: { from } });
    }
    changed(p);
    return;
  }
  const { item, qty } = pileToItem(g.item);
  const bag = p.char.bag;
  const room4 = filledLines(bag) < bag.length || lingoContains(bagText(bag), `${item}-`);
  const n = qty * (g.qty ?? 1);
  if (!room4) {
    // Destroyed: no room in the bag.
    logActivity(ctx.world, p, type, { ...log, item, details: { from, lost: n } });
    return;
  }
  // A counted `/drop` pile gives its count; every other pile gives 1.
  const r = invAdd(p.char, item, n, ctx.rng);
  logActivity(ctx.world, p, type, {
    ...log,
    item: r.kind === "bag" ? r.item : item,
    qty: r.kind === "full" ? 0 : n,
    details: { from, lost: r.kind === "full" ? n : null },
  });
  changed(p);
}

/**
 * The bag test of a click, a Ctrl and a received give: gold always passes, and a full bag still
 * takes an item it already holds a stack of (1.6's click and give overwrote the stack test, so a
 * full bag refused even a stack).
 */
function bagFull(p: Player, name: string): boolean {
  if (isGoldName(name) || filledLines(p.char.bag) < p.char.bag.length) {
    return false;
  }
  return !lingoContains(bagText(p.char.bag), `${pileToItem(name).item}-`);
}

/**
 * The Assassin Statue: "You view the top Assassins of FSO...", the statue's item-action pause, then
 * the server's all-time and current tables as two chat blocks.
 */
function viewStatue(ctx: ItemCtx, io: ItemOut, p: Player): void {
  // A world without the Assassin's game: the statue is a plain item.
  if (!assassinOn()) {
    return;
  }
  p.itemPause = STATUE_PAUSE;
  for (const line of statueLines(ctx.world)) {
    io.tell(p, line);
  }
}

/**
 * The High Score Statue: "You read the high score list...", its item-action pause, then the
 * server's table as one chat entry.
 */
function viewScores(io: ItemOut, p: Player, world: World): void {
  p.itemPause = SCORES_PAUSE;
  io.tell(p, SCORES_TEXT);
  io.tell(p, scoresBlock(world.highScores));
}

/** Click or tap on a ground item (`ItemClick`). */
export function pickupIntent(ctx: ItemCtx, room: Room, p: Player, id: string): Outgoing[] {
  const io = new ItemOut(room);
  const g = room.map.ground.find((x) => x.id === id);
  if (paused(p)) {
    return io.out;
  }
  // Someone took it first: 1.6's server says the item is no longer there. 1.6's client had run its
  // own gates on the item it still drew; SSO's has nothing left to test.
  if (!g) {
    io.tell(p, PICKUP_TEXT.gone);
    return io.out;
  }
  // The personal vault.
  if (hasBehaviour(g.item, "personalVault")) {
    return openVault(p, g);
  }
  const gate = clickGate(g.item);
  if (gate.kind === "silent") {
    return io.out;
  }
  // The vehicle click: board it or say whose it is, aboard too.
  if (gate.kind === "vehicle") {
    return vehicleClick(ctx, room, p, g);
  }
  // A container: the click's item-action pause, then the chest click, whose open ends the pause.
  if (gate.kind === "open") {
    p.itemPause = content().houses.containers.clickPause;
    return openContainer(ctx.world, p, g);
  }
  if (gate.kind === "switch") {
    switchClick(ctx, room, io, p, g, gate.state);
    return io.out;
  }
  if (gate.kind === "text") {
    io.tell(p, gate.text);
    return io.out;
  }
  if (gate.kind === "statue") {
    viewStatue(ctx, io, p);
    return io.out;
  }
  if (gate.kind === "scores") {
    viewScores(io, p, ctx.world);
    return io.out;
  }
  // The casino tables after the click's pause.
  if (gate.kind === "casino") {
    p.itemPause = content().houses.containers.clickPause;
    if (gate.game === "slots") {
      io.out.push(...slotOpen(p, g));
    } else if (gate.game === "blackjack") {
      io.out.push(...bjSit(ctx.world, p, g));
    } else {
      io.out.push(...ckSit(ctx.world, p, g));
    }
    return io.out;
  }
  // The Guild Center click after the click's item-action pause.
  if (gate.kind === "guildCenter") {
    p.itemPause = content().houses.containers.clickPause;
    io.out.push(...guildCenterClick(ctx.world, p, g));
    return io.out;
  }
  // A mailbox (the owner's or another's) after the click's pause, and a board (the hall's own pause
  // is set inside).
  if (gate.kind === "mail") {
    p.itemPause = content().houses.containers.clickPause;
    if (ctx.mail) {
      io.out.push(...mailOpen(p, g, gate.universal, ctx.mail));
    }
    return io.out;
  }
  if (gate.kind === "board") {
    if (ctx.boards) {
      io.out.push(...boardOpen(p, g, "click", ctx.boards));
    }
    return io.out;
  }
  // A newspaper stand and a painting or photo, from the tile in front.
  if (gate.kind === "newspaper") {
    if (ctx.newspapers && ctx.art) {
      io.out.push(...readNewspaper(p, g, ctx.newspapers, ctx.art));
    }
    return io.out;
  }
  if (gate.kind === "view") {
    if (ctx.art) {
      io.out.push(...viewArt(p, g.item, ctx.art, "click", g));
    }
    return io.out;
  }
  const name = itemLabel(g.item);
  if (fixedInPlace(g.item, g.kind === "admin")) {
    io.tell(p, PICKUP_TEXT.fixed);
    return io.out;
  }
  if (bagFull(p, g.item)) {
    io.tell(p, PICKUP_TEXT.full(name));
    return io.out;
  }
  // Orthogonally adjacent, by sprite pixel: never mid-step, never your own tile.
  const adjacent = p.stepFrames === 0 && Math.abs(g.x - p.x) + Math.abs(g.y - p.y) === 1;
  if (!adjacent) {
    io.tell(p, PICKUP_TEXT.notAdjacent(name));
    return io.out;
  }
  grab(ctx, room, io, p, g);
  return io.out;
}

/** Ctrl: the faced tile's first item. */
/** Which numbered sign a ground item is, ignoring case, or null. */
export function signNumber(name: string): 1 | 2 | 3 | null {
  return lingoEq(name, "Sign 1")
    ? 1
    : lingoEq(name, "Sign 2")
      ? 2
      : lingoEq(name, "Sign 3")
        ? 3
        : null;
}

export function actionIntent(ctx: ItemCtx, room: Room, p: Player): Outgoing[] {
  const io = new ItemOut(room);
  // The item-action pause gates Ctrl to one action per `ACTION_PAUSE` frames. A press inside that
  // short pause is kept and runs when it ends (`actionQueued`), so a quick second press is not lost;
  // one during a longer pause (a switch, a key) is dropped as in 1.6.
  if (paused(p)) {
    if (!busy(p) && !p.keyLock && p.itemPause <= ACTION_PAUSE) {
      p.actionQueued = true;
    }
    return io.out;
  }
  p.actionQueued = false;
  p.itemPause = ACTION_PAUSE;
  const t = faced(p);
  // The newest item on the faced tile, the one drawn on top and the one a click takes (1.6's Ctrl
  // took the oldest, so a pile answered Click and Ctrl with different items, and an item dropped on
  // an exit was out of Ctrl's reach). It passes over a Ray or other unnamed marker
  // (`ground.tipless`) to the item the hover tip names; an exit, under the map, is taken only when
  // nothing else is.
  const here = room.map.ground.filter((x) => x.x === t.x && x.y === t.y);
  const g =
    here.findLast((x) => groundTipName(x.item) !== null) ??
    here.findLast((x) => groundLayer(x.item) !== "hidden") ??
    here.at(-1);
  // Aboard a vehicle Ctrl unboards unless something is in front to act on: a pig or an item is
  // taken as on foot (1.6's Airship only ever unboarded).
  if (p.vehicle && !g && !room.map.slots.some((s) => s.live?.x === t.x && s.live?.y === t.y)) {
    return unboardVehicle(ctx, room, p);
  }
  // A grabbable monster (a Pig) on the faced tile is grabbed first.
  const pig = ctrlPig(room, p, ctx.rng);
  if (pig) {
    if (pig.grabbed) {
      // A monster becomes an item: it counts as made (issue #35).
      logActivity(ctx.world, p, "pickup", {
        item: pig.grabbed,
        qty: 1,
        other: pig.grabbed,
        details: { as: "monster" },
      });
    }
    io.out.push(...pig.out);
    if (pig.slotsChanged) {
      ctx.slotsChanged?.(room.map);
    }
    return io.out;
  }
  if (p.vehicle && !g) {
    return unboardVehicle(ctx, room, p);
  }
  if (p.stepFrames > 0 || !g) {
    return io.out;
  }
  // A recipe station opens its crafting window (issue #45).
  const station = stationAt(g.item);
  if (station) {
    io.out.push(...openRecipeWindow(p, station));
    return io.out;
  }
  // A sign shows its text: map field 14-16.
  const sign = signNumber(g.item);
  if (sign) {
    io.out.push({ to: p.id, msg: { t: "sign", n: sign } });
    return io.out;
  }
  // The personal vault.
  if (hasBehaviour(g.item, "personalVault")) {
    io.out.push(...openVault(p, g));
    return io.out;
  }
  const gate = ctrlGate(g.item, {
    str: statsOf(p).str,
    mine: dropFlag(ctx.world, p) === 0,
  });
  // The vehicle click on the faced Airship, Boat or Battleship.
  if (gate.kind === "vehicle") {
    return vehicleClick(ctx, room, p, g);
  }
  // Chests, house and guild vaults, cabinets, crates and the Cauldron open; the switches flip.
  if (gate.kind === "open") {
    io.out.push(...openContainer(ctx.world, p, g));
    return io.out;
  }
  if (gate.kind === "switch") {
    switchClick(ctx, room, io, p, g, gate.state);
    return io.out;
  }
  if (gate.kind === "statue") {
    viewStatue(ctx, io, p);
    return io.out;
  }
  if (gate.kind === "scores") {
    viewScores(io, p, ctx.world);
    return io.out;
  }
  if (gate.kind === "casino") {
    if (gate.game === "slots") {
      io.out.push(...slotOpen(p, g));
    } else if (gate.game === "blackjack") {
      io.out.push(...bjSit(ctx.world, p, g));
    } else {
      io.out.push(...ckSit(ctx.world, p, g));
    }
    return io.out;
  }
  // `GuildCenterClick` on the faced Center.
  if (gate.kind === "guildCenter") {
    io.out.push(...guildCenterClick(ctx.world, p, g));
    return io.out;
  }
  // The faced mailbox or board.
  if (gate.kind === "mail") {
    if (ctx.mail) {
      io.out.push(...mailOpen(p, g, gate.universal, ctx.mail));
    }
    return io.out;
  }
  if (gate.kind === "board") {
    if (ctx.boards) {
      io.out.push(...boardOpen(p, g, "ctrl", ctx.boards));
    }
    return io.out;
  }
  // The faced newspaper stand.
  if (gate.kind === "newspaper") {
    if (ctx.newspapers && ctx.art) {
      io.out.push(...readNewspaper(p, g, ctx.newspapers, ctx.art));
    }
    return io.out;
  }
  if (gate.kind !== "take") {
    if (gate.kind === "text") {
      io.tell(p, gate.text);
      if (gate.unpause) {
        p.itemPause = 0; // the Street Lamp and the platforms clear the item-action pause
      }
    }
    return io.out;
  }
  if (fixedInPlace(g.item, g.kind === "admin")) {
    io.tell(p, PICKUP_TEXT.fixed);
    return io.out;
  }
  if (bagFull(p, g.item)) {
    io.tell(p, PICKUP_TEXT.full(g.item));
    return io.out;
  }
  grab(ctx, room, io, p, g);
  return io.out;
}

/**
 * The target's side of a give: the click bag check, then the pickup with no adjacency test. A
 * refused give stays on the ground.
 */
export function receiveGive(
  ctx: ItemCtx,
  room: Room,
  target: Player,
  g: GroundItem,
  giverName: string,
): Outgoing[] {
  const io = new ItemOut(room);
  // Printed first, before the ground and bag checks. A pile is named with its amount ("50 Gold"),
  // an item without its `#` number (1.6 showed "a Painting#12" and "a 50 Gold").
  const pile = isGoldName(g.item) || crystalPile(g.item) !== null;
  const count = g.qty ?? 1;
  io.tell(
    target,
    pile
      ? GIVE_TEXT.receivingPile(giverName, g.item)
      : count > 1
        ? GIVE_TEXT.receivingPile(giverName, `${count} ${itemLabel(g.item)}`)
        : GIVE_TEXT.receiving(giverName, itemLabel(g.item)),
  );
  if (!room.map.ground.includes(g) || bagFull(target, g.item)) {
    return io.out;
  }
  grab(ctx, room, io, target, g, "give");
  return io.out;
}

/** Gives whose 60 frames are up. */
export function dueGives(ctx: ItemCtx): Outgoing[] {
  const w = ctx.world;
  const out: Outgoing[] = [];
  const due = w.gives.filter((g) => g.at <= w.tickNo);
  w.gives = w.gives.filter((g) => g.at > w.tickNo);
  for (const give of due) {
    const target = w.players.get(give.target);
    // Off the map in an editor or the Control Panel, the item stays on the ground (SSO).
    if (!target || target.editing || target.map.id !== give.mapId) {
      continue;
    }
    const room = w.rooms.get(target.map.name);
    const g = room?.map.ground.find((x) => x.id === give.groundId);
    if (room && g) {
      out.push(...receiveGive(ctx, room, target, g, give.giverName));
    }
  }
  return out;
}

/** Loot whose time is up, on the maps that are loaded. */
export function decayLoot(ctx: ItemCtx): Outgoing[] {
  const out: Outgoing[] = [];
  for (const room of ctx.world.rooms.values()) {
    const expired = room.map.ground.filter((g) => g.expiresAt !== null && g.expiresAt <= ctx.now);
    if (expired.length === 0) {
      continue;
    }
    const io = new ItemOut(room);
    for (const g of expired) {
      removeGround(ctx, room, io, g.id);
      logWorld(ctx.world, "decay", g.item, -(g.qty ?? 1), {
        at: { map: room.map.name, x: g.x, y: g.y },
      });
    }
    out.push(...io.out);
  }
  return out;
}

/** A ground item blocks the player's step. */
export function groundBlocks(room: Room, p: Player, x: number, y: number): boolean {
  return room.map.ground.some(
    (g) =>
      g.x === x &&
      g.y === y &&
      blocksPlayer(g.item, { level: p.char.vitals.level, skills: p.char.skills }),
  );
}

export { USE_TEXT };
