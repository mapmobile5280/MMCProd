import { NextRequest, NextResponse } from "next/server";
import { guardPaymentRequest } from "@/lib/payment-guard";

const ELEVENLABS_API_KEY = process.env.ELEVENLABS_API_KEY;
const ELEVENLABS_VOICE_ID = process.env.ELEVENLABS_VOICE_ID || "21m00Tcm4TlvDq8ikWAM";
const OPENAI_API_KEY = process.env.OPENAI_API_KEY;

function jsonAudio(buffer: ArrayBuffer, mime: string) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return NextResponse.json({ audio: btoa(binary), mime });
}

export async function POST(request: NextRequest) {
  const blocked = await guardPaymentRequest(request, {
    bucket: "assistant-voice",
    limit: 20,
    windowMs: 10 * 60_000,
  });
  if (blocked) return blocked;

  try {
    const body = await request.json();
    const text = String(body?.text || "").trim().slice(0, 900);
    if (!text) {
      return NextResponse.json({ error: "Text required" }, { status: 400 });
    }

    if (ELEVENLABS_API_KEY) {
      const response = await fetch(
        `https://api.elevenlabs.io/v1/text-to-speech/${ELEVENLABS_VOICE_ID}?output_format=mp3_44100_128`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "xi-api-key": ELEVENLABS_API_KEY,
          },
          body: JSON.stringify({
            text,
            model_id: "eleven_turbo_v2_5",
            voice_settings: { stability: 0.45, similarity_boost: 0.75 },
          }),
        }
      );
      if (response.ok) {
        return jsonAudio(await response.arrayBuffer(), "audio/mpeg");
      }
      console.error("ElevenLabs TTS failed:", response.status);
    }

    if (OPENAI_API_KEY) {
      const response = await fetch("https://api.openai.com/v1/audio/speech", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${OPENAI_API_KEY}`,
        },
        body: JSON.stringify({
          model: process.env.OPENAI_TTS_MODEL || "gpt-4o-mini-tts",
          voice: process.env.OPENAI_TTS_VOICE || "alloy",
          input: text,
          response_format: "mp3",
        }),
      });
      if (response.ok) {
        return jsonAudio(await response.arrayBuffer(), "audio/mpeg");
      }
      console.error("OpenAI TTS failed:", response.status);
    }

    // No provider configured: the browser will read the reply aloud instead.
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    console.error("Voice error:", error);
    return new NextResponse(null, { status: 204 });
  }
}
