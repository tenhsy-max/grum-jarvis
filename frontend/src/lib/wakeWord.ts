/**
 * Grum Jarvis talks freely: a wake word (“구름아”) saved by an older build must never keep
 * asking for it. The reset is keyed by a version stored inside the settings themselves
 * (`wakeOffV`) — the old one-time flag `ultron.grum.wakeOff` could stay set while
 * `wakeWord` remained true, so it is no longer trusted. Turning the checkbox on in Settings
 * saves `wakeOffV` with it, so the user's own later choice is kept.
 */

export const WAKE_OFF_V = 2;
export const WAKE_OFF_MIGRATED = 'ultron.grum.wakeOff'; // old flag, removed on migration

export type WakeMigration = { wakeWord: boolean; wakeOffV: number; migrated: boolean };

export function migrateWakeWord(saved: Record<string, unknown>): WakeMigration {
  const migrated = saved.wakeOffV !== WAKE_OFF_V;
  // Only a real boolean true counts: a string or number left in storage can never gate the mic.
  return { wakeWord: migrated ? false : saved.wakeWord === true, wakeOffV: WAKE_OFF_V, migrated };
}
