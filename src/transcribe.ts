import type { VoiceInputRequest, VoiceInputResult } from "./rpc"
import { parseModelRef, type VoiceInputSettings } from "./settings"
import { VoiceInputError, type VoiceInputErrorKind } from "./errors"
import { isLocalModel, transcribeLocal } from "./local"

export { VoiceInputError, type VoiceInputErrorKind } from "./errors"

const MAX_AUDIO_BYTES = 25 * 1024 * 1024
const TRANSCRIBE_TIMEOUT_MS = 60_000
const MAX_ERROR_BODY = 1_000

export type TranscriptionModel = {
  readonly id: string
  readonly modelID?: string
  readonly providerID: string
  readonly name: string
  readonly headers?: Readonly<Record<string, string>>
  readonly settings?: Readonly<Record<string, unknown>>
}

type ProviderInfo = {
  readonly integrationID?: string
  readonly settings?: Readonly<Record<string, unknown>>
}

type Connection = {
  readonly type?: string
  readonly status?: { readonly status?: string }
}

type Credential =
  | { readonly type: "oauth"; readonly access: string }
  | { readonly type: "key"; readonly key: string }
  | { readonly type: "external" }

/**
 * The slice of the server plugin context this module needs. Keeping it structural makes the
 * transcription client testable without constructing a full plugin context.
 */
export type TranscriptionContext = {
  model: {
    list(input: { types?: readonly string[] }): Promise<{ data: readonly TranscriptionModel[] }>
  }
  provider: {
    get(input: { providerID: string }): Promise<{ data: ProviderInfo }>
  }
  integration: {
    connection: {
      active(integrationID: string): Promise<Connection | undefined>
      resolve(connection: Connection): Promise<Credential | undefined>
    }
  }
  experimental: {
    generate: {
      text(input: {
        model: { providerID: string; id: string }
        prompt: string
      }): Promise<{ text: string }>
    }
  }
}

export type TranscriptionTarget = {
  readonly baseURL: string
  readonly token: string
  readonly headers: Readonly<Record<string, string>>
  readonly model: TranscriptionModel
}

export type ParsedTranscript = {
  readonly text: string
  readonly language?: string
  readonly duration?: number
}

export function mimeExtension(mime: string): string {
  switch (mime.split(";")[0]?.trim().toLowerCase()) {
    case "audio/wav":
    case "audio/wave":
    case "audio/x-wav":
      return "wav"
    case "audio/mpeg":
    case "audio/mp3":
      return "mp3"
    case "audio/mp4":
    case "audio/m4a":
    case "audio/x-m4a":
      return "m4a"
    case "audio/webm":
      return "webm"
    case "audio/ogg":
    case "audio/opus":
      return "ogg"
    case "audio/flac":
      return "flac"
    default:
      return "wav"
  }
}

function streamsEvents(modelID: string): boolean {
  return !modelID.startsWith("whisper")
}

function languageField(modelID: string): "language" | "languages" {
  return modelID.startsWith("gpt-transcribe") ? "languages" : "language"
}

export function buildFormData(
  model: TranscriptionModel,
  audio: Uint8Array,
  input: Pick<VoiceInputRequest, "mime" | "language" | "prompt">,
): FormData {
  const modelID = model.modelID ?? model.id
  const form = new FormData()
  form.append("file", new Blob([audio], { type: input.mime }), `audio.${mimeExtension(input.mime)}`)
  form.append("model", modelID)
  if (input.language) {
    if (languageField(modelID) === "languages") form.append("languages[]", input.language)
    else form.append("language", input.language)
  }
  if (input.prompt) form.append("prompt", input.prompt)
  if (streamsEvents(modelID)) form.append("stream", "true")
  return form
}

export async function resolveTarget(ctx: TranscriptionContext, ref: string): Promise<TranscriptionTarget> {
  const { providerID, modelID } = parseModelRef(ref)
  const models = await ctx.model.list({ types: ["transcription"] })
  const model = models.data.find((candidate) => candidate.providerID === providerID && candidate.id === modelID)
  if (!model) {
    throw new VoiceInputError("model", `Transcription model is not available: ${ref}`)
  }

  const provider = await ctx.provider.get({ providerID })
  const integrationID = provider.data.integrationID ?? providerID
  const connection = await ctx.integration.connection.active(integrationID)
  if (!connection) {
    throw new VoiceInputError("auth", `No ${providerID} account is connected.`)
  }
  if (connection.status?.status === "needs_auth") {
    throw new VoiceInputError("auth", `${providerID} needs you to sign in again.`)
  }

  const credential = await ctx.integration.connection.resolve(connection)
  if (!credential) {
    throw new VoiceInputError("auth", `No usable ${providerID} credential was found.`)
  }
  if (credential.type === "external") {
    throw new VoiceInputError("auth", `${providerID} uses an auth method this plugin cannot read.`)
  }
  const token = credential.type === "oauth" ? credential.access : credential.key
  if (!token) {
    throw new VoiceInputError("auth", `${providerID} did not return an access token.`)
  }

  const baseURL = stringSetting(model.settings?.baseURL) ?? stringSetting(provider.data.settings?.baseURL)
  if (!baseURL) {
    throw new VoiceInputError("model", `No base URL is configured for ${ref}.`)
  }

  return {
    baseURL: baseURL.replace(/\/+$/, ""),
    token,
    headers: model.headers ?? {},
    model,
  }
}

