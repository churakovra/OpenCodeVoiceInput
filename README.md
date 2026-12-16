# opencode-voice-input

Native voice input for the OpenCode TUI. Hold the shortcut, speak, and release — the transcript is inserted at the prompt cursor.

```text
Cmd+L  ● REC 0:04
       … transcribing
       <transcript inserted here>
```

## Features

- Hold-to-talk via the Kitty keyboard protocol, with press-to-toggle fallback.
- Works with the local, offline `whisper-cli` backend or remote transcription models.
- Supports any spoken language Whisper supports, including Russian with a multilingual model.
- Inserts into the focused composer or copies to the clipboard if focus moved or the session changed.
- Optional cleanup pass to fix punctuation and capitalization.

## Requirements

- OpenCode 2.5.1 or newer and [Bun](https://bun.sh).
- Microphone access for your terminal. On macOS, enable it under **System Settings → Privacy & Security → Microphone** if the prompt was denied.
- For the default `local/whisper` backend: `whisper-cli` and a GGML model file on the machine running the OpenCode server (see [Local Whisper](#local-whisper)).

## Install

1. Clone the repository and install dependencies:

   ```sh
   git clone https://github.com/churakovra/OpenCodeVoiceInput.git ~/dev/OpenCodeVoiceInput
   cd ~/dev/OpenCodeVoiceInput
   bun install
   ```

2. Set up the local Whisper backend if you plan to use the default `local/whisper` model (see [Local Whisper](#local-whisper)).

3. Add the plugin to your global `~/.config/opencode/opencode.jsonc`, using the absolute path to the clone:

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

OpenCode watches its configuration and reloads plugins. If the plugin does not appear in a running TUI, restart it.

## Usage

- Hold `Cmd+L` on macOS (`Super+L` on Linux/Windows), speak, then release to stop, transcribe, and insert the text.
- The same action is in the command palette as **Voice input: start listening / stop listening**, where it toggles recording.
- Terminals without Kitty key-release reporting use press-to-start / press-again-to-stop.
- Recording state appears in the prompt footer. If the composer is not focused or the session changed while recording, the transcript is copied to the clipboard instead.
- Change the binding with the `keybind` option or a `voice-input.toggle` entry in `cli.json`.

## Options

| Option | Default | Meaning |
| --- | --- | --- |
| `model` | `local/whisper` | `local/whisper` or a catalog model whose type is `transcription`, such as `opencode/gpt-transcribe`. |
| `language` | auto-detect | Spoken language hint, such as `en` or `ru`. With `local/whisper` it is passed to `whisper-cli -l`; unset passes `-l auto`. The remote provider auto-detects when omitted. |
| `keybind` | `super+l` | Shortcut held while speaking to record. |
| `maxSeconds` | `120` | Recording stops automatically after this many seconds. Values above 600 are clamped to 600; invalid values fall back to 120. |
| `polish` | disabled | Optional `providerID/modelID` of a text model used to clean up the raw transcript. |
| `whisperBinary` | `whisper-cli` | Executable for the `local/whisper` backend. |
| `whisperModel` | `$HOME/.cache/opencode/whisper/ggml-base.en.bin` | Absolute path to a GGML model file. The default is resolved from your home directory; a value you set is used literally (`~` is not expanded). The default is English-only. |

Example with an optional cleanup pass using an OpenCode Go model:

```jsonc
{
  "model": "local/whisper",
  "language": "en",
  "polish": "opencode-go/deepseek-v4.1-flash"
}
```

`polish` only rewrites the transcript: it fixes punctuation and capitalization, removes filler words, and preserves code, file names, and commands. It never answers the dictation. If the cleanup call fails, the raw transcript is still inserted and a warning is shown.

## Local Whisper

The default backend runs `whisper-cli` on the machine hosting the OpenCode server and is fully offline. On macOS:

```sh
brew install whisper.cpp
mkdir -p ~/.cache/opencode/whisper
curl -L https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin \
  -o ~/.cache/opencode/whisper/ggml-base.en.bin
```

On other platforms, install or build [whisper.cpp](https://github.com/ggerganov/whisper.cpp) and make `whisper-cli` available on `PATH`, or set `whisperBinary`.

The default model is English-only. For Russian or other languages, download a multilingual model such as `ggml-large-v3-turbo-q5_0.bin` (about 550 MB):

```sh
curl -L https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin \
  -o ~/.cache/opencode/whisper/ggml-large-v3-turbo-q5_0.bin
```

Then set its absolute path — `~` is not expanded; replace `/absolute/path` with your home directory (for example, the output of `echo $HOME`) — and the language:

```jsonc
{
  "model": "local/whisper",
  "language": "ru",
  "whisperModel": "/absolute/path/.cache/opencode/whisper/ggml-large-v3-turbo-q5_0.bin"
}
```

## Remote transcription models

OpenCode Go does not currently include a speech-to-text model. The OpenCode API catalog exposes `opencode/gpt-transcribe` as a `transcription` model; it is billed from your OpenCode API balance, not your Go subscription:

```jsonc
{
  "model": "opencode/gpt-transcribe",
  "language": "en"
}
```

The plugin calls the provider's `/audio/transcriptions` endpoint directly and does not depend on the server exposing a transcription HTTP endpoint. If your API balance is empty, the request fails with the Console billing message.

## Privacy

- Audio is recorded locally to a temporary WAV and sent to the OpenCode server over the client/server RPC connection. If OpenCode connects to a remote server, the audio is sent to that server.
- With `local/whisper`, transcription runs on the server host and the audio is not sent to an external provider. With a remote transcription model, the WAV is sent through OpenCode's inference endpoint to the configured provider.
- With `polish`, the raw transcript text is sent to the configured cleanup model's provider.
- The plugin does not store audio. The temporary WAV is deleted after it is read; a crash may leave a file in the OS temporary directory.

## Limitations

- **Hold-to-talk depends on the terminal.** The plugin enables Kitty key-release reporting while loaded. Terminals that support the Kitty keyboard protocol (for example Ghostty, Kitty, and WezTerm) report the release; others fall back to press-to-start / press-again-to-stop.
- Only the default microphone device is used.
- Only `opencode/gpt-transcribe` is currently tested among remote transcription models.

## Development

```sh
bun install
bun test
bun run typecheck
```

The test suite uses POSIX shell scripts and runs on macOS and Linux; CI runs it on Ubuntu. Tests cover request construction, JSON/SSE parsing, status mapping, credentials, the cleanup fallback, local whisper arguments and cleanup, hold state, and transcript delivery.

## License

[MIT](LICENSE)
