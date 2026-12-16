import { afterEach, describe, expect, test } from "bun:test"
import {
  buildFormData,
  decodeAudio,
  parseTranscriptionResponse,
  resolveTarget,
  transcribe,
  VoiceInputError,
  type TranscriptionContext,
  type TranscriptionModel,
} from "../src/transcribe"
import { parseSettings } from "../src/settings"

const model: TranscriptionModel = {
  id: "gpt-transcribe",
  providerID: "opencode",
  name: "GPT-Transcribe",
  headers: { "x-opencode-org-id": "org_1" },
  settings: { baseURL: "https://opencode.ai/inference/openai/v1/" },
}

function context(overrides: Partial<TranscriptionContext> = {}): TranscriptionContext {
  return {
    model: { list: async () => ({ data: [model] }) },
    provider: {
      get: async () => ({
        data: {
          integrationID: "opencode",
          settings: { baseURL: "https://opencode.ai/inference/openai/v1" },
        },
      }),
    },
    integration: {
      connection: {
        active: async () => ({ type: "credential" }),
        resolve: async () => ({ type: "oauth", access: "token" }),
      },
    },
    experimental: {
      generate: { text: async () => ({ text: "polished" }) },
    },
    ...overrides,
  } as TranscriptionContext
}

const audio = new Uint8Array([1, 2, 3, 4])
const base64 = Buffer.from(audio).toString("base64")

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

describe("buildFormData", () => {
  test("uses languages[] and streaming for gpt-transcribe", () => {
    const form = buildFormData(model, audio, { mime: "audio/wav", language: "en", prompt: "OpenCode" })
    expect(form.get("model")).toBe("gpt-transcribe")
    expect(form.get("languages[]")).toBe("en")
    expect(form.get("language")).toBeNull()
    expect(form.get("prompt")).toBe("OpenCode")
    expect(form.get("stream")).toBe("true")
    expect((form.get("file") as File).name).toBe("audio.wav")
  })

  test("uses language and no stream for whisper", () => {
    const whisper: TranscriptionModel = { ...model, id: "whisper-1", modelID: "whisper-1" }
    const form = buildFormData(whisper, audio, { mime: "audio/mpeg", language: "de" })
    expect(form.get("model")).toBe("whisper-1")
    expect(form.get("language")).toBe("de")
    expect(form.get("languages[]")).toBeNull()
    expect(form.get("stream")).toBeNull()
    expect((form.get("file") as File).name).toBe("audio.mp3")
  })
})

