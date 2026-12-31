// The mind of the heroes (characters played by the game), split by subject in `./hero`.
// This file is only the public door: the rest of the game imports from here. See docs/AI.md for the map of the parts.
export { type HeroMode, type HeroBrainState, type HumanState, newHumanState, newHeroBrain } from './hero/state';
export { heroActivity, changeAffinity, heroSay, profileOf, heroStatusLine } from './hero/voice';
export { healGoalFor } from './hero/supplies';
export { bestUpgrade } from './hero/gear';
export { updateHeroBrain } from './hero/brain';
export { trappedBy } from './hero/survival';
export { huntChoiceDebug } from './hero/quarry';
export { type ManaEffort } from './hero/spells';
export { reactNearby } from './hero/social';
export { heroOnEvent } from './hero/events';
export { answerInviteNow, summonHero } from './hero/group';
export { heroFollowTick } from './hero/follow';
export { heroWarChanged } from './hero/war';
export { orderHero } from './hero/orders';
export { heroHelpers } from './hero/testing';
