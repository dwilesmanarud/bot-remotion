/**
 * Cloudflare Worker — Telegram Bot Webhook -> GitHub Actions (workflow_dispatch)
 * 100% gratis (Cloudflare Workers Free Tier: 100k req/hari, 24/7, tanpa kartu kredit).
 *
 * Cara cepat pasang lewat browser (Cloudflare Dashboard -> Workers & Pages -> Create -> Worker):
 *   1. Edit code -> hapus isi lama -> paste seluruh file ini -> klik Deploy.
 *   2. Buka Settings -> Variables and Secrets, tambahkan:
 *        - TELEGRAM_BOT_TOKEN  (Secret) : token bot dari @BotFather
 *        - ALLOWED_CHAT_ID     (Text)   : chat ID Telegram Anda (mis. 1181650807)
 *        - GITHUB_TOKEN        (Secret) : GitHub Fine-grained PAT (izin Actions: Read and write)
 *        - GITHUB_REPO         (Text)   : dwilesmanarud/bot-remotion
 *        - WORKFLOW_FILE       (Text)   : render-on-github.yml   (opsional)
 *        - GITHUB_REF          (Text)   : main                   (opsional)
 *        - WEBHOOK_SECRET      (Secret) : kata rahasia acak (opsional, sangat disarankan)
 *   3. Daftarkan webhook Telegram sekali lewat browser (lihat cloudflare-worker/README.md).
 */

const HELP_TEXT = [
  "🎬 <b>Bot Remotion 3D — Menu Perintah</b>",
  "",
  "• <code>/buat</code> — Render 1 video HD otomatis (antrean / auto-ide Gemini)",
  "• <code>/buat 2</code> — Render 2 video HD berurutan (maks. <code>5</code>)",
  "• <code>/buat topik bebas...</code> — Gemini tulis naskah ID & langsung render HD",
  "• <code>/buaten english topic...</code> — Gemini tulis naskah Inggris & render HD",
  "• <code>/cepat</code> atau <code>/cepat topik...</code> — Render penuh versi cepat (540×960)",
  "• <code>/tes</code> atau <code>/tes topik...</code> — Tes cepat 4 detik (tidak mengurangi antrean)",
  "• <code>/id t06-velcro-1941</code> — Render topik tertentu dari <code>topics.json</code>",
  "• <code>/status</code> — Cek status 3 render terakhir di GitHub Actions",
  "• <code>/batal</code> — Batalkan render yang sedang berjalan / mengantre",
  "• <code>/help</code> — Tampilkan menu ini",
  "",
  "<i>Tip: Setelah perintah diterima, HP & laptop boleh dimatikan. Video otomatis masuk ke chat ini saat selesai.</i>",
].join("\n");

function escHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function sendTelegram(env, chatId, htmlText) {
  const url = `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`;
  await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text: htmlText,
      parse_mode: "HTML",
      disable_web_page_preview: true,
    }),
  });
}