describe("parseTranscriptionResponse", () => {
  test("reads a JSON response", async () => {
    const response = new Response(JSON.stringify({ text: "hello", language: "en", duration: 1.5 }), {
      headers: { "content-type": "application/json" },
    })
    expect(await parseTranscriptionResponse(response)).toEqual({
      text: "hello",
      language: "en",
      duration: 1.5,
    })
  })

  test("reads SSE deltas and the final transcript", async () => {
    const body = [
      `data: ${JSON.stringify({ type: "transcript.text.delta", delta: "hel" })}`,
      "",
      `data: ${JSON.stringify({ type: "transcript.text.delta", delta: "lo" })}`,
      "",
      `data: ${JSON.stringify({ type: "transcript.text.done", text: "hello", language: "en" })}`,
      "",
    ].join("\n")
    const response = new Response(body, { headers: { "content-type": "text/event-stream" } })
    expect(await parseTranscriptionResponse(response)).toEqual({ text: "hello", language: "en" })
  })

  test("reads SSE deltas when the done event is absent", async () => {
    const body = `data: ${JSON.stringify({ type: "transcript.text.delta", delta: "hi" })}\n\n`
    const response = new Response(body, { headers: { "content-type": "text/event-stream" } })
    expect(await parseTranscriptionResponse(response)).toEqual({ text: "hi" })
  })

  test("buffers SSE frames split across chunks and CRLF lines", async () => {
    const encoder = new TextEncoder()
    const chunks = [
      'data: {"type":"transcript.text.delta","del',
      'ta":"hel"}\r\n\r\ndata: {"type":"transcript.text.delta","delta":"lo"}\r\n',
      '\r\ndata: {"type":"transcript.text.done","text":"hello"}\r\n\r\n',
    ]
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
        controller.close()
      },
    })
    const response = new Response(stream, { headers: { "content-type": "text/event-stream" } })
    expect(await parseTranscriptionResponse(response)).toEqual({ text: "hello" })
  })

  test("surfaces an SSE error event", async () => {
    const body = `data: ${JSON.stringify({ type: "error", error: { message: "bad audio" } })}\n\n`
    const response = new Response(body, { headers: { "content-type": "text/event-stream" } })
    await expect(parseTranscriptionResponse(response)).rejects.toThrow("bad audio")
  })

  test("maps HTTP statuses to typed errors", async () => {
    await expect(
      parseTranscriptionResponse(
        new Response(JSON.stringify({ error: { message: "nope" } }), {
          status: 401,
          headers: { "content-type": "application/json" },
        }),
      ),
    ).rejects.toMatchObject({ kind: "auth" })

    await expect(
      parseTranscriptionResponse(new Response("missing", { status: 404 })),
    ).rejects.toMatchObject({ kind: "model" })

    await expect(
      parseTranscriptionResponse(
        new Response(JSON.stringify({ message: "bad request" }), {
          status: 400,
          headers: { "content-type": "application/json" },
        }),
      ),
    ).rejects.toMatchObject({ kind: "input", message: "bad request" })
  })

  test("rejects a JSON response without text", async () => {
    const response = new Response(JSON.stringify({ language: "en" }), {
      headers: { "content-type": "application/json" },
    })
    await expect(parseTranscriptionResponse(response)).rejects.toMatchObject({ kind: "provider" })
  })
})

describe("resolveTarget", () => {
  test("resolves the model, provider base URL, token and headers", async () => {
    const target = await resolveTarget(context(), "opencode/gpt-transcribe")
    expect(target.baseURL).toBe("https://opencode.ai/inference/openai/v1")
    expect(target.token).toBe("token")
    expect(target.headers).toEqual({ "x-opencode-org-id": "org_1" })
  })

  test("falls back to the provider base URL", async () => {
    const ctx = context({
      model: {
        list: async () => ({
          data: [{ ...model, settings: {} }],
        }),
      },
    } as Partial<TranscriptionContext>)
    expect((await resolveTarget(ctx, "opencode/gpt-transcribe")).baseURL).toBe(
      "https://opencode.ai/inference/openai/v1",
    )
  })

  test("rejects an unavailable model", async () => {
    await expect(resolveTarget(context(), "opencode/nope")).rejects.toMatchObject({ kind: "model" })
  })

  test("rejects a missing connection", async () => {
    const ctx = context({
      integration: {
        connection: {
          active: async () => undefined,
          resolve: async () => undefined,
        },
      },
    } as Partial<TranscriptionContext>)
    await expect(resolveTarget(ctx, "opencode/gpt-transcribe")).rejects.toMatchObject({ kind: "auth" })
  })

  test("rejects a connection that needs authentication", async () => {
    const ctx = context({
      integration: {
        connection: {
          active: async () => ({ type: "credential", status: { status: "needs_auth" } }),
          resolve: async () => undefined,
        },
      },
    } as Partial<TranscriptionContext>)
    await expect(resolveTarget(ctx, "opencode/gpt-transcribe")).rejects.toMatchObject({ kind: "auth" })
  })

  test("rejects an external credential", async () => {
    const ctx = context({
      integration: {
        connection: {
          active: async () => ({ type: "credential" }),
          resolve: async () => ({ type: "external" }),
        },
      },
    } as Partial<TranscriptionContext>)
    await expect(resolveTarget(ctx, "opencode/gpt-transcribe")).rejects.toMatchObject({ kind: "auth" })
  })

  test("accepts a key credential", async () => {
    const ctx = context({
      integration: {
        connection: {
          active: async () => ({ type: "credential" }),
          resolve: async () => ({ type: "key", key: "secret" }),
        },
      },
    } as Partial<TranscriptionContext>)
    expect((await resolveTarget(ctx, "opencode/gpt-transcribe")).token).toBe("secret")
  })
})

