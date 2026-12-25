import { expect, it } from 'vitest';
import { migrateWakeWord, WAKE_OFF_V } from './wakeWord';

it('resets a wake word saved by an older build, whatever the old one-time flag said', () => {
  // Old build: wakeWord true and no version in the settings (even if ultron.grum.wakeOff was already set).
  expect(migrateWakeWord({ wakeWord: true })).toEqual({ wakeWord: false, wakeOffV: WAKE_OFF_V, migrated: true });
  expect(migrateWakeWord({ wakeWord: true, wakeOffV: 1 })).toEqual({ wakeWord: false, wakeOffV: WAKE_OFF_V, migrated: true });
  // Next time it is already at this version: no second reset.
  expect(migrateWakeWord({ wakeWord: false, wakeOffV: WAKE_OFF_V }).migrated).toBe(false);
});

it('keeps a wake word the user turned on after the reset', () => {
  expect(migrateWakeWord({ wakeWord: true, wakeOffV: WAKE_OFF_V })).toEqual({ wakeWord: true, wakeOffV: WAKE_OFF_V, migrated: false });
});

it('treats anything but a real boolean true as off', () => {
  expect(migrateWakeWord({ wakeWord: 'true', wakeOffV: WAKE_OFF_V }).wakeWord).toBe(false);
  expect(migrateWakeWord({ wakeWord: 1, wakeOffV: WAKE_OFF_V }).wakeWord).toBe(false);
  expect(migrateWakeWord({}).wakeWord).toBe(false);
});
