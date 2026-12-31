# How the AI is organised

Heroes and creatures follow the same idea: **a short ordered table says what to do, small files say how**. To change a behaviour,
find its line in the table; to add one, add a line. Nothing else needs to know about it.

## Heroes (`src/game/ai/hero/`)

`brain.ts` runs every 300 ms for each hero. It goes down the `RULES` list, in order of priority:

1. staying alive (`survival.ts`, `retreat.ts`)
2. the human leader and the orders given to them
3. breaking out of trouble (cornered, stuck)
4. group life (`group.ts`, `follow.ts`; `../heroSession.ts` says how many people they want around today), an open trade window
5. danger and people: war, self-defence, revenge, PK (`war.ts`, `pvp.ts`, `danger.ts`)
6. small habits (greetings, whims)

A rule marked `ends` finishes the step when it returns true. If no rule ends it, the current mode runs, from the `MODES` table:

| Mode | File | What it is |
|---|---|---|
| decide | `decide.ts` | picks the next activity, by weight |
| hunt | `hunt.ts`, `quarry.ts` | picks the prey, fights, loots |
| town | `town.ts`, `market.ts`, `gear.ts` | shopping list, stop by stop |
| retreat | `retreat.ts` | falls back; town is the last refuge |
| follow | `follow.ts` | life in a group |
| pk, raid | `pvp.ts`, `war.ts` | fighting people |
| recover, dead | `retreat.ts`, `death.ts` | going back for the bag, waiting to return |

`h.brain.rule` holds the rule that ended the last step and `h.brain.retreatWhy` / `townWhy` hold the reasons: look there first
when a hero does something odd.

Where to tune:

- `supplyPlan.ts`: minimum potions per vocation
- `supplies.ts`: how many minutes of hunting the full stock covers
- `../heroRoles.ts`: how each vocation fights
- `../heroThreat.ts`: "do I win this fight?"
- `decide.ts`: what justifies a trip to town
- `../heroSession.ts`: style and company (alone, pair, trio, four) of each session
- `training.ts`: when a mage turns spare mana into potions

## Creatures (`src/game/ai/monster/`)

`brain.ts` has the `STATES` table (idle, chasing, attacking, returning…) and `states.ts` what each one does. `TACTICS` gives each
`behavior` in the creature data its way of fighting (`melee`, `skirmisher`). A new fighting style is a new entry in `TACTICS`
and the name in the creature's data. `senses.ts` is what they perceive, `moves.ts` how they walk, `lifecycle.ts` birth and return.

## Changing something

1. `node scripts/scorecard.mjs … --save before`
2. change it
3. the same command with `--save after --compare before`
4. if it is better, write it down in [AI-EVOLUTION.md](AI-EVOLUTION.md)

A refactor must keep the `print` line identical: it is a fingerprint of the final state of the world.
`SC_LOG=1` prints the timeline of each hero, with the reason of every retreat and trip.
`tests/scorecard/entry.ts` measures the frames right after entering the world.