describe("transcribe", () => {
  const settings = parseSettings({ model: "opencode/gpt-transcribe" })

  test("posts the audio and returns the transcript", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = []
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} })
      return new Response(JSON.stringify({ text: " hello " }), {
        headers: { "content-type": "application/json" },
      })
    }) as unknown as typeof fetch

    const result = await transcribe(
      context(),
      { audio: base64, mime: "audio/wav", language: "en" },
      settings,
    )
    expect(result.text).toBe("hello")
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe("https://opencode.ai/inference/openai/v1/audio/transcriptions")
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe("Bearer token")
    expect((calls[0]!.init.body as FormData).get("model")).toBe("gpt-transcribe")
  })

  test("forwards the configured language when the request omits it", async () => {
    const calls: RequestInit[] = []
    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      calls.push(init ?? {})
      return new Response(JSON.stringify({ text: "hello" }), {
        headers: { "content-type": "application/json" },
      })
    }) as unknown as typeof fetch

    await transcribe(
      context(),
      { audio: base64, mime: "audio/wav" },
      parseSettings({ model: "opencode/gpt-transcribe", language: "en" }),
    )
    expect((calls[0]!.body as FormData).get("languages[]")).toBe("en")
  })

  test("runs the optional cleanup model", async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ text: "hello" }), {
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch
    let prompt = ""
    const ctx = context({
      experimental: {
        generate: {
          text: async (input) => {
            prompt = input.prompt
            return { text: "Hello." }
          },
        },
      },
    } as Partial<TranscriptionContext>)

    const result = await transcribe(
      ctx,
      { audio: base64, mime: "audio/wav", polish: "opencode-go/deepseek-v4.1-flash" },
      settings,
    )
    expect(result).toEqual({ text: "Hello.", raw: "hello" })
    expect(prompt).toContain("hello")
  })

  test("keeps the raw transcript when cleanup fails", async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ text: "hello" }), {
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch
    const ctx = context({
      experimental: {
        generate: {
          text: async () => {
            throw new Error("cleanup offline")
          },
        },
      },
    } as Partial<TranscriptionContext>)

    const result = await transcribe(
      ctx,
      { audio: base64, mime: "audio/wav", polish: "opencode-go/deepseek-v4.1-flash" },
      settings,
    )
    expect(result.text).toBe("hello")
    expect(result.warning).toContain("cleanup offline")
  })

  test("maps a malformed JSON response to a provider error", async () => {
    globalThis.fetch = (async () =>
      new Response("{", {
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch
    await expect(transcribe(context(), { audio: base64, mime: "audio/wav" }, settings)).rejects.toMatchObject({
      kind: "provider",
    })
  })

  test("rejects empty speech", async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ text: "   " }), {
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch
    await expect(transcribe(context(), { audio: base64, mime: "audio/wav" }, settings)).rejects.toBeInstanceOf(
      VoiceInputError,
    )
  })

  test("rejects invalid base64 before making a request", async () => {
    let called = false
    globalThis.fetch = (async () => {
      called = true
      return new Response("{}")
    }) as unknown as typeof fetch
    await expect(transcribe(context(), { audio: "not base64!", mime: "audio/wav" }, settings)).rejects.toMatchObject({
      kind: "input",
    })
    expect(called).toBe(false)
  })

  test("rejects an oversized payload before decoding", () => {
    const payload = Buffer.alloc(16).toString("base64")
    expect(() => decodeAudio({ audio: payload, mime: "audio/wav" }, 8)).toThrow("too large")
  })

  test("rejects a non-audio mime type", async () => {
    await expect(transcribe(context(), { audio: base64, mime: "text/plain" }, settings)).rejects.toMatchObject({
      kind: "input",
    })
  })
})
