import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import { writeFileSync, readFileSync, mkdirSync, unlinkSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import os from "node:os";

const PROVIDER_ID = "xiaomi-mimo-tts-dialogue";
const DEFAULT_MODEL = "mimo-v2.5-tts";
const DEFAULT_BASE_URL = "https://api.xiaomimimo.com/v1";
const API_KEY_ENV = "XIAOMI_API_KEY";

export default definePluginEntry({
  id: PROVIDER_ID,
  name: "Xiaomi MiMo TTS Dialogue",
  description: "Multi-voice dialogue generator for Xiaomi MiMo built-in TTS",
  register(api) {
    api.registerCommand({
      name: "xd",
      description: "Generate multi-voice dialogue. Usage: /xd voice:: text || voice:: text [--title <name> --out <dir>]",
      acceptsArgs: true,
      requireAuth: false,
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
