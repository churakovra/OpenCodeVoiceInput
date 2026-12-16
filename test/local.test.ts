import { afterEach, describe, expect, test } from "bun:test"
import { chmod, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DEFAULT_WHISPER_MODEL, missingModelHint, transcribeLocal, WHISPER_MODEL_URL } from "../src/local"
import { parseSettings } from "../src/settings"
import { transcribe, type TranscriptionContext } from "../src/transcribe"

const dirs: string[] = []
const originalFetch = globalThis.fetch

afterEach(async () => {
  globalThis.fetch = originalFetch
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

async function workspace(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "voice-input-test-"))
  dirs.push(dir)
  return dir
}

async function fakeWhisper(dir: string, body: string, capture?: string): Promise<string> {
  const path = join(dir, "fake-whisper")
  const record = capture ? `printf '%s\\n' "$@" > '${capture}'\n` : ""
  await writeFile(
    path,
    `#!/bin/sh
${record}out=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    -of) out="$2"; shift 2 ;;
    *) shift ;;
  esac
done
printf '%s' '${body}' > "$out.txt"
`,
  )
  await chmod(path, 0o755)
  return path
}

async function failingWhisper(dir: string): Promise<string> {
  const path = join(dir, "failing-whisper")
  await writeFile(path, "#!/bin/sh\necho boom >&2\nexit 1\n")
  await chmod(path, 0o755)
  return path
}

async function slowWhisper(dir: string): Promise<string> {
  const path = join(dir, "slow-whisper")
  await writeFile(path, "#!/bin/sh\nsleep 5\n")
  await chmod(path, 0o755)
  return path
}

async function localDirs(): Promise<string[]> {
  return (await readdir(tmpdir())).filter((name) => name.startsWith("opencode-voice-local-"))
}

describe("missingModelHint", () => {
  test("suggests the default download only for the default model path", () => {
    expect(missingModelHint(DEFAULT_WHISPER_MODEL)).toContain(WHISPER_MODEL_URL)
    expect(missingModelHint(DEFAULT_WHISPER_MODEL)).toContain(DEFAULT_WHISPER_MODEL)
    expect(missingModelHint("/models/ggml-large-v3-turbo-q5_0.bin")).not.toContain("ggml-base.en.bin")
  })
})

describe("transcribeLocal", () => {
  test("spawns whisper and reads the transcript file", async () => {
    const dir = await workspace()
    const model = join(dir, "model.bin")
    await writeFile(model, "")
    const binary = await fakeWhisper(dir, "Hello from the fake whisper.")

    expect(await transcribeLocal(new Uint8Array([1, 2, 3]), { binary, model })).toBe(
      "Hello from the fake whisper.",
    )
  })

  test("forwards the model path and language to whisper", async () => {
    const dir = await workspace()
    const model = join(dir, "model.bin")
    await writeFile(model, "")
    const capture = join(dir, "args.txt")
    const binary = await fakeWhisper(dir, "Привет", capture)

    await transcribeLocal(new Uint8Array([1]), { binary, model, language: "ru" })

    const args = (await readFile(capture, "utf8")).trimEnd().split("\n")
    const modelIndex = args.indexOf("-m")
    expect(args.slice(modelIndex, modelIndex + 2)).toEqual(["-m", model])
    const languageIndex = args.indexOf("-l")
    expect(args.slice(languageIndex, languageIndex + 2)).toEqual(["-l", "ru"])
  })

  test("passes auto language detection when language is unset", async () => {
    const dir = await workspace()
    const model = join(dir, "model.bin")
    await writeFile(model, "")
    const capture = join(dir, "args.txt")
    const binary = await fakeWhisper(dir, "Hello", capture)

    await transcribeLocal(new Uint8Array([1]), { binary, model })

    const args = (await readFile(capture, "utf8")).trimEnd().split("\n")
    const languageIndex = args.indexOf("-l")
    expect(args.slice(languageIndex, languageIndex + 2)).toEqual(["-l", "auto"])
  })

  test("reports a missing model with the configured path", async () => {
    const dir = await workspace()
    const binary = await fakeWhisper(dir, "unused")
    const missing = join(dir, "missing.bin")
    const error = await transcribeLocal(new Uint8Array([1]), { binary, model: missing }).then(
      () => undefined,
      (failure: unknown) => failure as { kind?: string; message?: string },
    )
    expect(error?.kind).toBe("model")
    expect(error?.message).toContain(missing)
    expect(error?.message).not.toContain("ggml-base.en.bin")
  })

  test("reports a missing executable", async () => {
    const dir = await workspace()
    const model = join(dir, "model.bin")
    await writeFile(model, "")
    await expect(
      transcribeLocal(new Uint8Array([1]), { binary: join(dir, "missing-whisper"), model }),
    ).rejects.toMatchObject({ kind: "provider", message: expect.stringContaining("not installed") })
  })

  test("surfaces whisper's stderr on a non-zero exit", async () => {
    const dir = await workspace()
    const model = join(dir, "model.bin")
    await writeFile(model, "")
    const binary = await failingWhisper(dir)
    await expect(transcribeLocal(new Uint8Array([1]), { binary, model })).rejects.toMatchObject({
      kind: "provider",
      message: expect.stringContaining("boom"),
    })
  })

  test("aborts the process and removes its temporary directory", async () => {
    const dir = await workspace()
    const model = join(dir, "model.bin")
    await writeFile(model, "")
    const binary = await slowWhisper(dir)
    const before = await localDirs()
    const controller = new AbortController()

    const pending = transcribeLocal(new Uint8Array([1]), { binary, model }, controller.signal)
    setTimeout(() => controller.abort(), 150)
    await expect(pending).rejects.toMatchObject({ kind: "provider" })
    expect(await localDirs()).toEqual(before)
  })

  test("rejects an empty transcript", async () => {
    const dir = await workspace()
    const model = join(dir, "model.bin")
    await writeFile(model, "")
    const binary = await fakeWhisper(dir, "")
    await expect(transcribeLocal(new Uint8Array([1]), { binary, model })).rejects.toMatchObject({
      kind: "provider",
    })
  })
})

describe("transcribe local dispatch", () => {
  test("uses whisper without resolving a provider or calling fetch", async () => {
    const dir = await workspace()
    const model = join(dir, "model.bin")
    await writeFile(model, "")
    const binary = await fakeWhisper(dir, "local transcript")
    let fetched = false
    globalThis.fetch = (async () => {
      fetched = true
      return new Response("{}")
    }) as unknown as typeof fetch

    const settings = parseSettings({
      model: "local/whisper",
      whisperBinary: binary,
      whisperModel: model,
    })
    const result = await transcribe(
      {} as TranscriptionContext,
      { audio: Buffer.from([1, 2, 3]).toString("base64"), mime: "audio/wav" },
      settings,
    )
    expect(result.text).toBe("local transcript")
    expect(fetched).toBe(false)
  })
})
