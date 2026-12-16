/** @jsxImportSource @opentui/solid */
import { Audio, type AudioRecorder, type KeyEvent } from "@opentui/core"
import { Plugin } from "@opencode/plugin/tui"
import { readFile, unlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createSignal, Show } from "solid-js"
import {
  initialHoldState,
  pressShortcut,
  releaseShortcut,
  releasedBeforeReady,
  type HoldState,
  type RecordingSource,
} from "./hold"
import { deliverTranscript } from "./insert"
import { VoiceInputRpc, type VoiceInputResult, type VoiceInputUiSettings } from "./rpc"
import {
  DEFAULT_KEYBIND,
  DEFAULT_MAX_SECONDS,
  formatDuration,
  shouldAutoStop,
} from "./settings"

type State = "idle" | "recording" | "transcribing"

type ActiveRecording = {
  readonly path: string
  readonly controller: AbortController
  readonly route: string
  readonly startedFrom: RecordingSource
}

// OpenCode starts OpenTUI with disambiguate + alternateKeys and without key event types.
// Adding event types makes the terminal report releases, which enables hold-to-talk.
const KITTY_DISAMBIGUATE = 1
const KITTY_EVENT_TYPES = 2
const KITTY_ALTERNATE_KEYS = 4
const OPENCODE_KITTY_FLAGS = KITTY_DISAMBIGUATE | KITTY_ALTERNATE_KEYS
const HOLD_KITTY_FLAGS = OPENCODE_KITTY_FLAGS | KITTY_EVENT_TYPES

