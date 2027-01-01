# Xiaomi MiMo TTS Dialogue

OpenClaw plugin for multi-voice dialogues and per-line synthesis with Xiaomi MiMo TTS voices: the built-in English and Chinese voices, plus your VoiceDesign personas.

Companion plugin: [Xiaomi MiMo VoiceDesign](https://github.com/denisneuf/openclaw-xiaomi-mimo-tts-voicedesign) registers the `xiaomi-voicedesign` speech provider for custom voices from text descriptions. This dialogue plugin also works on its own with the built-in voices.

Two ways to use it:

- **`/xd` command** — one dialogue, several voices, one combined MP3.
- **`synthesize` tool** — the agent synthesizes one line per call, with persona, text, an optional acting `style`, and an exact output path. Built for generating audio story chapters line by line without typing commands by hand.

## Install

From ClawHub:

```bash
openclaw plugins install clawhub:@denisneuf/openclaw-xiaomi-mimo-tts-dialogue
```

From a checkout:

```bash
git clone https://github.com/denisneuf/openclaw-xiaomi-mimo-tts-dialogue.git
openclaw plugins install --link ./openclaw-xiaomi-mimo-tts-dialogue
```

Restart the gateway after installing.

Installing without a version follows the latest ClawHub release on later updates. Installing an exact version, such as `clawhub:@denisneuf/openclaw-xiaomi-mimo-tts-dialogue@1.1.1`, pins that version: `openclaw plugins update xiaomi-mimo-tts-dialogue` will stay on it. To move a pinned install to another release, stop the gateway and install that release explicitly with `--force --no-enable`, then start the gateway again.

## Requirements

- OpenClaw 2026.12.24 or later.
- A Xiaomi MiMo API key in `XIAOMI_API_KEY` (for example in `~/.openclaw/.env`).
- Personas defined in `tts.personas` in `openclaw.json` (see below).
- `ffmpeg` for concatenating dialogue segments (falls back to a plain concat without it).

## Personas

Define personas in `tts.personas`. Built-in voices use the `xiaomi` provider with `speakerVoice`; VoiceDesign personas use the `xiaomi-voicedesign` provider with a `style`:

```json
{
  "tts": {
    "personas": {
      "chloe": { "providers": { "xiaomi": { "speakerVoice": "Chloe" } } },
      "dean": { "providers": { "xiaomi": { "speakerVoice": "Dean" } } },
      "su_da": { "providers": { "xiaomi": { "speakerVoice": "苏打" } } },
      "narrator": {
        "providers": {
          "xiaomi-voicedesign": {
            "style": "Old, deep, slow male voice, wise and weary.",
            "optimizeTextPreview": false
          }
        }
      }
    }
  }
}
```

## The `synthesize` tool

The agent calls `synthesize` once per line:

| Parameter | Required | Meaning |
|---|---|---|
| `persona` | yes | Persona name from `tts.personas` (built-in or VoiceDesign) |
| `text` | yes | Exact text to speak. Xiaomi emotion tags such as `[laughing]`, `[pause]`, `[crying]` go inside the text |
| `style` | no | Acting instruction in English for this line, e.g. `"angry, shouting, fast pace"` |
| `outputPath` | no | Where to save the MP3; must end in `.mp3`. Defaults to a temp file |

Returns the file path, size, duration, and the voice used.

How `style` travels: for built-in voices it goes in the `user` message; for VoiceDesign personas it is appended to the persona's own style. Without `style`, the request is exactly the plain one.

## The `/xd` command

```
/xd voice:: text || voice:: text [... --title <name> --out <dir>]
```

Example:

```
/xd Chloe:: I can't believe it's already 3 PM. || 苏打:: 你今天看起来好累啊，要不要喝杯咖啡？ || 冰糖:: 对呀对呀，我请你喝！
```

Voices can be a `speakerVoice` value directly (`Chloe`, `苏打`, `冰糖`, `Mia`, `mimo_default`) or a persona name from `tts.personas`.

- `--title <name>` — custom filename prefix for output files
- `--out <dir>` — output directory (default: system temp dir)

Saves one MP3 per segment plus a combined MP3.

Note: `/xd` requires command authorization, accepts at most 50 segments of at most 2000 characters each, and only runs in channels with native commands (Discord, Slack, ...), not in webchat. The `synthesize` tool works anywhere the agent runs.

## Built-in voices

| speakerVoice | Language | Gender |
|---|---|---|
| `mimo_default` | zh | — |
| `苏打` | zh | male |
| `冰糖` | zh | female |
| `茉莉` | zh | female |
| `白桦` | zh | male |
| `Chloe` | en | female |
| `Mia` | en | female |
| `Milo` | en | male |
| `Dean` | en | male |

## How it works

- Built-in voices: model `mimo-v2.5-tts`, voice sent as `audio.voice` — the field the Xiaomi API expects. Sending `audio.speaker_voice` instead is silently ignored and every voice falls back to a female timbre; that bug cost us an evening and a pitch measurement (Dean at 224 Hz instead of 88 Hz).
- VoiceDesign personas: model `mimo-v2.5-tts-voicedesign`, style in the `user` message, no voice field.
- Endpoint: `https://api.xiaomimimo.com/v1/chat/completions`, auth header `api-key` with `XIAOMI_API_KEY`.

## Changelog

### 1.1.1

- `/xd` now requires command authorization, with caps of 50 segments and 2000 characters per segment.
- `synthesize` output paths must end in `.mp3`.

### 1.1.0

- `synthesize` tool: per-line synthesis with persona, text, optional acting `style`, and exact output path.
- VoiceDesign personas supported in `synthesize`, mixed freely with built-in voices.
- Built-in voices sent as `audio.voice` (fixes every voice sounding female).
- Personas read from `tts.personas` (with `messages.tts.personas` fallback).
- Tool results return `content` blocks so OpenClaw records tool activity without diagnostics.

### 1.0.0

- `/xd` multi-voice dialogue command.

## License

MIT
