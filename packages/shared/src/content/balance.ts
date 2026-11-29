/**
 * The balance numbers (issue #19): the engine's default for every value, and the store's full
 * balance, a world's `balance` dataset with every part it leaves out filled from the defaults.
 *
 * The defaults are the numbers the engine played before they became content: 1.6's where 1.6 had
 * them, SSO's own for its additions (hull wear and the cannon, issue #2; each vehicle's full hull is its
 * `houses.vehicles` row's, issue #44). The Classic pack
 * writes the same values out; a pack that leaves a part out (Minimal leaves them all) plays these.
 */
import type {
  Amount,
  BalanceData,
  BalanceHunger,
  BalanceSpellEffect,
  FlatAmount,
  SpellAmountOverride,
  SpellEffectRow,
} from "@secondstaronline/data";

import { TICK_HZ } from "../constants.ts";
import type { Rng } from "../rules/core/lingo.ts";

/** A world's balance with every part present. */
export interface Balance {
  /** One row for each effect, in `BALANCE_SPELL_EFFECT_ORDER`. */
  spellEffects: SpellEffectRow[];
  spellHits: NonNullable<BalanceData["spellHits"]>;
  /** Every field present: a row's later fields it leaves out are the defaults'. */
  buffs: Required<NonNullable<BalanceData["buffs"]>>;
  castPower: NonNullable<BalanceData["castPower"]>;
  regen: NonNullable<BalanceData["regen"]>;
  /**
   * Every field present: a row's later fields it leaves out are the defaults'. The healing gate
   * (`healBelow`, `fullText`) has no default: left out, food always heals.
   */
  hunger: Required<Omit<BalanceHunger, "healBelow" | "fullText">> &
    Pick<BalanceHunger, "healBelow" | "fullText">;
  death: NonNullable<BalanceData["death"]>;
  vehicles: NonNullable<BalanceData["vehicles"]>;
  cannon: NonNullable<BalanceData["cannon"]>;
  drops: NonNullable<BalanceData["drops"]>;
  timings: NonNullable<BalanceData["timings"]>;
  combat: NonNullable<BalanceData["combat"]>;
  monsters: NonNullable<BalanceData["monsters"]>;
  killXp: NonNullable<BalanceData["killXp"]>;
  levels: NonNullable<BalanceData["levels"]>;
}

/** The spell effects with amounts, in the order the Balance page lists them. */
export const BALANCE_SPELL_EFFECT_ORDER: readonly BalanceSpellEffect[] = [
  "Firebolt",
  "Fireball",
  "Bolt",
  "Meteor",
  "Splash",
  "Crush",
  "Wind Wave",
  "Arrows",
  "Minor Heal",
  "Major Heal",
  "Replenish",
  "Poison Dart",
];

/** `flat + P + random(randomN)`: most of 1.6's spell amounts. */
const plusP = (flat: number, randomN: number): Amount => ({ flat, power: 1, randomN });

