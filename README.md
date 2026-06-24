# Xiaomi MiMo TTS Dialogue

OpenClaw plugin for multi-voice dialogues using Xiaomi MiMo built-in TTS voices.

## Usage

```
/xd voice:: text || voice:: text [... --title <name> --out <dir>]
```

**Example:**
```
/xd Chloe:: I can't believe it's already 3 PM. || 苏打:: 你今天看起来好累啊，要不要喝杯咖啡？ || 冰糖:: 对呀对呀，我请你喝！
```

Voices can be:
- A `speakerVoice` value directly (e.g. `Chloe`, `苏打`, `冰糖`, `Mia`, `mimo_default`)
- A persona name from `openclaw.json` that has `providers.xiaomi.speakerVoice` (e.g. `chloe`, `suda`, `bingtang`)

### Options

- `--title <name>` — custom filename prefix for output files
- `--out <dir>` — output directory (default: system temp dir)

## How it works

1. Parses segments from `voice:: text || voice:: text`
2. Resolves persona names to `speakerVoice` values via `openclaw.json`
3. Calls MiMo API for each segment with the corresponding `speaker_voice`
4. Saves individual segment MP3s
5. Concatenates with `ffmpeg -f concat -c copy`
6. Falls back to Buffer.concat if ffmpeg unavailable

## Available voices

| speakerVoice | Persona | Language | Gender | Style |
|-------------|---------|----------|--------|-------|
| `mimo_default` | — | zh | — | Default |
| `苏打` | suda | zh | male | 阳光少年 |
| `冰糖` | bingtang | zh | female | 活泼少女 |
| `茉莉` | moli | zh | female | 知性女声 |
| `白桦` | baihua | zh | male | 成熟男声 |
| `Chloe` | chloe | en | female | Sweet Dreamy |
| `Mia` | mia | en | female | Lively girl |
| `Milo` | milo | en | male | Sunny boy |
| `Dean` | dean | en | male | Steady Gentle |

## API

- **Provider:** `xiaomi` · `mimo-v2.5-tts`
- **Endpoint:** `https://api.xiaomimimo.com/v1/chat/completions`
- **Auth:** `XIAOMI_API_KEY`
