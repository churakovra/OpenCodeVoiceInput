export type VoiceInputSettings = {
  /** `providerID/modelID` of the transcription model. */
  readonly model: string
  /** Spoken language hint, such as `en`. Unset lets the provider detect it. */
  readonly language?: string
  /** Keybinding for the start/stop command. */
  readonly keybind: string
  /** Hard stop for a recording, in seconds. */
  readonly maxSeconds: number
  /** `providerID/modelID` of an optional cleanup model, or undefined to keep the raw transcript. */
  readonly polish?: string
  /** Executable used by the `local/whisper` backend. */
  readonly whisperBinary?: string
  /** GGML model file used by the `local/whisper` backend. */
  readonly whisperModel?: string
}

export const DEFAULT_MODEL = "local/whisper"
export const DEFAULT_KEYBIND = "super+l"
export const DEFAULT_MAX_SECONDS = 120
export const MAX_SECONDS_LIMIT = 600

function stringOption(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined
}

function positiveNumber(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return fallback
  const seconds = Math.trunc(value)
  if (seconds <= 0) return fallback
  return Math.min(seconds, MAX_SECONDS_LIMIT)
}

/** Parse a `providerID/modelID` reference. The model ID may contain slashes. */
export function parseModelRef(input: string): { providerID: string; modelID: string } {
  const index = input.indexOf("/")
  if (index <= 0 || index === input.length - 1) {
    throw new Error(`Expected "provider/model", got "${input}"`)
  }
  return { providerID: input.slice(0, index), modelID: input.slice(index + 1) }
}

function parseModelOption(value: unknown): string | undefined {
  const ref = stringOption(value)
  if (ref === undefined) return undefined
  try {
    parseModelRef(ref)
    return ref
  } catch {
    return undefined
  }
}

export function parseSettings(options: Readonly<Record<string, unknown>>): VoiceInputSettings {
  return {
    model: parseModelOption(options.model) ?? DEFAULT_MODEL,
    language: stringOption(options.language),
    keybind: stringOption(options.keybind) ?? DEFAULT_KEYBIND,
    maxSeconds: positiveNumber(options.maxSeconds, DEFAULT_MAX_SECONDS),
    polish: parseModelOption(options.polish),
    whisperBinary: stringOption(options.whisperBinary),
    whisperModel: stringOption(options.whisperModel),
  }
}

export function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds))
  const minutes = Math.floor(safe / 60)
  const rest = safe % 60
  return `${minutes}:${rest.toString().padStart(2, "0")}`
}

export function shouldAutoStop(elapsedSeconds: number, maxSeconds: number): boolean {
  return Number.isFinite(elapsedSeconds) && elapsedSeconds >= maxSeconds
}
