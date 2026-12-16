import { spawn } from "node:child_process"
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { VoiceInputError } from "./errors"

export const LOCAL_MODEL = "local/whisper"
export const DEFAULT_WHISPER_BINARY = "whisper-cli"
export const DEFAULT_WHISPER_MODEL = join(homedir(), ".cache", "opencode", "whisper", "ggml-base.en.bin")
export const WHISPER_MODEL_URL = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin"

export type LocalWhisperOptions = {
  readonly binary?: string
  readonly model?: string
  readonly language?: string
}

export function isLocalModel(ref: string): boolean {
  return ref === LOCAL_MODEL
}

export function missingModelHint(model: string): string {
  if (model === DEFAULT_WHISPER_MODEL) {
    return `Download it from ${WHISPER_MODEL_URL} and save it to ${model}.`
  }
  return "Check the whisperModel path (it must be absolute; `~` is not expanded) or download a GGML model — a multilingual one for non-English languages — from https://huggingface.co/ggerganov/whisper.cpp."
}

function processError(error: unknown, binary: string): string {
  const code = (error as NodeJS.ErrnoException | undefined)?.code
  if (code === "ENOENT") {
    return `Local whisper is not installed (${binary}). Install whisper.cpp (for example, "brew install whisper.cpp" on macOS) or set whisperBinary.`
  }
  const message = error instanceof Error ? error.message : String(error)
  return `Local whisper failed: ${message}`
}

function run(binary: string, args: string[], signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { stdio: ["ignore", "ignore", "pipe"], signal })
    let stderr = ""
    child.stderr?.on("data", (chunk: Buffer | string) => {
      if (stderr.length < 4_000) stderr += chunk.toString()
    })
    child.on("error", (error) => reject(error))
    child.on("close", (code) => {
      if (code === 0) resolve()
      else reject(new Error(stderr.trim() || `whisper exited with code ${code ?? "unknown"}`))
    })
  })
}

/**
 * Transcribe with a local whisper.cpp executable. The server owns the process and the model file;
 * the TUI only sends audio bytes.
 */
export async function transcribeLocal(
  audio: Uint8Array,
  options: LocalWhisperOptions,
  signal?: AbortSignal,
): Promise<string> {
  const binary = options.binary?.trim() || DEFAULT_WHISPER_BINARY
  const model = options.model?.trim() || DEFAULT_WHISPER_MODEL
  const dir = await mkdtemp(join(tmpdir(), "opencode-voice-local-"))
  const wav = join(dir, "audio.wav")
  const out = join(dir, "transcript")

  try {
    try {
      await access(model)
    } catch {
      throw new VoiceInputError("model", `Whisper model not found at ${model}. ${missingModelHint(model)}`)
    }

    await writeFile(wav, audio)
    const args = ["-m", model, "-f", wav, "-otxt", "-of", out, "-nt"]
    args.push("-l", options.language?.trim() || "auto")
    try {
      await run(binary, args, signal)
    } catch (error) {
      if (error instanceof VoiceInputError) throw error
      throw new VoiceInputError("provider", processError(error, binary))
    }

    const text = await readFile(`${out}.txt`, "utf8")
    const trimmed = text.trim()
    if (!trimmed) throw new VoiceInputError("provider", "No speech was detected.")
    return trimmed
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}
