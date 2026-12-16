import { describe, expect, test } from "bun:test"
import {
  initialHoldState,
  pressShortcut,
  releaseShortcut,
  releasedBeforeReady,
  type HoldState,
} from "../src/hold"

function held(heldKey: string): HoldState {
  return { heldKey }
}

describe("pressShortcut", () => {
  test("starts from idle and remembers the pressed key", () => {
    expect(pressShortcut({ hold: initialHoldState, phase: "idle", event: { name: "L", eventType: "press" } })).toEqual({
      command: "start",
      hold: held("l"),
    })
  })

  test("uses the event key instead of any configured binding text", () => {
    expect(
      pressShortcut({ hold: initialHoldState, phase: "idle", event: { name: "space", eventType: "press" } }).hold,
    ).toEqual(held("space"))
  })

  test("stops recording on a fresh press and clears the held key", () => {
    expect(
      pressShortcut({ hold: held("l"), phase: "recording", event: { name: "l", eventType: "press" } }),
    ).toEqual({ command: "stop", hold: initialHoldState })
  })

  test("ignores key repeat while held", () => {
    expect(
      pressShortcut({
        hold: held("l"),
        phase: "recording",
        event: { name: "l", eventType: "press", repeated: true },
      }),
    ).toEqual({ command: "ignore", hold: held("l") })
  })

  test("ignores presses while transcribing", () => {
    expect(
      pressShortcut({ hold: initialHoldState, phase: "transcribing", event: { name: "l", eventType: "press" } }),
    ).toEqual({ command: "ignore", hold: initialHoldState })
  })
})

describe("releaseShortcut", () => {
  test("stops a key-started recording when its key is released", () => {
    expect(
      releaseShortcut({
        hold: held("l"),
        phase: "recording",
        startedFrom: "key",
        event: { name: "l", eventType: "release" },
      }),
    ).toEqual({ command: "stop", hold: initialHoldState })
  })

  test("clears the held key when released before the recorder is ready", () => {
    expect(
      releaseShortcut({
        hold: held("l"),
        phase: "idle",
        startedFrom: undefined,
        event: { name: "l", eventType: "release" },
      }),
    ).toEqual({ command: "release", hold: initialHoldState })
  })

  test("does not stop a palette-started recording even with a matching release", () => {
    expect(
      releaseShortcut({
        hold: held("l"),
        phase: "recording",
        startedFrom: "palette",
        event: { name: "l", eventType: "release" },
      }),
    ).toEqual({ command: "release", hold: initialHoldState })
  })

  test("ignores releases of other keys without clearing the held key", () => {
    expect(
      releaseShortcut({
        hold: held("l"),
        phase: "recording",
        startedFrom: "key",
        event: { name: "a", eventType: "release" },
      }),
    ).toEqual({ command: "ignore", hold: held("l") })
  })

  test("ignores key presses", () => {
    expect(
      releaseShortcut({
        hold: held("l"),
        phase: "recording",
        startedFrom: "key",
        event: { name: "l", eventType: "press" },
      }),
    ).toEqual({ command: "ignore", hold: held("l") })
  })

  test("ignores releases with no held key", () => {
    expect(
      releaseShortcut({
        hold: initialHoldState,
        phase: "recording",
        startedFrom: "key",
        event: { name: "l", eventType: "release" },
      }),
    ).toEqual({ command: "ignore", hold: initialHoldState })
  })

  test("matches key names case-insensitively", () => {
    expect(
      releaseShortcut({
        hold: held("escape"),
        phase: "recording",
        startedFrom: "key",
        event: { name: "Escape", eventType: "release" },
      }),
    ).toEqual({ command: "stop", hold: initialHoldState })
  })
})

describe("releasedBeforeReady", () => {
  test("stops a key-started recording when the key was released during startup", () => {
    expect(releasedBeforeReady("key", initialHoldState)).toBe(true)
  })

  test("keeps recording while the key is still held", () => {
    expect(releasedBeforeReady("key", held("l"))).toBe(false)
  })

  test("never stops a palette-started recording", () => {
    expect(releasedBeforeReady("palette", initialHoldState)).toBe(false)
  })
})