function stringSetting(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined
}

function errorKind(status: number): VoiceInputErrorKind {
  if (status === 401 || status === 403) return "auth"
  if (status === 404) return "model"
  if (status === 400 || status === 409 || status === 422) return "input"
  return "provider"
}

function errorMessage(status: number, body: string): string {
  if (status === 401 || status === 403) {
    return "The transcription provider rejected the credential. Sign in again or check the account's API access."
  }
  if (status === 404) return "The transcription model is not available for this account."
  if (status === 429) return "Transcription is rate limited. Try again shortly."
  const parsed = parseErrorBody(body)
  if (parsed) return parsed
  if (status === 400 || status === 422) return "The transcription request was rejected."
  return `Transcription failed (HTTP ${status}).`
}

function parseErrorBody(body: string): string | undefined {
  const trimmed = body.trim()
  if (!trimmed) return undefined
  try {
    const value = JSON.parse(trimmed) as {
      error?: { message?: unknown } | string
      message?: unknown
    }
    const error = value.error
    if (typeof error === "string" && error.trim()) return error.trim().slice(0, 500)
    if (error && typeof error === "object" && typeof error.message === "string" && error.message.trim()) {
      return error.message.trim().slice(0, 500)
    }
    if (typeof value.message === "string" && value.message.trim()) return value.message.trim().slice(0, 500)
  } catch {
    // Not JSON; fall through to a short text body.
  }
  if (trimmed.startsWith("<")) return undefined
  return trimmed.slice(0, 500)
}

async function responseError(response: Response): Promise<VoiceInputError> {
  let body = ""
  try {
    body = (await response.text()).slice(0, MAX_ERROR_BODY)
  } catch {
    // The body is optional.
  }
  return new VoiceInputError(errorKind(response.status), errorMessage(response.status, body))
}

type StreamEvent = {
  type?: string
  delta?: unknown
  text?: unknown
  language?: unknown
  duration?: unknown
  message?: unknown
  error?: { message?: unknown }
}

async function parseSse(response: Response): Promise<ParsedTranscript> {
  if (!response.body) throw new VoiceInputError("provider", "The transcription stream was empty.")

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  let deltas = ""
  let done: ParsedTranscript | undefined
  let failure: string | undefined
  let dataLines: string[] = []

  const consume = (data: string) => {
    if (!data || data === "[DONE]") return
    let event: StreamEvent
    try {
      event = JSON.parse(data) as StreamEvent
    } catch {
      throw new VoiceInputError("provider", "The transcription stream returned malformed data.")
    }
    switch (event.type) {
      case "transcript.text.delta":
        if (typeof event.delta === "string") deltas += event.delta
        break
      case "transcript.text.done":
        if (typeof event.text === "string") {
          done = {
            text: event.text,
            ...(typeof event.language === "string" ? { language: event.language } : {}),
            ...(typeof event.duration === "number" ? { duration: event.duration } : {}),
          }
        }
        break
      case "error": {
        const message =
          typeof event.error?.message === "string"
            ? event.error.message
            : typeof event.message === "string"
              ? event.message
              : "The transcription provider reported an error."
        failure = message
        break
      }
      default:
        // Providers may add event types; ignore ones this client does not use.
        break
    }
  }

  const line = (raw: string) => {
    const value = raw.endsWith("\r") ? raw.slice(0, -1) : raw
    if (value === "") {
      if (dataLines.length > 0) {
        consume(dataLines.join("\n"))
        dataLines = []
      }
      return
    }
    if (!value.startsWith("data:")) return
    dataLines.push(value.slice(5).replace(/^ /, ""))
  }

  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      buffer += decoder.decode(chunk.value, { stream: true })
      let index = buffer.indexOf("\n")
      while (index !== -1) {
        line(buffer.slice(0, index))
        buffer = buffer.slice(index + 1)
        index = buffer.indexOf("\n")
      }
    }
    buffer += decoder.decode()
    if (buffer.length > 0) line(buffer)
    if (dataLines.length > 0) consume(dataLines.join("\n"))
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }

  if (failure) throw new VoiceInputError("provider", failure)
  if (done) return done
  return { text: deltas }
}

export async function parseTranscriptionResponse(response: Response): Promise<ParsedTranscript> {
  if (!response.ok) throw await responseError(response)

  const type = response.headers.get("content-type")?.toLowerCase() ?? ""
  if (type.includes("text/event-stream")) return parseSse(response)
  if (type.includes("application/json")) {
    const value = (await response.json()) as {
      text?: unknown
      language?: unknown
      duration?: unknown
    }
    if (typeof value.text !== "string") {
      throw new VoiceInputError("provider", "The transcription response did not include text.")
    }
    return {
      text: value.text,
      ...(typeof value.language === "string" ? { language: value.language } : {}),
      ...(typeof value.duration === "number" ? { duration: value.duration } : {}),
    }
  }

  const text = await response.text()
  if (!text.trim()) throw new VoiceInputError("provider", "The transcription response was empty.")
  return { text }
}