function githubHeaders(env) {
  return {
    Authorization: `Bearer ${env.GITHUB_TOKEN}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "bot-remotion-telegram-worker/1.0",
    "Content-Type": "application/json",
  };
}

function repoConfig(env) {
  return {
    repo: (env.GITHUB_REPO || "").trim(),
    workflow: (env.WORKFLOW_FILE || "render-on-github.yml").trim(),
    ref: (env.GITHUB_REF || "main").trim(),
  };
}

async function dispatchWorkflow(env, inputs) {
  const { repo, workflow, ref } = repoConfig(env);
  if (!repo || !env.GITHUB_TOKEN) {
    throw new Error("GITHUB_REPO atau GITHUB_TOKEN belum diisi di Variables/Secrets Cloudflare Worker.");
  }

  const url = `https://api.github.com/repos/${repo}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`;
  const cleanInputs = {};
  for (const [k, v] of Object.entries(inputs)) {
    if (v !== undefined && v !== null && v !== "") {
      cleanInputs[k] = v;
    }
  }

  const resp = await fetch(url, {
    method: "POST",
    headers: githubHeaders(env),
    body: JSON.stringify({ ref, inputs: cleanInputs }),
  });

  if (resp.status === 204) {
    return `https://github.com/${repo}/actions`;
  }
  const errBody = (await resp.text()).slice(0, 400);
  throw new Error(`GitHub API HTTP ${resp.status}: ${errBody}`);
}

async function fetchRecentRuns(env, perPage = 3) {
  const { repo, workflow } = repoConfig(env);
  const url = `https://api.github.com/repos/${repo}/actions/workflows/${encodeURIComponent(workflow)}/runs?per_page=${perPage}`;
  const resp = await fetch(url, { headers: githubHeaders(env) });
  if (!resp.ok) {
    const errBody = (await resp.text()).slice(0, 300);
    throw new Error(`GitHub API HTTP ${resp.status}: ${errBody}`);
  }
  const data = await resp.json();
  return data.workflow_runs || [];
}

function formatRunLine(run) {
  const icon =
    run.status === "in_progress"
      ? "🟡"
      : run.status === "queued" || run.status === "waiting"
        ? "🟠"
        : run.conclusion === "success"
          ? "✅"
          : run.conclusion === "cancelled"
            ? "⚪"
            : "❌";
  const state = run.status === "completed" ? run.conclusion || "done" : run.status;
  const started = new Date(run.run_started_at || run.created_at);
  const ended = run.status === "completed" ? new Date(run.updated_at) : new Date();
  const mins = Math.max(0, Math.round((ended - started) / 60000));
  const title = escHtml(run.display_title || `#${run.run_number}`);
  return `${icon} <a href="${escHtml(run.html_url)}">#${run.run_number}</a> — <b>${escHtml(state)}</b> (${mins} mnt)\n   <i>${title}</i>`;
}

async function cancelActiveRuns(env) {
  const { repo } = repoConfig(env);
  const runs = await fetchRecentRuns(env, 6);
  const active = runs.filter((r) => r.status === "in_progress" || r.status === "queued" || r.status === "waiting");
  if (!active.length) return [];

  const cancelled = [];
  for (const r of active) {
    const resp = await fetch(`https://api.github.com/repos/${repo}/actions/runs/${r.id}/cancel`, {
      method: "POST",
      headers: githubHeaders(env),
    });
    if (resp.status === 202 || resp.ok) {
      cancelled.push(`#${r.run_number}`);
    }
  }
  return cancelled;
}

function parseCommand(rawText) {
  const trimmed = (rawText || "").trim();
  if (!trimmed.startsWith("/")) return null;
  const match = trimmed.match(/^\/([a-zA-Z0-9_]+)(?:@[a-zA-Z0-9_]+)?(?:\s+([\s\S]*))?$/);
  if (!match) return null;
  return { cmd: match[1].toLowerCase(), arg: (match[2] || "").trim() };
}

async function handleUpdate(env, update) {
  const msg = update?.message;
  if (!msg || !msg.text || !msg.chat?.id) return;

  const chatId = String(msg.chat.id);
  const allowedIds = String(env.ALLOWED_CHAT_ID || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  if (!allowedIds.length || !allowedIds.includes(chatId)) {
    // Reject unauthorized users silently (zero GitHub API calls)
    return;
  }

  const parsed = parseCommand(msg.text);
  if (!parsed) return;

  const { cmd, arg } = parsed;

  try {
    if (cmd === "start" || cmd === "help" || cmd === "menu") {
      await sendTelegram(env, chatId, HELP_TEXT);
      return;
    }

    if (cmd === "status") {
      const runs = await fetchRecentRuns(env, 3);
      if (!runs.length) {
        await sendTelegram(env, chatId, "ℹ️ Belum ada riwayat render di GitHub Actions.");
        return;
      }
      const text = ["📊 <b>Status 3 Render Terakhir</b>", "", ...runs.map(formatRunLine)].join("\n");
      await sendTelegram(env, chatId, text);
      return;
    }

    if (cmd === "batal" || cmd === "cancel") {
      const cancelled = await cancelActiveRuns(env);
      if (!cancelled.length) {
        await sendTelegram(env, chatId, "ℹ️ Tidak ada render yang sedang berjalan atau mengantre.");
      } else {
        await sendTelegram(env, chatId, `🛑 Permintaan batal dikirim untuk run: <b>${escHtml(cancelled.join(", "))}</b>.`);
      }
      return;
    }

    if (cmd === "buat" || cmd === "buaten" || cmd === "cepat" || cmd === "tes") {
      const isTest = cmd === "tes";
      const isFast = cmd === "cepat" || isTest;
      const lang = cmd === "buaten" ? "en" : "id";
      const profile = isFast ? "cpu_preview" : "cpu_hd";

      const inputs = {
        profile,
        jumlah_video: "1",
        language: lang,
        tts_engine: "piper",
        lens_dof: false,
        dry_mark: isTest,
      };
      if (isTest) inputs.range = "0-119";

      let modeDesc = "otomatis dari antrean / auto-ide Gemini";
      if (!isTest && /^[1-5]$/.test(arg)) {
        inputs.jumlah_video = arg;
        modeDesc = `${arg} video berurutan dari antrean / auto-ide Gemini`;
      } else if (arg) {
        if (arg.length > 260) {
          await sendTelegram(env, chatId, "⚠️ Topik terlalu panjang (maksimal 260 karakter). Persingkat sedikit lalu kirim lagi.");
          return;
        }
        inputs.custom_topic = arg;
        modeDesc = `topik bebas: “${escHtml(arg)}”`;
      }

      const actionsUrl = await dispatchWorkflow(env, inputs);
      await sendTelegram(
        env,
        chatId,
        [
          isTest ? "🧪 <b>Tes 4 Detik Dimulai!</b>" : "⏳ <b>Render Video Dimulai!</b>",
          `• Mode: ${modeDesc}`,
          `• Profil: <code>${profile}</code> | Bahasa: <code>${lang}</code>${isTest ? " | <code>dry_mark=true</code>" : ""}`,
          `• Pantau: <a href="${escHtml(actionsUrl)}">GitHub Actions</a> atau ketik <code>/status</code>`,
          "",
          "<i>Video akan otomatis dikirim ke sini begitu selesai.</i>",
        ].join("\n")
      );
      return;
    }

    if (cmd === "id") {
      if (!arg || !/^[a-zA-Z0-9_-]{2,64}$/.test(arg)) {
        await sendTelegram(env, chatId, "⚠️ Format: <code>/id t06-velcro-1941</code>");
        return;
      }
      const actionsUrl = await dispatchWorkflow(env, {
        profile: "cpu_hd",
        jumlah_video: "1",
        topic_id: arg,
        language: "id",
        tts_engine: "piper",
        lens_dof: false,
        dry_mark: false,
      });
      await sendTelegram(
        env,
        chatId,
        `⏳ <b>Render dimulai</b> untuk ID <code>${escHtml(arg)}</code> (<code>cpu_hd</code>).\nCek progres: <code>/status</code> · <a href="${escHtml(actionsUrl)}">Actions</a>`
      );
      return;
    }

    await sendTelegram(env, chatId, "❓ Perintah tidak dikenal. Ketik <code>/help</code> untuk melihat daftar perintah.");
  } catch (err) {
    await sendTelegram(
      env,
      chatId,
      `❌ <b>Gagal memicu render:</b>\n<pre>${escHtml(err?.message || String(err))}</pre>`
    );
  }
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === "GET") {
      return new Response("Bot Remotion Telegram Worker is running.", {
        status: 200,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    }

    if (request.method !== "POST") {
      return new Response("Method Not Allowed", { status: 405 });
    }

    // Verify Telegram secret token header when configured
    const expectedSecret = (env.WEBHOOK_SECRET || "").trim();
    if (expectedSecret) {
      const provided = request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "";
      if (!timingSafeEqual(provided, expectedSecret)) {
        return new Response("Forbidden", { status: 403 });
      }
    }

    let update;
    try {
      update = await request.json();
    } catch {
      return new Response("Bad Request", { status: 400 });
    }

    // Process in background so Telegram always receives an instant 200 OK (prevents duplicate retries)
    ctx.waitUntil(handleUpdate(env, update));
    return new Response("OK", { status: 200 });
  },
};