export default Plugin.define({
  id: "voice-input-tui",
  async setup(context) {
    let keybind = DEFAULT_KEYBIND
    let maxSeconds = DEFAULT_MAX_SECONDS
    try {
      const remote = (await context.client.rpc(VoiceInputRpc).settings({})) as VoiceInputUiSettings
      keybind = remote.keybind
      maxSeconds = remote.maxSeconds
    } catch {
      // The server plugin may not be loaded yet; keep the local defaults.
    }
    const [state, setState] = createSignal<State>("idle")
    const [elapsed, setElapsed] = createSignal(0)

    // OpenCode 2.5.1 starts with disambiguate + alternateKeys; useKittyKeyboard only reports
    // whether Kitty mode is on, so restore the known flags when it was already enabled.
    const hadKittyKeyboard = context.renderer.useKittyKeyboard
    let restoreKeyboard = () => {}
    try {
      context.renderer.enableKittyKeyboard(HOLD_KITTY_FLAGS)
      restoreKeyboard = () => {
        if (context.renderer.isDestroyed) return
        try {
          if (hadKittyKeyboard) context.renderer.enableKittyKeyboard(OPENCODE_KITTY_FLAGS)
          else context.renderer.disableKittyKeyboard()
        } catch {
          // The renderer may be mid-transition while shutting down.
        }
      }
    } catch {
      // Without release events the bound key still toggles recording on press.
    }

    let audio: Audio | undefined
    let recorder: AudioRecorder | undefined
    let recorderFailure: { readonly recorder: AudioRecorder; readonly error: Error } | undefined
    let active: ActiveRecording | undefined
    let timer: ReturnType<typeof setInterval> | undefined
    let busy = false
    let disposed = false
    let hold: HoldState = initialHoldState

    function toast(message: string, variant: "info" | "success" | "warning" | "error" = "info") {
      context.ui.toast.show({ title: "Voice input", message, variant })
    }

    function messageOf(error: unknown): string {
      if (error instanceof Error) return error.message
      const value = error as { message?: unknown }
      if (typeof value?.message === "string") return value.message
      return String(error)
    }

    function recordingMessage(error: unknown): string {
      const message = messageOf(error)
      if (/audio recorder|audio capture|engine unavailable|permission|denied|authoriz|microphone/i.test(message)) {
        return `${message} If macOS blocked the microphone, enable it for your terminal in System Settings → Privacy & Security → Microphone.`
      }
      return message
    }

    function clearTimer() {
      if (timer !== undefined) {
        clearInterval(timer)
        timer = undefined
      }
    }

    function routeKey(): string {
      const route = context.ui.router.current()
      if (route.type === "session") return `session:${route.sessionID}`
      return route.type
    }

    function stopMessage(error: unknown): string {
      if ((error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") {
        return "The recording did not produce an audio file. Check the microphone and try again."
      }
      return messageOf(error)
    }

    function copy(text: string): boolean {
      try {
        return context.renderer.copyToClipboardOSC52(text)
      } catch {
        return false
      }
    }

    function ensureAudio(): Audio {
      if (!audio) {
        // Capture needs the engine started; OpenTUI does not expose a capture-only start.
        audio = Audio.create({ sampleRate: 16_000, autoStart: true })
        audio.on("error", (error) => {
          if (!disposed) toast(`Audio error: ${error.message}`, "error")
        })
      }
      return audio
    }

    async function start(source: RecordingSource) {
      if (state() !== "idle" || busy || disposed) return
      busy = true
      let stopImmediately = false
      try {
        recorderFailure = undefined
        const path = join(tmpdir(), `opencode-voice-${crypto.randomUUID()}.wav`)
        const controller = new AbortController()
        const route = routeKey()
        const next = await ensureAudio().recordToFile(path, { channels: 1, signal: controller.signal })

        if (disposed) {
          next.stop()
          await next.closed.catch(() => {})
          await unlink(path).catch(() => {})
          return
        }

        next.on("error", (error) => {
          recorderFailure = { recorder: next, error }
          if (disposed || recorder !== next) return
          clearTimer()
          recorder = undefined
          const current = active
          active = undefined
          current?.controller.abort()
          setState("idle")
          void unlink(path).catch(() => {})
          next.dispose()
          toast(recordingMessage(error), "error")
        })

        recorder = next
        active = { path, controller, route, startedFrom: source }
        setElapsed(0)
        setState("recording")
        stopImmediately = releasedBeforeReady(source, hold)

        const started = Date.now()
        timer = setInterval(() => {
          const seconds = (Date.now() - started) / 1000
          setElapsed(seconds)
          if (shouldAutoStop(seconds, maxSeconds)) void stop()
        }, 250)
      } catch (error) {
        setState("idle")
        toast(recordingMessage(error), "error")
      } finally {
        busy = false
      }
      if (stopImmediately) await stop()
    }

    async function stop() {
      const current = recorder
      const currentActive = active
      if (!current || !currentActive || busy) return

      busy = true
      clearTimer()
      recorder = undefined
      active = undefined
      setState("transcribing")

      try {
        current.stop()
        await current.closed.catch(() => {})
        const failure = recorderFailure?.recorder === current ? recorderFailure.error : undefined
        recorderFailure = undefined
        if (failure) throw failure
        if (current.state === "errored") throw new Error("The recorder failed before the audio was finalized.")

        const data = await readFile(currentActive.path)
        await unlink(currentActive.path).catch(() => {})
        if (data.byteLength === 0) throw new Error("The recording was empty.")

        const rpc = context.client.rpc(VoiceInputRpc)
        const result = (await rpc.transcribe({
          audio: data.toString("base64"),
          mime: "audio/wav",
        })) as VoiceInputResult
        if (disposed) return

        const text = result.text.trim()
        if (!text) {
          toast("No speech detected.", "warning")
          return
        }
        if (result.warning) toast(result.warning, "warning")

        const delivery = deliverTranscript({
          routeChanged: currentActive.route !== routeKey(),
          target: { mode: context.keymap.mode.current(), editor: context.renderer.currentFocusedEditor },
          text,
          copy,
          alert: (value) => void context.ui.dialog.alert({ title: "Voice input", message: value }),
        })
        if (delivery === "inserted") toast("Voice input inserted.", "success")
        else if (delivery === "copied") toast("Transcript copied to the clipboard.", "info")
      } catch (error) {
        if (!disposed) toast(stopMessage(error), "error")
      } finally {
        setState("idle")
        busy = false
      }
    }

    async function toggle(source: RecordingSource) {
      if (state() === "recording") await stop()
      else if (state() === "idle") await start(source)
    }

    function onShortcutPress(event: KeyEvent) {
      const result = pressShortcut({ hold, phase: state(), event })
      hold = result.hold
      if (result.command === "start") void toggle("key")
      else if (result.command === "stop") void stop()
    }

    function onKeyRelease(event: KeyEvent) {
      const result = releaseShortcut({
        hold,
        phase: state(),
        startedFrom: active?.startedFrom,
        event,
      })
      hold = result.hold
      if (result.command === "stop") void stop()
    }

    const keyInput = context.renderer.keyInput
    keyInput.on("keyrelease", onKeyRelease)

    context.keymap.layer(() => ({
      mode: "global",
      priority: 10,
      commands: [
        {
          id: "voice-input.toggle",
          title: state() === "recording" ? "Voice input: stop listening" : "Voice input: start listening",
          group: "Voice input",
          bind: keybind,
          palette: true,
          enabled: state() !== "transcribing",
          run: (_input, event) => {
            if (event) onShortcutPress(event)
            else void toggle("palette")
          },
        },
      ],
      bindings: ["voice-input.toggle"],
    }))

    const removeSlot = context.ui.slot({
      append: "prompt.footer.status",
      render: () => (
        <Show when={state() !== "idle"}>
          <text
            fg={
              state() === "recording"
                ? context.theme.text.feedback.error.base
                : context.theme.text.muted
            }
          >
            {state() === "recording" ? `● REC ${formatDuration(elapsed())}` : "… transcribing"}
          </text>
        </Show>
      ),
    })

    return async () => {
      disposed = true
      clearTimer()
      removeSlot()
      keyInput.off("keyrelease", onKeyRelease)
      hold = initialHoldState
      restoreKeyboard()
      active?.controller.abort()
      const current = recorder
      const path = active?.path
      recorder = undefined
      active = undefined
      recorderFailure = undefined
      if (current) {
        current.stop()
        await current.closed.catch(() => {})
      }
      if (path) await unlink(path).catch(() => {})
      audio?.dispose()
      audio = undefined
    }
  },
})