function timeoutSignal(signal: AbortSignal | undefined): AbortSignal {
  const timeout = AbortSignal.timeout(TRANSCRIBE_TIMEOUT_MS)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

function networkError(error: unknown): VoiceInputError {
  if (error instanceof DOMException && error.name === "AbortError") {
    return new VoiceInputError("provider", "Transcription was cancelled.")
  }
  const message = error instanceof Error ? error.message : String(error)
  return new VoiceInputError("provider", `Could not reach the transcription service: ${message}`)
}

function parseFailure(error: unknown): VoiceInputError {
  if (error instanceof VoiceInputError) return error
  if (error instanceof DOMException && error.name === "AbortError") {
    return new VoiceInputError("provider", "Transcription was interrupted.")
  }
  const message = error instanceof Error ? error.message : String(error)
  return new VoiceInputError("provider", `The transcription response could not be read: ${message}`)
}

async function polishTranscript(
  ctx: TranscriptionContext,
  text: string,
  ref: string,
): Promise<string> {
  const { providerID, modelID } = parseModelRef(ref)
  const generate = ctx.experimental?.generate?.text
  if (typeof generate !== "function") {
    throw new Error("Transcript cleanup is not supported by this OpenCode version.")
  }
  const result = await generate({
    model: { providerID, id: modelID },
    prompt: [
      "Rewrite the dictated text below for a coding assistant prompt.",
      "Fix punctuation and capitalization, remove filler words, and keep code, file names, commands, and technical terms exactly as written.",
      "Do not answer the text. Do not add new content. Return only the rewritten text.",
      "",
      "Dictation:",
      text,
    ].join("\n"),
  })
  const polished = result.text.trim()
  if (!polished) throw new Error("The cleanup model returned no text.")
  return polished
}

export function decodeAudio(input: VoiceInputRequest, maxBytes = MAX_AUDIO_BYTES): Uint8Array {
  if (!/^audio\/[a-z0-9.+-]+(?:\s*;.*)?$/i.test(input.mime)) {
    throw new VoiceInputError("input", "Expected an audio media type.")
  }
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(input.audio) || input.audio.length === 0) {
    throw new VoiceInputError("input", "The audio payload is not valid base64.")
  }
  const maxBase64Length = Math.ceil(maxBytes / 3) * 4
  if (input.audio.length > maxBase64Length) {
    throw new VoiceInputError("input", `The audio recording is too large (${maxBytes} bytes maximum).`)
  }
  const audio = new Uint8Array(Buffer.from(input.audio, "base64"))
  if (audio.byteLength === 0) throw new VoiceInputError("input", "The audio payload is empty.")
  if (audio.byteLength > maxBytes) {
    throw new VoiceInputError("input", `The audio recording is too large (${maxBytes} bytes maximum).`)
  }
  return audio
}

async function finish(
  ctx: TranscriptionContext,
  raw: string,
  polish: string | undefined,
  extra: { language?: string; duration?: number },
): Promise<VoiceInputResult> {
  if (!polish) return { text: raw, ...extra }
  try {
    const text = await polishTranscript(ctx, raw, polish)
    return { text, raw, ...extra }
  } catch (error) {
    return {
      text: raw,
      ...extra,
      warning: `Transcript cleanup failed: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
}

export async function transcribe(
  ctx: TranscriptionContext,
  input: VoiceInputRequest,
  settings: VoiceInputSettings,
  signal?: AbortSignal,
): Promise<VoiceInputResult> {
  const audio = decodeAudio(input)
  const ref = input.model?.trim() || settings.model
  const polish = input.polish?.trim() || settings.polish
  const language = input.language?.trim() || settings.language

  if (isLocalModel(ref)) {
    const raw = await transcribeLocal(
      audio,
      {
        binary: settings.whisperBinary,
        model: settings.whisperModel,
        language,
      },
      signal,
    )
    return finish(ctx, raw, polish, {
      ...(language ? { language } : {}),
    })
  }

  const target = await resolveTarget(ctx, ref)
  const form = buildFormData(target.model, audio, {
    mime: input.mime,
    language,
    prompt: input.prompt,
  })

  let response: Response
  try {
    response = await fetch(`${target.baseURL}/audio/transcriptions`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${target.token}`,
        ...target.headers,
      },
      body: form,
      signal: timeoutSignal(signal),
    })
  } catch (error) {
    throw networkError(error)
  }

  let transcript: ParsedTranscript
  try {
    transcript = await parseTranscriptionResponse(response)
  } catch (error) {
    throw parseFailure(error)
  }
  const raw = transcript.text.trim()
  if (!raw) throw new VoiceInputError("provider", "No speech was detected.")

  return finish(ctx, raw, polish, {
    ...(transcript.language ? { language: transcript.language } : {}),
    ...(transcript.duration !== undefined ? { duration: transcript.duration } : {}),
  })
}