/** The engine's defaults: what a world plays for every value its packs and operator leave out. */
export const BALANCE_DEFAULTS: Readonly<Balance> = {
  spellEffects: [
    { effect: "Firebolt", monster: plusP(6, 3), player: plusP(8, 3) },
    { effect: "Fireball", monster: plusP(4, 3), player: plusP(9, 3) },
    { effect: "Bolt", monster: plusP(15, 3), player: plusP(18, 8) },
    { effect: "Meteor", monster: plusP(15, 3), player: plusP(15, 3) },
    { effect: "Splash", monster: plusP(20, 3), monsterHealed: plusP(10, 5), player: plusP(20, 3) },
    { effect: "Crush", monster: plusP(6, 3), monsterHealed: plusP(8, 3), player: plusP(6, 3) },
    { effect: "Wind Wave", monster: plusP(2, 5), player: plusP(2, 5) },
    { effect: "Arrows", monster: plusP(0, 0), player: plusP(0, 2) },
    {
      effect: "Minor Heal",
      monster: plusP(3, 5),
      monsterUndead: plusP(1, 2),
      player: plusP(2, 2),
    },
    {
      effect: "Major Heal",
      monster: plusP(15, 10),
      monsterUndead: plusP(5, 5),
      player: plusP(15, 5),
    },
    // SSO's (issue #17): Replenish, "a medium level healing spell", heals between Minor and Major
    // Heal (1.6's unused handler's `20 + random(10)` would have out-healed Major Heal).
    {
      effect: "Replenish",
      monster: plusP(8, 8),
      monsterUndead: plusP(3, 3),
      player: plusP(8, 6),
    },
    // One hit of Poison Dart's poison: 2 + random(3) each time, whatever the power.
    {
      effect: "Poison Dart",
      monster: { flat: 2, power: 0, randomN: 3 },
      player: { flat: 2, power: 0, randomN: 3 },
    },
  ],
  spellHits: { dispel: 2000, resistedRandomN: 3, arrowsFloorRandomN: 2 },
  buffs: {
    magicShieldPerPower: 70,
    stoneSkinPerPower: 30,
    stoneSkinBonus: 1,
    fireSwordPerPower: 40,
    holdPerPower: 8,
    argonFrames: 400,
    diminishHunger: { add: 3000, below: 35_000 },
    morph: plusP(3, 5),
    // SSO's (issue #17): about a minute at power 10 for the blessings, half that for Weaken, and
    // ten seconds of poison hitting every two.
    hasteFrames: 1000,
    hastePerPower: 20,
    hasteRegenPercent: 200,
    blessFrames: 1000,
    blessPerPower: 20,
    blessBonus: 2,
    holyWeaponFrames: 1000,
    holyWeaponPerPower: 20,
    holyWeaponBonus: 2,
    holyWeaponUndeadBonus: 4,
    weakenFrames: 500,
    weakenPerPower: 10,
    weakenPenalty: 2,
    poisonFrames: 200,
    poisonPerPower: 10,
    poisonEveryFrames: 40,
  },
  castPower: {
    staffFireball: { flat: 1, randomN: 3 },
    swordFireball: { flat: 4, randomN: 3 },
  },
  // 1.6's regen target `60 - speed + (90 - perk)` with speed always 1: 149 less the perk.
  regen: { periodFrames: 149, regenerate: 1, starve: 1 },
  // 1.6's hunger: 1 off on a 1-in-3 roll, stuffed refuses every usable item, three warnings, the
  // four break-odds steps, and players never see it. 1.6 had no maximum; 50,000, its starting
  // hunger, is the most it ever gave (food tops out at 43,499), so the cap changes nothing.
  hunger: {
    loseOneIn: 3,
    regenAbove: 500,
    starveBelow: 50,
    stuffed: 35_000,
    afterDeath: 40_000,
    lose: 1,
    max: 50_000,
    stuffedRefuses: "all",
    warnings: [
      { at: 1500, text: "You are very hungry." },
      { at: 1000, text: "You are extremely hungry, you need to eat." },
      { at: 500, text: "You are starving!" },
    ],
    breakOdds: [
      { above: 20_000, add: 10 },
      { above: 25_000, add: 30 },
      { above: 30_000, add: 40 },
      { above: 40_000, add: 50 },
    ],
    show: "hidden",
  },
  death: { hp: 1, sp: 1, pauseFrames: 90 },
  vehicles: { hullHit: 2, repairPerMinute: 1 },
  cannon: { damage: { flat: 13, randomN: 3 }, reloadFrames: 5 * TICK_HZ },
  // Moved from Server Settings (stage 4): SSO's defaults there. 1.6 dropped on every death.
  drops: {
    who: "wanted",
    kind: "either",
    goldCap: 200,
    minLevel: 0,
    lootDecaySeconds: 30 * 60,
  },
  timings: {
    flickerFrames: 40,
    castDelayFrames: 20,
    swingBaseFrames: 14,
    killCreditFrames: 40,
    pigGrabFrames: 500,
    // 3 s: 1.6's 180 frames of 1/60 s.
    giveGrabFrames: 60,
    npcSpellBlockFrames: 30,
  },
  combat: {
    meleeFloor: { below: 1, randomN: 3 },
    playerHitFloor: { below: 2, randomN: 3 },
    dodgeBaseRandomN: 90,
    monsterMeleeOneIn: 10,
    pushOneIn: 25,
  },
  // 1.6's monster rolls (issue #31). The move ladder's eighth step is SSO's (a bug fixed: 1.6 fell
  // back to 50 from the 9th player).
  monsters: {
    moveLadder: [30, 50, 70, 100, 200, 300, 400, 600],
    walkStepsRandomN: 10,
    spawnLadder: [80, 120, 230, 400, 600, 900, 1300],
    slotOneIn: 5,
    factionSlotRandomN: 35,
    npcSpawn: { randomN: 60, passAtMost: 2 },
  },
  // 1.6's kill XP (issue #42): 30 for a name with no species, +10 (`Regged`, always on), +10 for
  // each of 100, 150 … 400 the growing value is above, less the killer's level. The level-difference
  // and from-level numbers are SSO's, read only when a pack picks them.
  killXp: {
    noSpecies: 30,
    fromLevel: { flat: 10, perLevel: 5 },
    bonus: 10,
    thresholds: [100, 150, 200, 250, 300, 350, 400],
    thresholdBonus: 10,
    adjust: "minusLevel",
    belowPercent: 10,
    abovePercent: 5,
    maxPercent: 150,
  },
  // 1.6's level curve: 30 XP from level 1, 400 from level 2, then 400 + 2 × level, counted within
  // each level; +1 HP and SP max a level; no cap; monster levels never shown.
  levels: {
    counting: "perLevel",
    firstLevels: [30, 400],
    start: 400,
    perLevel: 2,
    exponent: 1,
    growthPercent: 0,
    hpPerLevel: 1,
    spPerLevel: 1,
    showMonsterLevels: "hidden",
  },
};

