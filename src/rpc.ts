import { Rpc } from "@opencode/plugin/rpc"

const error = {
  type: "object",
  properties: {
    message: { type: "string" },
  },
  required: ["message"],
  additionalProperties: false,
} as const

export const VoiceInputRpc = Rpc.define({
  id: "voice-input",
  methods: {
    settings: {
      input: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          keybind: { type: "string" },
          maxSeconds: { type: "number" },
        },
        required: ["keybind", "maxSeconds"],
        additionalProperties: false,
      },
    },
    transcribe: {
      input: {
        type: "object",
        properties: {
          audio: { type: "string", description: "Base64-encoded audio bytes." },
          mime: { type: "string", description: "Audio media type, such as audio/wav." },
          model: { type: "string", description: "providerID/modelID; defaults to the plugin setting." },
          language: { type: "string", description: "Spoken language hint, such as en." },
          prompt: { type: "string", description: "Context that guides the transcript, such as names and terms." },
          polish: { type: "string", description: "providerID/modelID for an optional cleanup pass." },
        },
        required: ["audio", "mime"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          text: { type: "string" },
          raw: { type: "string" },
          language: { type: "string" },
          duration: { type: "number" },
          warning: { type: "string" },
        },
        required: ["text"],
        additionalProperties: false,
      },
      errors: {
        auth: error,
        model: error,
        input: error,
        provider: error,
      },
    },
  },
  events: {},
})

export type VoiceInputRequest = {
  readonly audio: string
  readonly mime: string
  readonly model?: string
  readonly language?: string
  readonly prompt?: string
  readonly polish?: string
}

export type VoiceInputResult = {
  readonly text: string
  readonly raw?: string
  readonly language?: string
  readonly duration?: number
  readonly warning?: string
}

export type VoiceInputUiSettings = {
  readonly keybind: string
  readonly maxSeconds: number
}
