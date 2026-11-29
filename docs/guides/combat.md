# Combat

## What happens in play

Holding an attack builds power; a swing can hit a nearby monster or another player if the relevant rules allow it.

## Where it lives

Shared rules calculate outcomes; server systems apply them to world and player state.

- [packages/server/src/systems/combat/arena.ts](../../packages/server/src/systems/combat/arena.ts): handles arena challenge and exit.
- [packages/server/src/systems/combat/melee.ts](../../packages/server/src/systems/combat/melee.ts): handles melee attacks and their effects.
- [packages/shared/src/rules/combat/arena.ts](../../packages/shared/src/rules/combat/arena.ts): defines arena checks and placement.
- [packages/shared/src/rules/combat/armour.ts](../../packages/shared/src/rules/combat/armour.ts): calculates player mitigation and equipment break rolls.
- [packages/shared/src/rules/combat/attpower.ts](../../packages/shared/src/rules/combat/attpower.ts): assembles attack power.
- [packages/shared/src/rules/combat/combat.ts](../../packages/shared/src/rules/combat/combat.ts): defines swing timing, reach and damage helpers.
- [packages/shared/src/rules/combat/gear.ts](../../packages/shared/src/rules/combat/gear.ts): provides equipment-derived combat values.

Entry points:

- `packages/shared/src/rules/combat/armour.ts` (`pvpHit`).
- `packages/server/src/systems/combat/melee.ts` (`pollAttack`).
- `packages/server/src/systems/combat/arena.ts` (`challenge`).

## How it works

Attack timers gate swings; SSO has [no power bar](../differences-from-fso.md#no-power-bar), so waiting between swings adds nothing. Equipment, skills and other fighter attributes feed the assembled attack; reach and targeting decide which target receives it. Monster damage and player-versus-player damage use different paths. The PvP path applies its own gates and mitigation, including defensive outcomes, armour and random defence. Equipment breaks only in fights with monsters: the weapon rolls when you hit one, and the armour when one hits you. Invulnerability prevents repeated hits during its protected interval. Against a monster, every weapon affinity row whose weapon family the swung weapon's name contains and that matches the monster adds a fixed amount and then `random(randomN)` (`monsters.meleeAffinities`; a monster definition's `affinities` are its exact rows, edited on the [Creatures & NPCs](../running-a-server.md#the-creatures--npcs-page) page), and a melee kill trains the weapon's skills up to the monster's kill skill cap: a defined monster's own cap by species, else the by-body rows, else the default.

A lethal hit passes credit and consequences to the relevant monster or player lifecycle. Spells and progression have their own systems; melee does not own those lifecycles. Arena challenges check eligibility and locate an arena and exit rather than making every map a fighting area.

### From input to damage

On a fight map, or on an arena tile of a no-fight map, a held attack swings when its cooldown permits; elsewhere on a no-fight map the refusal is said once per press. Hold stops swings as well as steps, and a bow with no arrows or no matching crystal is refused before the swing starts. The equipped weapon affects the swing's power and timing. Shared gear and attack-power rules read the fighter's equipment and skills, while server melee uses the player's actual position and facing to find targets.

The monster and PvP paths differ. Against another player, the shared mitigation path can produce parry, block or shield outcomes before damage (a faction's or class's parry and block bonus comes off the number rolled, or with the balance row `combat.dodgeBonus` `fromRange` off the range before one draw, `dodgeFromRange`; against monsters the base roll can be its own, `combat.monsterDodgeBaseRandomN`); armour, elemental and faction modifiers and a random defence roll contribute. Invulnerability and the target's state affect whether a hit is accepted. A hit on a monster passes damage and kill processing to the monster system; player deaths, murder consequences, spell effects and progression have their own handlers. A swing that reaches both a monster and a player hits both. A role with the `invulnerable` permission takes no damage from either path, or from spells and starving.

A swing runs in a fixed order (`workAttack`). A rider whose vehicle has a cannon (Classic's Battleship) fires it instead of swinging (`pollCannon`; see [vehicles](vehicles.md)), and any other rider does not swing. Then the swing starts its timers (`startSwing`), a fire weapon throws its fireballs, and a gathering tool acts on its tile (`preSwing` and `toolSwing`; see [crafting](crafting.md)). A bow with arrows and a crystal of their colour spends one crystal and shoots: the arrow flies as a spell effect and the swing melees no one, training Archery (and Martial Arts for a crossbow) on the shot. Any other swing hits every monster in reach (`smash`) and then every player it faces or shares a tile with (`pvpSwing`); a rider, a downed or flickering player and one still loading are never hit, and a victim part-way through a step is also hit on the tile they are leaving. While Holy Weapon lasts it adds its bonus to each melee hit, more on the undead (`holyWeaponBonus`). During a Lightning Assassin's Game one landed hit on a player kills.

On a monster the weapon's break roll comes first (a broken weapon becomes its `damagedForm`), a hit on a Passive monster provokes it for everyone on the map, and the hit trains the weapon's skills. A monster dies below 0 HP: its loot is rolled from its NPC file and dropped on the tile it is drawn nearest, with the loot decay time; the hitter gains kill XP (`speciesKillXp`, `meleeKillXp`, then `xpGained` by the balance row `killXp.adjust`; see [progression](progression.md)), a kill-broadcast monster is announced to everyone online, and the kill skill gain and level check follow.

Arena challenge and quit are chat-triggered actions. Shared checks determine whether the challenge can proceed, pick a free arena tile and select an exit; the server moves the players and never puts one on a tile another player, a monster or a blocking item holds. Hold and the wait after death refuse a challenge, and `quit` on an arena tile; `quit` while mid-step says to stand still, and `quit` standing off an arena tile does nothing. A rider (Airship, Boat or Battleship) cannot challenge and is never in the arena, even over its tiles, so `quit` aboard does nothing. The server's arena exit selection avoids hanging if an exit cannot be found.

## Differences from 1.6

See the [combat bugs fixed](../differences-from-fso.md#combat) and [server-side combat changes](../differences-from-fso.md#server-side-combat).
