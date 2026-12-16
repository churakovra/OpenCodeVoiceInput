import { describe, expect, test } from "bun:test"
import {
  DEFAULT_KEYBIND,
  DEFAULT_MAX_SECONDS,
  DEFAULT_MODEL,
  formatDuration,
  parseModelRef,
  parseSettings,
  shouldAutoStop,
} from "../src/settings"

describe("parseSettings", () => {
  test("uses defaults when options are empty", () => {
    expect(parseSettings({})).toEqual({
      model: DEFAULT_MODEL,
      language: undefined,
      keybind: DEFAULT_KEYBIND,
      maxSeconds: DEFAULT_MAX_SECONDS,
      polish: undefined,
      whisperBinary: undefined,
      whisperModel: undefined,
    })
  })

  test("reads valid overrides", () => {
    expect(
      parseSettings({
        model: "openai/gpt-4o-transcribe",
        language: " de ",
        keybind: "ctrl+space",
        maxSeconds: 30,
        polish: "opencode-go/deepseek-v4.1-flash",
        whisperBinary: "/opt/homebrew/bin/whisper-cli",
        whisperModel: "/models/ggml-base.en.bin",
      }),
    ).toEqual({
      model: "openai/gpt-4o-transcribe",
      language: "de",
      keybind: "ctrl+space",
      maxSeconds: 30,
      polish: "opencode-go/deepseek-v4.1-flash",
      whisperBinary: "/opt/homebrew/bin/whisper-cli",
      whisperModel: "/models/ggml-base.en.bin",
    })
  })

  test("falls back on malformed models and clamps the duration", () => {
    const settings = parseSettings({ model: "not-a-model", polish: "bad", maxSeconds: 10_000 })
    expect(settings.model).toBe(DEFAULT_MODEL)
    expect(settings.polish).toBeUndefined()
    expect(settings.maxSeconds).toBe(600)
  })

  test("ignores non-positive durations", () => {
    expect(parseSettings({ maxSeconds: 0 }).maxSeconds).toBe(DEFAULT_MAX_SECONDS)
    expect(parseSettings({ maxSeconds: 0.5 }).maxSeconds).toBe(DEFAULT_MAX_SECONDS)
    expect(parseSettings({ maxSeconds: -3 }).maxSeconds).toBe(DEFAULT_MAX_SECONDS)
    expect(parseSettings({ maxSeconds: Number.NaN }).maxSeconds).toBe(DEFAULT_MAX_SECONDS)
  })
})

describe("parseModelRef", () => {
  test("splits on the first slash", () => {
    expect(parseModelRef("opencode/gpt-transcribe")).toEqual({
      providerID: "opencode",
      modelID: "gpt-transcribe",
    })
    expect(parseModelRef("vendor/models/transcribe")).toEqual({
      providerID: "vendor",
      modelID: "models/transcribe",
    })
  })

  test("rejects incomplete references", () => {
    expect(() => parseModelRef("gpt-transcribe")).toThrow()
    expect(() => parseModelRef("/gpt-transcribe")).toThrow()
    expect(() => parseModelRef("opencode/")).toThrow()
  })
})

describe("formatDuration", () => {
  test("formats minutes and seconds", () => {
    expect(formatDuration(0)).toBe("0:00")
    expect(formatDuration(9)).toBe("0:09")
    expect(formatDuration(61)).toBe("1:01")
    expect(formatDuration(-4)).toBe("0:00")
  })
})

describe("shouldAutoStop", () => {
  test("stops at or after the limit", () => {
    expect(shouldAutoStop(119.9, 120)).toBe(false)
    expect(shouldAutoStop(120, 120)).toBe(true)
    expect(shouldAutoStop(121, 120)).toBe(true)
  })

  test("does not stop on a non-finite elapsed time", () => {
    expect(shouldAutoStop(Number.NaN, 120)).toBe(false)
    expect(shouldAutoStop(Number.POSITIVE_INFINITY, 120)).toBe(false)
  })
})
