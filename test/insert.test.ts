import { describe, expect, test } from "bun:test"
import { deliverTranscript, placeTranscript, type TranscriptEditor } from "../src/insert"

function editor(overrides: Partial<TranscriptEditor> = {}): TranscriptEditor & { texts: string[] } {
  const texts: string[] = []
  return {
    isDestroyed: false,
    texts,
    insertText(text) {
      texts.push(text)
    },
    ...overrides,
  }
}

describe("placeTranscript", () => {
  test("inserts into the composer at its cursor", () => {
    const target = editor()
    expect(placeTranscript({ mode: "base", editor: target }, "hello")).toBe("inserted")
    expect(target.texts).toEqual(["hello"])
  })

  test("never inserts into a dialog editor", () => {
    const target = editor()
    expect(placeTranscript({ mode: "modal", editor: target }, "hello")).toBe("unavailable")
    expect(target.texts).toEqual([])
  })

  test("does nothing when no editor is focused", () => {
    expect(placeTranscript({ mode: "base", editor: null }, "hello")).toBe("unavailable")
  })

  test("does nothing when the editor is destroyed", () => {
    const target = editor({ isDestroyed: true })
    expect(placeTranscript({ mode: "base", editor: target }, "hello")).toBe("unavailable")
    expect(target.texts).toEqual([])
  })
})

describe("deliverTranscript", () => {
  test("inserts into the same composer when the route is unchanged", () => {
    const target = editor()
    let copied = false
    let alerted = false
    expect(
      deliverTranscript({
        routeChanged: false,
        target: { mode: "base", editor: target },
        text: "hello",
        copy: () => {
          copied = true
          return true
        },
        alert: () => {
          alerted = true
        },
      }),
    ).toBe("inserted")
    expect(target.texts).toEqual(["hello"])
    expect(copied).toBe(false)
    expect(alerted).toBe(false)
  })

  test("copies instead of inserting when the route changed", () => {
    const target = editor()
    let copiedText: string | undefined
    let alerted = false
    expect(
      deliverTranscript({
        routeChanged: true,
        target: { mode: "base", editor: target },
        text: "hello",
        copy: (text) => {
          copiedText = text
          return true
        },
        alert: () => {
          alerted = true
        },
      }),
    ).toBe("copied")
    expect(target.texts).toEqual([])
    expect(copiedText).toBe("hello")
    expect(alerted).toBe(false)
  })

  test("shows the transcript when copying fails", () => {
    let alertedText: string | undefined
    expect(
      deliverTranscript({
        routeChanged: false,
        target: { mode: "modal", editor: editor() },
        text: "hello",
        copy: () => false,
        alert: (text) => {
          alertedText = text
        },
      }),
    ).toBe("alerted")
    expect(alertedText).toBe("hello")
  })

  test("copies when a dialog owns the focused editor", () => {
    const target = editor()
    let copiedText: string | undefined
    expect(
      deliverTranscript({
        routeChanged: false,
        target: { mode: "modal", editor: target },
        text: "hello",
        copy: (text) => {
          copiedText = text
          return true
        },
        alert: () => {},
      }),
    ).toBe("copied")
    expect(target.texts).toEqual([])
    expect(copiedText).toBe("hello")
  })
})
