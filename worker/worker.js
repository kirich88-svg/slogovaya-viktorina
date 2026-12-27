// worker/worker.js
export default {
  async fetch(request, env, ctx) {
    // Разрешаем запросы с вашего GitHub Pages
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*", // для простоты, можно указать ваш домен
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders });
    }

    if (request.method !== "POST") {
      return new Response("Method Not Allowed", { status: 405 });
    }

    try {
      const { text } = await request.json();
      if (!text) {
        return new Response("No text provided", { status: 400, headers: corsHeaders });
      }

      // Вызываем edge-tts через публичный эндпоинт (без ключа)
      // Это упрощённый пример. В реальности нужен WebSocket-клиент,
      // но Cloudflare Workers поддерживают его.
      // Ниже — концептуальный вызов. Для продакшена лучше использовать
      // готовый воркер, например: https://github.com/citybree/edgetts
      const response = await fetch("https://api.edge-tts.com/synthesize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: text,
          voice: "ru-RU-DmitryNeural",
          rate: "-5%",
        }),
      });

      if (!response.ok) {
        throw new Error(`TTS service error: ${response.status}`);
      }

      const audioBuffer = await response.arrayBuffer();
      return new Response(audioBuffer, {
        headers: {
          ...corsHeaders,
          "Content-Type": "audio/mpeg",
        },
      });
    } catch (err) {
      return new Response(JSON.stringify({ error: err.message }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
  },
};
