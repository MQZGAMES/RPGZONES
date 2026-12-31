# AI evolution log

Every change of behaviour gets an entry here: what was wrong, what changed, the numbers before and after.
The numbers come from the scorecard, always with the same parameters on both sides:

```
node scripts/scorecard.mjs --levels 1,20,45,80 --seeds 11,23 --minutes 12 --warm 3 --gold 300 --save mine --compare before
```

24 heroes live on their own for 12 minutes after a 3 minute warm-up. `xph` = XP per hour, `trips` = trips to town per hour,
`townPct` = share of the time spent in town, `lives` / `manas` = full bars carried in potions when they leave town.

## v0.4.1 (2026-12-31): no endless mana from potion creation

Mana potions now cost at least 1.05x what they give back: spirit 475 -> 525 (gives 500), divine 765 -> 945 (gives 900).
Health potions and the three smaller mana potions keep the v0.4.0 cost. A unit test guards the rule for every size.

## v0.4.0 (2026-12-31): potion creation costs half the mana

Asked by the owner. Mana per recovered point: 2.4 / 2.25 / 2.1 / 1.9 / 1.7 -> 1.2 / 1.125 / 1.05 / 0.95 / 0.85 (small to
divine). The rules of when the AI brews did not change. Seed 11, `tests/tools/mage-potions.test.ts` (`MAGE_COST=2` is the old
cost), resting with the group outside the city's protected area for 10 min, potions created:

| Level | Sorcerer | Druid |
|---|---|---|
| 30 | 14 -> 29 | 12 -> 24 |
| 60 | 5 -> 11 | 6 -> 9 (one size bigger) |

Solo hunt, level 30, 40 min, 6 seeds: identical runs before and after, because the AI rarely has the 95% mana it needs to brew.

Known side effect (fixed in v0.4.1): spirit and divine mana potions give back more than they cost (+25 and +135), so a person playing a sorcerer
of level 56 (spirit) or 81 (divine) can create and drink in a loop. The AI does not: it brews nothing for 2 min after a mana
potion.

## v0.3.5 (2026-12-31): mages brew for the hunt, not against it

The owner's observation: sorcerers and druids spent mana creating potions and then drank mana potions to recover it. Creating
costs 1.7 to 2.4 times the mana the potion gives back, so that was a pure loss. The old rule brewed down to 50% mana whenever
the stock was "lacking", and drinking raised the stock goal, which made it lacking again. The rule now (`training.ts`):

- Following the group with no fight for 8 s, outside the protected area: one potion every time the natural mana pays for it,
  always keeping 60%. It no longer waits for a full bar.
- Hunting: only with 95% mana or more, and only when the hunt is 2 minutes old and asked for no mana potion. Keeps 70%.
- In town or on the way to the hunt: keeps the mana for the first fight. After a mana potion: nothing for 2 minutes.
- Exception: a druid almost out of health potions and out of money still brews.

Solo hunt, level 30, 40 min, seeds 11 23 37 41 53 67 (`tests/tools/mage-potions.test.ts`), v0.3.3 → v0.3.5, average per run:

| | Mana spent brewing | Recovered by drinking within 90 s | XP | Gold | Kills | Deaths |
|---|---|---|---|---|---|---|
| Sorcerer | 16,842 → 0 | 16,493 → 0 | 31,924 → 40,298 | 14,484 → 23,486 | 376 → 388 | 0 → 0 |
| Druid | 2,753 → 0 | 2,593 → 0 | 34,295 → 38,154 | 17,463 → 23,872 | 338 → 332 | 0 → 0 |

Resting with the group for 10 min: 14 (sorcerer) and 12 (druid) potions, no mana potion drunk. In the temple only one: mana does
not come back in a protected area.

Skulls: damage between party mates never counts for a kill, even if a creature lands the last hit or the party splits right
after, and an old revenge no longer paints a mate yellow (`social.ts`).

## v0.3.2 (2026-12-31): the order to attack a character works

