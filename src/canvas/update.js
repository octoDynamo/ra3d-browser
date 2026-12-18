// Is it time for an update? ra3d does not ask any server. Firefox gets a new version every four
// weeks, so an engine that is older than a month has missed one, and its security fixes.

const DAY = 24 * 60 * 60 * 1000;
const MONTH = 30 * DAY;
export const WEEK = 7 * DAY;

/** When an engine was made. It is in its build number: 20261215210712 is 15 December 2026, 21:07:12. */
export function madeOn(buildID) {
  const [, year, month, day] = /^(\d{4})(\d\d)(\d\d)/.exec(buildID) ?? [];
  return Date.UTC(year, month - 1, day);
}

/** @param {number} quietUntil the person said "Later" and does not want to hear of it before then */
export const isOld = (buildID, quietUntil = 0, now = Date.now()) => now > madeOn(buildID) + MONTH && now > quietUntil;
