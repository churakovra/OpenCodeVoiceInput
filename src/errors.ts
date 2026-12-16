export type VoiceInputErrorKind = "auth" | "model" | "input" | "provider"

export class VoiceInputError extends Error {
  constructor(
    readonly kind: VoiceInputErrorKind,
    message: string,
  ) {
    super(message)
    this.name = "VoiceInputError"
  }
}
