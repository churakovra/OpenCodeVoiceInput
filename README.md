# opencode-voice-input

Native voice input for the OpenCode TUI. Hold the shortcut, speak, and release it; the transcript is inserted at the prompt cursor.

```text
Cmd+L  ● REC 0:04
       … transcribing
       <transcript inserted here>
```

## How it works

The package has two parts:

- a **server plugin** that exposes `voice-input.settings` and `voice-input.transcribe` RPCs. For a catalog transcription model it resolves the connected account and posts the WAV to the model's `/audio/transcriptions` endpoint (JSON or SSE). For `local/whisper` it runs `whisper-cli` on the server.
- a **TUI plugin** that records mono 16 kHz WAV with OpenTUI's native audio engine, shows the recording state in the prompt footer, and inserts the transcript into the focused composer. If the composer is not focused (a dialog is open, or you changed session), it copies the transcript to the clipboard instead.

## Install

Clone the repository somewhere permanent, then add the plugin to your global `~/.config/opencode/opencode.jsonc` using the absolute path to the clone:

```sh
git clone https://github.com/churakovra/OpenCodeVoiceInput.git ~/dev/OpenCodeVoiceInput
```

```jsonc
{
  "plugins": [
    {
      "package": "/absolute/path/to/OpenCodeVoiceInput",
      "options": {
        "model": "local/whisper",
        "language": "en",
        "keybind": "super+l",
        "maxSeconds": 120
      }
    }
  ]
}
```

`local/whisper` is the zero-cost backend. If your OpenCode API balance is funded, you can use `"model": "opencode/gpt-transcribe"` instead; see [Transcription backends](#transcription-backends).

OpenCode watches its configuration and reloads plugins. If the plugin does not appear, run `opencode reload` or restart the TUI. The TUI part is loaded by the OpenCode client, so an already-running TUI needs a restart the first time the package is added.

On macOS, the terminal app needs microphone access. The first recording may trigger a prompt; if it was denied, enable the terminal under **System Settings → Privacy & Security → Microphone**.

## Usage

- Hold `Cmd+L` (`super+l`), speak, then release to stop, transcribe, and insert the text at the cursor.
- The same action is in the command palette as **Voice input: start listening / stop listening**, where it works as a toggle.
- A terminal without Kitty key-release reporting still works as press-to-start / press-again-to-stop.

The binding can be changed in the plugin options or with a `voice-input.toggle` entry in `cli.json`:

```json
{
  "keybinds": {
    "voice-input.toggle": "super+l"
  }
}
```

## Options

| Option | Default | Meaning |
| --- | --- | --- |
| `model` | `local/whisper` | `local/whisper` or any catalog model whose type is `transcription`. |
| `language` | auto-detect | Spoken language hint, such as `en` or `ru`. With `local/whisper` it is passed to `whisper-cli -l`; unset omits `-l`, so `whisper-cli` (with a multilingual model) or the remote provider auto-detects. |
| `keybind` | `super+l` | Shortcut held while speaking to record. |
| `maxSeconds` | `120` | Recording stops automatically after this many seconds. |
| `polish` | disabled | Optional `providerID/modelID` used to clean up the raw transcript. |
| `whisperBinary` | `whisper-cli` | Executable for the `local/whisper` backend. |
| `whisperModel` | `$HOME/.cache/opencode/whisper/ggml-base.en.bin` | Absolute path to a GGML model file for the `local/whisper` backend. The default is resolved from your home directory; a value you set is used literally (`~` is not expanded). The default is English-only; for other languages use a multilingual model (see [Transcription backends](#transcription-backends)). |

Example with an optional Go cleanup pass:

```jsonc
{
  "model": "local/whisper",
  "language": "en",
  "polish": "opencode-go/deepseek-v4.1-flash"
}
```

`polish` only rewrites the transcript: it fixes punctuation and capitalization, removes filler words, and preserves code, file names, and commands. It never answers the dictation. If the cleanup call fails, the raw transcript is still inserted and a warning is shown.

## Transcription backends

OpenCode Go does not currently include a speech-to-text model. Its models are text-only. The default backend is `local/whisper`, which runs `whisper-cli` on the machine hosting the OpenCode server and is fully offline:

```sh
brew install whisper.cpp
mkdir -p ~/.cache/opencode/whisper
curl -L https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin \
  -o ~/.cache/opencode/whisper/ggml-base.en.bin
```

The default Whisper model is English-only. For other languages, download a multilingual model such as `ggml-large-v3-turbo-q5_0.bin` (~547 MiB, 574 MB) and set `whisperModel` to its absolute path — `~` is not expanded. For Russian, also set `"language": "ru"`:

```sh
curl -L https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin \
  -o ~/.cache/opencode/whisper/ggml-large-v3-turbo-q5_0.bin
```

In the plugin options, replace `/absolute/path` with your home directory (for example, the output of `echo $HOME`):

```jsonc
{
  "model": "local/whisper",
  "language": "ru",
  "whisperModel": "/absolute/path/.cache/opencode/whisper/ggml-large-v3-turbo-q5_0.bin"
}
```

Set `whisperBinary` to use a different `whisper-cli` executable.

The OpenCode API catalog also exposes `opencode/gpt-transcribe` and `opencode/grok-voice-transcribe-2.0` as `transcription` models. They are billed from your OpenCode API balance, not your Go subscription. To use one:

```jsonc
{
  "model": "opencode/gpt-transcribe",
  "language": "en"
}
```

If the balance is empty, the request fails with the Console billing message; keep `local/whisper` or fund the balance.

For a server that does not expose `/api/experimental/generate/transcription`, the plugin calls the provider endpoint directly, so it works with the current 2.5 release.

## Privacy

Audio is recorded locally. With `local/whisper`, it never leaves the machine. With a remote transcription model, the WAV is sent through OpenCode's inference endpoint to the configured provider. The plugin does not store audio: the temporary WAV is deleted after the request.

## Limitations

- **Hold-to-talk depends on the terminal.** The plugin enables Kitty key-release reporting on OpenTUI while it is loaded. Terminals that support the Kitty keyboard protocol (for example Ghostty, Kitty, and WezTerm) report the release, so releasing the shortcut stops recording. Without release reporting, the shortcut falls back to press-to-start / press-again-to-stop.
- The released 2.5 server does not expose the transcription HTTP endpoint; the server RPC calls the provider directly instead.
- Only the default microphone device is used.

## Development

```sh
bun install
bun test
bun run typecheck
```

The server-side transcription client is covered by unit tests for request construction, JSON/SSE parsing, status mapping, credentials, and the optional cleanup pass. The TUI insertion rule has its own tests so a dialog editor can never receive a transcript.
