import { expect, test } from "bun:test";
import { ChatTimers } from "./timers";

const first = { id: "a", version: 1, message: "First", intervalMinutes: 1 };
const second = { ...first, id: "b", message: "Second" };
const minute = 60_000;

test("timers wait a full interval and never replay missed posts", () => {
  const clock = new ChatTimers();
  expect(clock.next([first], 0)).toBeUndefined();
  expect(clock.next([first], minute - 1)).toBeUndefined();
  expect(clock.next([first], 30 * minute)).toEqual(first);
  expect(clock.next([first], 30 * minute + 1)).toBeUndefined();
  expect(clock.next([first], 31 * minute)).toEqual(first);
});

test("simultaneous timers are spaced at least one minute apart and take turns", () => {
  const clock = new ChatTimers();
  const timers = [first, second];
  clock.next(timers, 0);
  expect(clock.next(timers, minute)).toEqual(first);
  expect(clock.next(timers, 2 * minute - 1)).toBeUndefined();
  expect(clock.next(timers, 2 * minute)).toEqual(second);
  expect(clock.next(timers, 3 * minute)).toEqual(first);
});

test("offline, muted, edited and paused timers start fresh", () => {
  const clock = new ChatTimers();
  const edited = { ...first, version: 2 };
  clock.next([first], 0);
  clock.reset();
  expect(clock.next([first], minute)).toBeUndefined();
  expect(clock.next([edited], 2 * minute)).toBeUndefined();
  expect(clock.next([], 3 * minute)).toBeUndefined();
  expect(clock.next([edited], 4 * minute)).toBeUndefined();
  expect(clock.next([edited], 5 * minute)).toEqual(edited);
});
