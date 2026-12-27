// worker/worker.js
// Минимальный прокси Edge TTS для Cloudflare Workers.
// Принимает POST /v1/audio/speech с JSON { "input": "текст", "voice": "ru-RU-DmitryNeural" }
// Возвращает audio/mpeg.

const DEFAULT_VOICE = "ru-RU-DmitryNeural";
const DEFAULT_SPEED = 0.85;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // CORS preflight
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Authorization",
        },
      });
    }

    if (url.pathname === "/v1/audio/speech") {
      return handleSpeech(request);
    }

    if (url.pathname === "/health") {
      return new Response(JSON.stringify({ ok: true }), {
        headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
      });
    }

    return new Response("Not Found", { status: 404 });
  },
};

async function handleSpeech(request) {
  if (request.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonError("Invalid JSON", 400);
  }

  const text = (body.input || "").trim();
  if (!text) return jsonError("'input' is required", 400);

  const voice = body.voice || DEFAULT_VOICE;
  const speed = typeof body.speed === "number" ? body.speed : DEFAULT_SPEED;

  try {
    const audioBuffer = await synthesizeEdgeTTS(text, voice, speed);
    return new Response(audioBuffer, {
      status: 200,
      headers: {
        "Content-Type": "audio/mpeg",
        "Access-Control-Allow-Origin": "*",
      },
    });
  } catch (err) {
    console.error("Edge TTS error:", err);
    return jsonError("TTS synthesis failed: " + err.message, 502);
  }
}

// ---- Основная функция синтеза через WebSocket-протокол Edge TTS ----

async function synthesizeEdgeTTS(text, voice, rate) {
  // 1. Получаем токен и endpoint
  const { token, endpoint } = await getEdgeToken();

  // 2. Формируем WebSocket-URL
  const wsUrl = `${endpoint}&TrustedClientToken=${token}`;

  // 3. Открываем WebSocket и собираем аудио-чанки
  const chunks = [];
  await new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);

    ws.addEventListener("open", () => {
      // Отправляем конфигурацию
      ws.send(
        `X-Timestamp:${Date.now()}\r\n` +
        `Content-Type:application/json; charset=utf-8\r\n` +
        `Path:speech.config\r\n\r\n` +
        `{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}`
      );

      // Отправляем SSML
      const ssml = buildSSML(text, voice, rate);
      ws.send(
        `X-RequestId:${crypto.randomUUID()}\r\n` +
        `Content-Type:application/ssml+xml\r\n` +
        `X-Timestamp:${Date.now()}Z\r\n` +
        `Path:ssml\r\n\r\n` +
        ssml
      );
    });

    ws.addEventListener("message", (event) => {
      if (typeof event.data === "string") {
        // Текстовые сообщения — конец синтеза
        if (event.data.includes("Path:turn.end")) {
          ws.close();
          resolve();
        }
      } else {
        // Бинарные чанки — аудио
        const buffer = new Uint8Array(event.data);
        // Первые 2 байта — длина заголовка
        const headerLen = (buffer[0] << 8) | buffer[1];
        const audioData = buffer.slice(2 + headerLen);
        if (audioData.length > 0) chunks.push(audioData);
      }
    });

    ws.addEventListener("error", (err) => reject(err));
    ws.addEventListener("close", () => resolve());
  });

  // 4. Склеиваем все чанки в один ArrayBuffer
  const totalLen = chunks.reduce((sum, c) => sum + c.length, 0);
  const result = new Uint8Array(totalLen);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result.buffer;
}

// ---- Вспомогательные функции ----

async function getEdgeToken() {
  // Получаем токен из стандартного endpoint'а Edge
  const resp = await fetch(
    "https://edge.microsoft.com/translate/auth",
    {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0",
      },
    }
  );
  if (!resp.ok) throw new Error("Failed to get Edge token: " + resp.status);
  const token = await resp.text();

  // Endpoint для WebSocket
  const endpoint =
    "wss://api.msedgeservices.com/tts/cognitiveservices/websocket/v1?Ocp-Apim-Subscription-Key=" +
    token;

  return { token, endpoint };
}

function buildSSML(text, voice, rate) {
  // Экранируем XML
  const escaped = text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

  const ratePercent = Math.round((rate - 1) * 100);
  const rateStr = ratePercent >= 0 ? `+${ratePercent}%` : `${ratePercent}%`;

  return (
    `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='ru-RU'>` +
    `<voice name='${voice}'>` +
    `<prosody rate='${rateStr}'>${escaped}</prosody>` +
    `</voice>` +
    `</speak>`
  );
}

function jsonError(message, status = 400) {
  return new Response(JSON.stringify({ error: { message } }), {
    status,
    headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
  });
}
