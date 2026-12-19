// How hard today's activities are, and how that changes.
//
// This exists because of what a care home told us: the activities were far
// too hard. One of them asked people to say the days of the week backwards.
// That is a task out of a clinical screening battery, where the whole point
// is to be effortful enough to catch a deficit. Lifted into something
// somebody does on a Tuesday afternoon for their own sake, it is just a way
// of making a person feel stupid, which is the opposite of why they opened
// the app. An activity nobody can do is not a gentle challenge; it is a
// reason to stop coming back.
//
// So everything starts easy, and it only gets harder for someone who is
// visibly finding it easy. That is the actual case for difficulty: a person
// grows when the next thing is a little beyond the last thing, and never
// when it is far beyond.
//
// The shape of the rule is borrowed from the memory visits, which have done
// this for a while (see hintLevelFor in recall.js): going easier needs
// little evidence and happens quickly, going harder needs a run of evidence
// and happens slowly. Getting it wrong in the easy direction costs somebody
// one activity that was beneath them. Getting it wrong in the hard
// direction costs them the afternoon.
//
// Nothing here is ever shown to the person as a level or a score. They are
// not graded, and being at the gentlest setting is not a finding about
// anybody.

import { db } from "./data.js?v=0298610a2a";

export const DIFFICULTY_META = "difficulty";

/**
 * What each setting actually changes. The first one is deliberately very
 * easy, because somebody opening Capsule for the first time should finish
 * their first session rather than discover they cannot.
 */
export const LEVELS = {
  1: {
    level: 1,
    memoryWords: 3,      // of five; three is a real memory task and a kind one
    namingItems: 4,      // of six
    timed: false,        // no clock at all: a countdown is pressure by itself
    interferenceMax: 1,  // only the gentlest between-step tasks
    bridgeMax: 1,        // only the short, obvious word bridges
  },
  2: { level: 2, memoryWords: 4, namingItems: 5, timed: false, interferenceMax: 2, bridgeMax: 2 },
  3: { level: 3, memoryWords: 4, namingItems: 6, timed: true, seconds: 75, interferenceMax: 2, bridgeMax: 3 },
  4: { level: 4, memoryWords: 5, namingItems: 6, timed: true, seconds: 60, interferenceMax: 3, bridgeMax: 3 },
};

export const EASIEST = 1;
export const HARDEST = 4;

export function paramsFor(level) {
  return LEVELS[Math.min(HARDEST, Math.max(EASIEST, level || EASIEST))];
}

/* ---------------- Reading how a session went ---------------- */

// A score between 0 and 1 for the activities that have one, or null for the
// ones that are a conversation rather than a task. Only tasks with a real
// ceiling can say whether somebody found it easy.
function scoreOf(record) {
  const d = record.detail || {};
  switch (record.kind) {
    case "naming":
      return d.total ? d.gotten / d.total : null;
    case "word-recall":
      return d.total ? (d.found ?? 0) / d.total : null;
    case "fluency":
      // Counted against a modest target rather than a maximum: naming six
      // things is a good minute's work, not a pass mark.
      return typeof d.count === "number" ? Math.min(1, d.count / 6) : null;
    case "switching":
      return typeof d.switches === "number" ? Math.min(1, d.switches / 4) : null;
    default:
      return null;
  }
}

// Comfortable enough to suggest the next step up, and hard enough to
// suggest stepping back. The gap between them is wide on purpose: in
// between is where somebody is working at the right level, and nothing
// should move while that is true.
const COMFORTABLE = 0.8;
const STRUGGLED = 0.4;

const HARDER_WINDOW = 4;   // a run this long, mostly comfortable, to step up
const HARDER_NEEDED = 3;
const EASIER_WINDOW = 3;   // a shorter run, mostly hard, to step back
const EASIER_NEEDED = 2;

/**
 * The level this person's own history points at, walked forward from the
 * easiest setting so the history decides it rather than a stored number
 * that could drift out of step with what actually happened.
 */
export function levelFromHistory(activityLog, start = EASIEST) {
  const scored = [...activityLog]
    .sort((a, b) => new Date(a.date) - new Date(b.date))
    .map((r) => scoreOf(r))
    .filter((s) => s !== null);

  let level = start;
  let window = [];
  for (const score of scored) {
    window.push(score);
    const easy = window.slice(-HARDER_WINDOW).filter((s) => s >= COMFORTABLE).length;
    const hard = window.slice(-EASIER_WINDOW).filter((s) => s <= STRUGGLED).length;
    if (window.length >= EASIER_WINDOW && hard >= EASIER_NEEDED && level > EASIEST) {
      level--;
      window = [];
    } else if (window.length >= HARDER_WINDOW && easy >= HARDER_NEEDED && level < HARDEST) {
      level++;
      window = [];
    }
  }
  return level;
}

/**
 * Where somebody starts before they have played anything.
 *
 * Their journal is the only evidence available, and it is weak evidence: a
 * short entry may mean a quiet day rather than anything about the person.
 * So it can lift the starting point by one at most, and only for somebody
 * writing plainly fluently. Everybody else starts at the gentlest setting,
 * which is the right place to be wrong.
 */
export function startingLevel(entries) {
  const journals = entries.filter((e) => e.type === "journal" && e.metrics);
  if (journals.length < 3) return EASIEST;
  const recent = journals.slice(-5);
  const words = recent.reduce((sum, e) => sum + (e.metrics.wordCount || 0), 0) / recent.length;
  const nouns = recent.reduce((sum, e) => sum + (e.metrics.nounRate || 0), 0) / recent.length;
  return words >= 60 && nouns >= 0.45 ? EASIEST + 1 : EASIEST;
}

/** The setting to use right now, and the numbers that go with it. */
export async function currentDifficulty(entries, activityLog) {
  const forced = await db.getMeta(DIFFICULTY_META).catch(() => null);
  if (typeof forced === "number") return paramsFor(forced);
  const level = levelFromHistory(activityLog, startingLevel(entries));
  return paramsFor(level);
}

/** Set by hand, for a centre that knows a person better than the app does. */
export async function setDifficulty(level) {
  if (level === null) return db.setMeta(DIFFICULTY_META, undefined);
  return db.setMeta(DIFFICULTY_META, paramsFor(level).level);
}
