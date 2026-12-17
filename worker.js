// MINAB BOT — واسطهٔ امن بین سایت و OpenRouter
// این فایل را در Cloudflare Workers قرار دهید. کلید API اینجا پنهان می‌ماند
// و هرگز به مرورگر کاربر فرستاده نمی‌شود.

const ALLOWED_ORIGIN = "https://temtyn543-ctrl.github.io"; // آدرس سایت شما (بدون اسلش و مسیر)
const DAILY_LIMIT = 20;              // سقف پیام هر کاربر در روز
const DEFAULT_MODEL = "meta-llama/llama-3.3-70b-instruct:free";

function corsHeaders(extra) {
  const h = new Headers(extra || {});
  h.set("Access-Control-Allow-Origin", ALLOWED_ORIGIN);
  h.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  h.set("Access-Control-Allow-Headers", "Content-Type");
  return h;
}
function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: corsHeaders({ "Content-Type": "application/json; charset=utf-8" }),
  });
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }
    if (request.method !== "POST") {
      return json({ error: "method_not_allowed" }, 405);
    }

    // --- سهمیهٔ روزانه برای هر کاربر (بر اساس آی‌پی) ---
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    const day = new Date().toISOString().slice(0, 10);
    const rlKey = "rl:" + ip + ":" + day;

    let count = 0;
    try { count = parseInt((await env.MINAB_KV.get(rlKey)) || "0", 10); } catch (e) {}
    if (count >= DAILY_LIMIT) {
      return json({ error: "daily_limit", message: "سهمیهٔ امروز شما تمام شده. فردا دوباره امتحان کنید." }, 429);
    }

    // --- خواندن درخواست کاربر ---
    let body;
    try { body = await request.json(); } catch (e) {
      return json({ error: "bad_request", message: "درخواست نامعتبر است." }, 400);
    }
    if (!Array.isArray(body.messages) || body.messages.length === 0) {
      return json({ error: "bad_request", message: "پیامی ارسال نشده است." }, 400);
    }

    // --- فقط مدل‌های رایگان مجازند (برای حفاظت از اعتبار کلید مشترک) ---
    const model = typeof body.model === "string" && body.model.trim() ? body.model.trim() : DEFAULT_MODEL;
    if (!model.endsWith(":free")) {
      return json({ error: "model_not_allowed", message: "فقط مدل‌های رایگان مجاز است." }, 400);
    }

    const temperature = typeof body.temperature === "number" ? Math.max(0, Math.min(1.5, body.temperature)) : 0.7;

    // --- ارسال به OpenRouter با کلید پنهان ---
    let upstream;
    try {
      upstream = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": "Bearer " + env.OPENROUTER_API_KEY,
          "HTTP-Referer": ALLOWED_ORIGIN,
          "X-Title": "MINAB BOT",
        },
        body: JSON.stringify({ model, messages: body.messages, temperature, stream: true }),
      });
    } catch (e) {
      return json({ error: "upstream_unreachable", message: "اتصال به سرویس هوش مصنوعی برقرار نشد." }, 502);
    }

    // ثبت مصرف فقط وقتی درخواست واقعاً ارسال شد
    ctx.waitUntil(env.MINAB_KV.put(rlKey, String(count + 1), { expirationTtl: 60 * 60 * 26 }));

    const headers = corsHeaders({
      "Content-Type": upstream.headers.get("Content-Type") || "application/json",
    });
    return new Response(upstream.body, { status: upstream.status, headers });
  },
};
