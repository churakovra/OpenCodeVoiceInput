export type RecordingSource = "key" | "palette"

export type Phase = "idle" | "recording" | "transcribing"

export type KeyInput = {
  readonly name: string
  readonly eventType?: string
  readonly repeated?: boolean
}

export type HoldState = {
  readonly heldKey: string | undefined
}

export const initialHoldState: HoldState = { heldKey: undefined }

export type PressResult =
  | { readonly command: "ignore"; readonly hold: HoldState }
  | { readonly command: "start"; readonly hold: HoldState }
  | { readonly command: "stop"; readonly hold: HoldState }

export type ReleaseResult =
  | { readonly command: "ignore"; readonly hold: HoldState }
  | { readonly command: "release"; readonly hold: HoldState }
  | { readonly command: "stop"; readonly hold: HoldState }

/**
 * The shortcut starts from idle and remembers the key that was actually pressed, stops on a
 * fresh press while recording, and ignores key repeat. Capturing the event key keeps custom
 * cli.json bindings and OpenTUI key aliases working without parsing the configured binding.
 */
export function pressShortcut(input: {
  readonly hold: HoldState
  readonly phase: Phase
  readonly event: KeyInput
}): PressResult {
  if (input.event.repeated) return { command: "ignore", hold: input.hold }
  if (input.phase === "recording") return { command: "stop", hold: initialHoldState }
  if (input.phase === "idle") {
    return { command: "start", hold: { heldKey: input.event.name.toLowerCase() } }
  }
  return { command: "ignore", hold: input.hold }
}

/**
 * Releasing the captured key ends a key-started recording. Releasing before the async
 * recorder is ready clears the captured key so the start path can stop immediately once the
 * recorder exists. Palette-started recordings are not ended by key releases.
 */
export function releaseShortcut(input: {
  readonly hold: HoldState
  readonly phase: Phase
  readonly startedFrom: RecordingSource | undefined
  readonly event: KeyInput
}): ReleaseResult {
  const heldKey = input.hold.heldKey
  if (input.event.eventType !== "release" || !heldKey) return { command: "ignore", hold: input.hold }
  if (input.event.name.toLowerCase() !== heldKey) return { command: "ignore", hold: input.hold }
  if (input.phase === "recording" && input.startedFrom === "key") {
    return { command: "stop", hold: initialHoldState }
  }
  return { command: "release", hold: initialHoldState }
}

/** A key-started recording whose key was released while the recorder was starting stops at once. */
export function releasedBeforeReady(source: RecordingSource, hold: HoldState): boolean {
  return source === "key" && !hold.heldKey
}
