import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import { writeFileSync, readFileSync, mkdirSync, unlinkSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import os from "node:os";

const VOICEDESIGN_PROVIDER_ID = "xiaomi-voicedesign";
const VOICEDESIGN_MODEL = "mimo-v2.5-tts-voicedesign";
const PROVIDER_ID = "xiaomi-mimo-tts-dialogue";
const DEFAULT_MODEL = "mimo-v2.5-tts";
const DEFAULT_BASE_URL = "https://api.xiaomimimo.com/v1";
const API_KEY_ENV = "XIAOMI_API_KEY";
// Límites para que un comando o una llamada no puedan disparar el gasto
// ni escribir fuera de audio: segmentos y longitud por segmento en /xd,
// y salida siempre a un .mp3 en synthesize.
const MAX_SEGMENTS = 50;
const MAX_SEGMENT_CHARS = 2000;

// Shared synthesis logic used by both the command and the tool
async function synthesizeSegment({ persona, text, outputPath, style: lineStyle }) {
  // Load personas from openclaw.json
  let personas = {};
  try {
    const config = JSON.parse(readFileSync(
      path.resolve(os.homedir(), ".openclaw/openclaw.json"), "utf8"
    ));
    personas = config.tts?.personas || config.messages?.tts?.personas || {};
  } catch (e) { /* ignore */ }

  const p = personas[persona];
  if (!p?.providers?.xiaomi?.speakerVoice) {
    // Check for VoiceDesign provider
    if (!p?.providers?.[VOICEDESIGN_PROVIDER_ID]?.style) {
      throw new Error(`Persona "${persona}" not found or missing xiaomi speakerVoice / xiaomi-voicedesign style`);
    }
  }
  
  const isVoiceDesign = !!p?.providers?.[VOICEDESIGN_PROVIDER_ID]?.style;
  const speakerVoice = isVoiceDesign ? null : p.providers.xiaomi.speakerVoice;
  const style = isVoiceDesign ? p.providers[VOICEDESIGN_PROVIDER_ID].style : null;

  const apiKey = process.env[API_KEY_ENV];
  if (!apiKey) throw new Error(`${API_KEY_ENV} not set`);

  // VoiceDesign: modelo voicedesign, estilo de la persona en el mensaje user,
  // sin voz en audio. Básicas: modelo mimo-v2.5-tts y la voz en audio.voice,
  // como manda el proveedor xiaomi del core; con audio.speaker_voice la API
  // ignora la voz y cae a timbre femenino (medido: Dean 224-242 Hz con
  // speaker_voice, 85 Hz desde el webchat). Sin mensaje user en básicas,
  // igual que el core sin estilo configurado.
  const model = isVoiceDesign ? VOICEDESIGN_MODEL : DEFAULT_MODEL;
  // Estilo por línea: en básicas va en el mensaje user si se pide; en
  // VoiceDesign se añade al estilo de la persona. Sin estilo, básicas sin
  // mensaje user, como el core.
  const userContent = isVoiceDesign
    ? (lineStyle ? `${style} ${lineStyle}` : style)
    : lineStyle;
  const messages = userContent
    ? [{ role: "user", content: userContent }, { role: "assistant", content: text }]
    : [{ role: "assistant", content: text }];
  const audioConfig = isVoiceDesign
    ? { format: "mp3", optimize_text_preview: false }
    : { format: "mp3", voice: speakerVoice };

  const response = await fetch(`${DEFAULT_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "api-key": apiKey },
    body: JSON.stringify({
      model,
      messages,
      audio: audioConfig
    }),
    signal: AbortSignal.timeout(30_000),
  });

  if (!response.ok) {
    const t = await response.text().catch(() => "");
    throw new Error(`HTTP ${response.status}: ${t}`);
  }

  const json = await response.json();
  const audioData = json?.choices?.[0]?.message?.audio?.data;
  if (!audioData) throw new Error("no audio data in response");

  const buf = Buffer.from(audioData, "base64");
  mkdirSync(path.dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, buf);

  const stats = readFileSync(outputPath);
  return { path: outputPath, size: stats.length, speakerVoice: isVoiceDesign ? `VoiceDesign:${persona}` : speakerVoice };
}

export default definePluginEntry({
  id: PROVIDER_ID,
  name: "Xiaomi MiMo TTS Dialogue",
  description: "Multi-voice dialogue generator for Xiaomi MiMo built-in TTS",
  register(api) {
    // Tool factory for agent-invokable synthesis
    const synthesizeToolFactory = (ctx) => ({
      name: "synthesize",
      description: "Synthesize a single line of dialogue with a specific persona. Returns path, size, and duration of the generated MP3.",
      parameters: {
        type: "object",
        properties: {
          persona: {
            type: "string",
            description: "Persona key from tts.personas (e.g., mia, chloe, su_da, milo, dean, miao_tang, mo_li, bai_hua, mimo_default, lord-of-the-rings, young_man, mature_man_deep, young_woman, mature_woman)"
          },
          text: {
            type: "string",
            description: "Text to synthesize"
          },
          style: {
            type: "string",
            description: "Optional per-line style instruction in English, e.g. 'angry, fast pace' or 'whispering, sad'. Sent as the user message for predefined voices; appended to the persona style for VoiceDesign."
          },
          outputPath: {
            type: "string",
            description: "Optional explicit output path; must end in .mp3. If omitted, saves to a temp file."
          }
        },
        required: ["persona", "text"]
      },
      async execute(toolCallId, params, signal, onUpdate) {
        const { persona, text, outputPath, style } = params;

        // Determine output path: if not provided, fallback to tmp.
        // Una ruta explícita tiene que ser un .mp3: la herramienta genera
        // audio y no debe poder sobrescribir ficheros de otro tipo.
        let finalOutputPath = outputPath;
        if (!finalOutputPath) {
          const voiceLabel = persona;
          finalOutputPath = path.join(os.tmpdir(), `synth-${Date.now()}-${voiceLabel}.mp3`);
        } else if (!/\.mp3$/i.test(finalOutputPath)) {
          return { content: [{ type: "text", text: `❌ Synthesis failed: outputPath must end in .mp3: ${finalOutputPath}` }], isError: true };
        }

        try {
          const result = await synthesizeSegment({ persona, text, outputPath: finalOutputPath, style });
          // Get duration via ffprobe if available
          let duration = null;
          try {
            const { stdout } = await import("node:child_process").then(m => 
              new Promise((resolve, reject) => {
                m.execFile("ffprobe", [
                  "-v", "error", "-show_entries", "format=duration",
                  "-of", "default=noprint_wrappers=1:nokey=1", result.path
                ], { timeout: 10_000 }, (err, stdout, stderr) => {
                  if (err) reject(err);
                  else resolve({ stdout, stderr });
                });
              })
            );
            duration = parseFloat(stdout.trim());
          } catch {}

          // OpenClaw registra la actividad de la herramienta desde content
          // (lista de bloques); sin él salta tool_recording_failed en cada
          // llamada aunque la síntesis salga bien.
          return {
            content: [{ type: "text", text: `✅ Synthesized: ${path.basename(result.path)} (${(result.size / 1024).toFixed(1)} KB${duration ? `, ${duration.toFixed(2)}s` : ""})` }],
            path: result.path,
            size: result.size,
            duration,
            speakerVoice: result.speakerVoice
          };
        } catch (e) {
          return { content: [{ type: "text", text: `❌ Synthesis failed: ${e.message}` }], isError: true };
        }
      }
    });

    api.registerTool(synthesizeToolFactory, { name: "synthesize" });

    // Existing /xd command
    api.registerCommand({
      name: "xd",
      description: "Generate multi-voice dialogue. Usage: /xd voice:: text || voice:: text [--title <name> --out <dir>]",
      acceptsArgs: true,
      requireAuth: true,
      handler(ctx) {
        const args = (ctx.args || "").trim();
        const parts = args.split(/\s+/);

        // Extract --title and --out flags
        let fullText = parts.join(" ");
        let dialogueTitle = "";
        let outDir = "";

        const titleMatch = fullText.match(/--title\s+([^\s]+)/);
        if (titleMatch) {
          dialogueTitle = titleMatch[1].replace(/[^a-zA-Z0-9_-]/g, "_");
          fullText = fullText.replace(/--title\s+[^\s]+/, "").trim();
        }

        const outMatch = fullText.match(/--out\s+(\S+)/);
        if (outMatch) {
          const rawPath = outMatch[1];
          outDir = rawPath.startsWith("~")
            ? path.resolve(os.homedir(), rawPath.replace(/^~\//, ""))
            : path.resolve(rawPath);
          fullText = fullText.replace(/--out\s+\S+/, "").trim();
        }

        // Parse segments
        const segments = [];
        const rawParts = fullText.split("||");
        for (const s of rawParts) {
          const seg = s.trim();
          const sepIdx = seg.indexOf("::");
          if (sepIdx > 0) {
            segments.push({ speakerVoice: seg.substring(0, sepIdx).trim(), text: seg.substring(sepIdx + 2).trim() });
          }
        }

        if (segments.length < 2) {
          return { text: `⚠️ Need at least 2 segments (found ${segments.length}).\nFormat: /xd voice:: text || voice:: text` };
        }

        if (segments.length > MAX_SEGMENTS) {
          return { text: `⚠️ Too many segments (found ${segments.length}, max ${MAX_SEGMENTS}).` };
        }

        const tooLong = segments.findIndex((seg) => seg.text.length > MAX_SEGMENT_CHARS);
        if (tooLong >= 0) {
          return { text: `⚠️ Segment ${tooLong + 1} is too long (${segments[tooLong].text.length} chars, max ${MAX_SEGMENT_CHARS}).` };
        }

        // Resolve persona names to speakerVoice values via openclaw.json
        let personas = {};
        try {
          const config = JSON.parse(readFileSync(
            path.resolve(os.homedir(), ".openclaw/openclaw.json"), "utf8"
          ));
          personas = config.tts?.personas || config.messages?.tts?.personas || {};
        } catch (e) { /* ignore */ }

        for (const seg of segments) {
          const p = personas[seg.speakerVoice];
          if (p?.providers?.xiaomi?.speakerVoice) {
            seg.speakerVoice = p.providers.xiaomi.speakerVoice;
          }
        }

        const apiKey = process.env[API_KEY_ENV];
        if (!apiKey) return { text: `❌ ${API_KEY_ENV} not set` };

        return (async () => {
          const buffers = [];
          const errors = [];
          const ts = Date.now();
          const outputDir = outDir || os.tmpdir();
          const filePrefix = dialogueTitle || `xd-dialogue-${ts}`;
          const segFiles = [];

          if (outDir) try { mkdirSync(outDir, { recursive: true }); } catch {}

          for (let i = 0; i < segments.length; i++) {
            const seg = segments[i];
            try {
              const response = await fetch(`${DEFAULT_BASE_URL}/chat/completions`, {
                method: "POST",
                headers: { "Content-Type": "application/json", "api-key": apiKey },
                body: JSON.stringify({
                  model: DEFAULT_MODEL,
                  messages: [
                    { role: "user", content: "Generate speech" },
                    { role: "assistant", content: seg.text }
                  ],
                  audio: {
                    format: "mp3",
                    optimize_text_preview: false,
                    speaker_voice: seg.speakerVoice
                  }
                }),
                signal: AbortSignal.timeout(30_000),
              });

              if (!response.ok) {
                const t = await response.text().catch(() => "");
                errors.push(`seg ${i+1} (${seg.speakerVoice}): HTTP ${response.status}`);
                continue;
              }

              const json = await response.json();
              const audioData = json?.choices?.[0]?.message?.audio?.data;
              if (!audioData) { errors.push(`seg ${i+1}: no audio data`); continue; }

              const buf = Buffer.from(audioData, "base64");
              buffers.push(buf);

              const safeName = seg.speakerVoice.replace(/[^a-zA-Z0-9\u4e00-\u9fff_-]/g, "_").substring(0, 30);
              const segPath = path.join(outputDir, `${filePrefix}-seg${i+1}-${safeName}.mp3`);
              writeFileSync(segPath, buf);
              segFiles.push(segPath);

            } catch (e) {
              errors.push(`seg ${i+1} (${seg.speakerVoice}): ${e.message}`);
            }
          }

          if (buffers.length === 0) {
            return { text: `❌ Dialogue failed: ${errors.join("; ")}` };
          }

          // Concatenate with ffmpeg
          const tempFiles = [];
          const ts2 = Date.now();
          for (let i = 0; i < buffers.length; i++) {
            const tf = path.join(os.tmpdir(), `xd-tmp-${ts2}-${i}.mp3`);
            writeFileSync(tf, buffers[i]);
            tempFiles.push(tf);
          }

          const listFile = path.join(os.tmpdir(), `xd-list-${ts2}.txt`);
          const listContent = tempFiles.map(f => `file '${f}'`).join('\n');
          writeFileSync(listFile, listContent);

          const outPath = path.join(outputDir, `${filePrefix}-dialogue.mp3`);
          try {
            execFileSync("ffmpeg", [
              "-f", "concat", "-safe", "0", "-i", listFile, "-c", "copy", "-y", outPath
            ], { stdio: "pipe", timeout: 60_000 });
          } catch (e) {
            // Fallback: simple concat
            const clean = [buffers[0]];
            for (let i = 1; i < buffers.length; i++) {
              let b = buffers[i];
              if (b.length > 10 && b.slice(0, 3).toString() === "ID3") {
                const sz = ((b[6] & 0x7f) << 21) | ((b[7] & 0x7f) << 14) | ((b[8] & 0x7f) << 7) | (b[9] & 0x7f);
                b = b.subarray(10 + sz);
              }
              clean.push(b);
            }
            writeFileSync(outPath, Buffer.concat(clean));
          }

          // Cleanup temps
          for (const tf of tempFiles) try { unlinkSync(tf); } catch {}
          try { unlinkSync(listFile); } catch {}

          const combinedSize = readFileSync(outPath).length;
          let msg = `✅ Dialogue generated (${buffers.length}/${segments.length} segments)\n`;
          msg += `📁 ${outPath} (${(combinedSize / 1024).toFixed(0)} KB)\n`;
          for (const sf of segFiles) {
            msg += `   ${path.basename(sf)}\n`;
          }
          if (errors.length) msg += `\n⚠️ ${errors.length} error(s): ${errors.join("; ")}`;
          return { text: msg };
        })();
      }
    });
  }
});