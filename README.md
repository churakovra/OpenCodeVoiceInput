# opencode-voice-input

Native voice input for the OpenCode TUI: hold the shortcut, speak, release, and the transcript is inserted into the prompt.

```text
Cmd+L  ● REC 0:04
       … transcribing
       <transcript inserted here>
```

## Requirements

OpenCode 2.5.1+, Bun, microphone access for your terminal, and for the default local backend `whisper-cli` with a GGML model (see below).

## Install

```sh
git clone https://github.com/churakovra/opencode-voice-input.git
cd opencode-voice-input
bun install
```

Add the plugin to `~/.config/opencode/opencode.jsonc` using the absolute path to the clone:

```jsonc
{
  "plugins": [
    {
      "package": "/absolute/path/to/opencode-voice-input",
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

Restart the TUI if the plugin does not appear.

## Usage

Hold `Cmd+L` (or your configured keybind), speak, and release. Terminals without Kitty key-release reporting use press-to-start / press-to-stop. The command palette also has **Voice input: start listening / stop listening**.

| Option | Default | Meaning |
| --- | --- | --- |
| `model` | `local/whisper` | `local/whisper` or a transcription model such as `opencode/gpt-transcribe`. |
| `language` | auto | Language hint (`en`, `ru`, ...); passed to `whisper-cli -l`. |
| `keybind` | `super+l` | Shortcut held while speaking. |
| `maxSeconds` | `120` | Recording limit, clamped to 600. |
| `polish` | off | Optional `provider/model` used to clean up the transcript. |
| `whisperBinary` | `whisper-cli` | Executable for the local backend. |
| `whisperModel` | `$HOME/.cache/opencode/whisper/ggml-base.en.bin` | Absolute path to a GGML model. |

## Local Whisper

```sh
brew install whisper.cpp
mkdir -p ~/.cache/opencode/whisper
curl -L https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin \
  -o ~/.cache/opencode/whisper/ggml-base.en.bin
```

The default model is English-only. For Russian and other languages, download a multilingual model (for example `ggml-large-v3-turbo-q5_0.bin`), set `whisperModel` to its absolute path, and set `language`.

Remote models call the provider's `/audio/transcriptions` endpoint directly. Audio is not stored; the temporary WAV is deleted after reading. Only the default microphone is used.

## Development

```sh
bun test
bun run typecheck
```

MIT licensed.