/**
 * A world's full balance: each part it sets, else the default. Pure; nothing is shared with
 * `data`.
 */
export function fullBalance(data: BalanceData | undefined): Balance {
  const d = data ?? {};
  const spellEffects = BALANCE_SPELL_EFFECT_ORDER.map((effect) =>
    structuredClone(
      (d.spellEffects?.find((r) => r.effect === effect) ??
        BALANCE_DEFAULTS.spellEffects.find((r) => r.effect === effect)) as SpellEffectRow,
    ),
  );
  const part = <K extends keyof BalanceData & keyof Balance>(k: K): Balance[K] =>
    structuredClone((d[k] ?? BALANCE_DEFAULTS[k]) as Balance[K]);
  return {
    spellEffects,
    spellHits: part("spellHits"),
    // A row written before SSO's buffs existed plays the defaults for them.
    buffs: { ...structuredClone(BALANCE_DEFAULTS.buffs), ...structuredClone(d.buffs ?? {}) },
    castPower: part("castPower"),
    regen: part("regen"),
    // A row written before the later hunger fields existed plays the defaults for them.
    hunger: { ...structuredClone(BALANCE_DEFAULTS.hunger), ...structuredClone(d.hunger ?? {}) },
    death: part("death"),
    vehicles: structuredClone(d.vehicles ?? BALANCE_DEFAULTS.vehicles),
    cannon: structuredClone(d.cannon ?? BALANCE_DEFAULTS.cannon),
    drops: part("drops"),
    timings: part("timings"),
    combat: part("combat"),
    monsters: part("monsters"),
    killXp: part("killXp"),
    levels: part("levels"),
  };
}

/** Rolls an amount: `flat + random(randomN)`, drawing nothing when `randomN` is 0. */
export function rollFlat(a: FlatAmount, rng: Rng): number {
  return a.flat + (a.randomN > 0 ? rng.random(a.randomN) : 0);
}

/**
 * Rolls a spell amount: `flat + power × P + random(randomN)`, drawing nothing when `randomN` is 0
 * (the one draw 1.6 made, in the same place).
 */
export function rollAmount(a: Amount, P: number, rng: Rng): number {
  return a.flat + a.power * P + (a.randomN > 0 ? rng.random(a.randomN) : 0);
}

/** One effect's amounts as a hit uses them: the effect's row, with the cast spell's own parts. */
export interface SpellAmounts {
  monster: Amount;
  /** On a species the effect heals. */
  monsterHealed: Amount;
  /** A healing effect on an undead monster (else `monster`). */
  monsterUndead: Amount;
  player: Amount;
}

/** The amounts of `effect` for a hit, with the parts `override` (the cast spell's `amount`) sets. */
export function spellAmounts(
  row: SpellEffectRow,
  override: SpellAmountOverride | undefined,
): SpellAmounts {
  const monster = override?.monster ?? row.monster;
  return {
    monster,
    monsterHealed: override?.monsterHealed ?? row.monsterHealed ?? monster,
    monsterUndead: override?.monsterUndead ?? row.monsterUndead ?? monster,
    player: override?.player ?? row.player,
  };
}
