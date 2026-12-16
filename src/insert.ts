export type TranscriptEditor = {
  readonly isDestroyed: boolean
  insertText(text: string): void
}

export type TranscriptTarget = {
  /** The active OpenCode keymap mode. Dialogs use their own mode. */
  readonly mode: string
  readonly editor: TranscriptEditor | null | undefined
}

export type TranscriptPlacement = "inserted" | "unavailable"
export type TranscriptDelivery = "inserted" | "copied" | "alerted"

/**
 * Put a transcript into the composer. Only the base keymap mode owns the composer; a dialog's
 * editor also reports as focused, so the mode guard keeps dictation out of it.
 */
export function placeTranscript(target: TranscriptTarget, text: string): TranscriptPlacement {
  if (target.mode !== "base") return "unavailable"
  const editor = target.editor
  if (!editor || editor.isDestroyed) return "unavailable"
  editor.insertText(text)
  return "inserted"
}

/**
 * Place a transcript where the user expects it: the same composer and route that were active
 * when recording started. A route change or an unfocused composer falls back to the clipboard,
 * and a clipboard failure shows the text so it is never lost.
 */
export function deliverTranscript(input: {
  readonly routeChanged: boolean
  readonly target: TranscriptTarget
  readonly text: string
  readonly copy: (text: string) => boolean
  readonly alert: (text: string) => void
}): TranscriptDelivery {
  if (!input.routeChanged && placeTranscript(input.target, input.text) === "inserted") return "inserted"
  if (input.copy(input.text)) return "copied"
  input.alert(input.text)
  return "alerted"
}