"Atacar meu alvo" against a character took the hero's whole step without running the fight routine: basic attacks only, no
spells. It was also refused when the enemy was only marked. Now the order runs `pk`, accepts the marked character, and heroes
who are far or in a protected area walk to the target. Team of three, level 30, 20 s: 252 -> 1,373 damage (same as following
the leader's target: 1,388).

## v0.3.0 (2026-12-31): most players hunt alone

The owner's observation: most players like to hunt alone, a few in pairs, fewer in trios, and rarely in fours. Before, almost
everybody ended up in a party of three.

| Share of the time | Alone | Pair | Trio | Four |
|---|---|---|---|---|
| v0.2.1 → v0.3.0 | 12.5% → 64.5% | 26.2% → 25.0% | 40.5% → 8.4% | 20.8% → 2.1% |

What changed:

1. **Company of the day** (`heroSession.ts`). Each login draws how many people the hero wants around, nudged by temperament. It is drawn
   again during the game, never in the middle of a party with the human. War mode ignores it: there everybody wants a full party.
2. **Parties respect it** (`group.ts`). A party grows only if every member accepts one more. Who changes their mind says goodbye and
   leaves. A good friend can still talk a loner into a pair. An invitation from the human is always accepted, as before.
3. **Mana is not burnt for nothing** (`training.ts`). The old "idle training" rule is gone: it made everybody cast a light heal or haste
   just to spend mana. Mages with 95% mana or more, waiting or in town, conjure potions instead (keeping 50% in town, 70% outside; replaced in v0.3.5).
   Knights and paladins just keep their mana. Haste behind the leader only when there is ground to cover.
4. **Trading** (`tradeService.ts`, rule `trading`). With the trade window open they stand still; if attacked, they fight.
5. **Skulls**. A hero with any skull attacked for no reason may fight back and kill without an unjustified kill.
6. **No more waiting beside an occupied tile** (`GameSimulation.ts`). When a quiet creature sat on the last tile of the route, the hero
   waited there for minutes "hunting" with full health and mana. One step away now counts as arrived. The bug was in v0.2.1 too.

| Level | XP per hour | Trips per hour | Time in town | Deaths per hour and hero |
|---|---|---|---|---|
| 1 | 6,752 → 4,810 | 11.4 → 9.3 | 11.9% → 11.0% | 0 → 0 |
| 20 | 38,479 → 30,008 | 7.2 → 8.4 | 7.2% → 9.0% | 0 → 0.10 |
| 45 | 78,475 → 72,235 | 8.5 → 6.2 | 11.9% → 7.4% | 0.31 → 0 |
| 80 | 247,931 → 214,662 | 12.0 → 10.5 | 13.2% → 11.8% | 0 → 0 |

XP per hour goes down because fewer heroes share the party bonus and the prey of a group: it is the price of hunting alone, not a
slower hero. The mana rule alone moved it by -3% to +11%, within the noise of 8 runs.
Processor time, both versions in the same conditions: 3,375 → 3,368 ms per simulated minute.

## v0.2.1 (2026-12-31): a crowd takes turns to talk

On entering the world the heroes stand in the same temple and all of them talked at once, often with the same line: the
speech bubbles covered the phone screen. Greetings, comments and "right behind you" now wait for their turn (two voices every
4 s within earshot) and nobody repeats in small talk a line said nearby in the last 20 s (`voice.ts`). Warnings, calls for help and
answers to the player still come out right away. Lines in the first 4 s, same start: 24 → 3.

## v0.2.0 (2026-12-30): hunt more, stay less in town

Problem found in the timeline of each hero (`SC_LOG=1`): with full health and 50 potions in the bag they ran all the way to
town whenever 3 or more creatures followed them, and left again seconds later.

| Level | XP per hour | Trips per hour | Time in town | Retreating |
|---|---|---|---|---|
| 1 | 4,550 → 7,201 | 24.1 → 10.2 | 23.1% → 11.4% | |
| 20 | 27,515 → 34,011 | 16.6 → 10.7 | 15.0% → 11.9% | |
| 45 | 54,250 → 67,391 | 18.0 → 9.8 | 18.6% → 12.2% | |
| 80 | 184,534 → 204,131 | 18.9 → 12.7 | 15.2% → 13.5% | |
| all | | | | 6.8% → 0.5% |

Cost: about 0.13 deaths per hour and hero (it was 0.05), in 8 runs. Small numbers: watch it in the next rounds.

What changed:

1. **Fall back instead of fleeing** (`retreat.ts`, `survival.ts`). With potions, they step away, drink, and turn when the pack has
   strung out. The third time in 45 s in the same trouble they do go to town. Without potions the old rule still applies.
2. **Potions first** (`supplyPlan.ts`). Each vocation has a minimum of potions, adjusted by level and by how hard the hunt is. Gear
   only gets the gold left after that minimum.
3. **Bigger stock, fewer trips** (`supplies.ts`, `decide.ts`, `town.ts`). The stock is planned for 20 minutes of hunting (it was 14);
   loot alone only justifies a trip when it is worth it; small errands wait.
4. **Hunt to hunt** (`hunt.ts`). At the end of a hunt they pick the next one on the spot when town has nothing to offer.
5. **One first thought at a time** (`heroes.ts`). Worst frame on entering the world: 51 → 24 ms on a desktop.
6. **Forge** (`forge.ts`). They pick the worn piece worth evolving, keep its materials instead of selling them, prefer the hunts
   that drop what is missing, and only pay once the potions are covered.
7. **Mages know their own strength** (`heroThreat.ts`). The estimate of a mage's damage now comes from their real spells and wand, so
   they choose prey that suits them. It was a fixed multiplier.

Final numbers of the version (AI, forge and mage balance together), same command, v0.1.0 → v0.2.0:

| Level | XP per hour | Trips per hour | Time in town | Deaths per hour and hero |
|---|---|---|---|---|
| 1 | 4,550 → 6,450 | 24.1 → 10.3 | 23.1% → 11.8% | 0.21 → 0 |
| 20 | 27,515 → 35,046 | 16.6 → 9.1 | 15.0% → 9.4% | 0 → 0.21 |
| 45 | 54,250 → 76,611 | 18.0 → 10.5 | 18.6% → 11.7% | 0 → 0 |
| 80 | 184,534 → 222,382 | 18.9 → 11.6 | 15.2% → 14.5% | 0 → 0 |

Processor time: 7,870 → 4,957 ms per simulated minute.

## Ideas for the next rounds

- Followers go shopping every time the leader enters town: it is now the main reason for a visit.
- Druids still level faster than the others when alone in the first hours (level 32 against 22 to 27 after 3 h).
- A single visit got longer at level 80 (31 → 46 s): fewer trips, but look for wasted steps.
- Groups that split the loot by who can use it, and heroes who ask for (and offer) spare potions.
