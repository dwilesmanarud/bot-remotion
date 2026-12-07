# Kontrol Bot Remotion Langsung dari Chat Telegram (Cloudflare Workers — Rp0)

Dengan Worker ini Anda bisa membuat video **langsung dari chat Telegram di HP** (tanpa membuka GitHub, laptop boleh mati, 24/7, gratis tanpa kartu kredit).

## Daftar Perintah Telegram
- `/buat` — Render 1 video HD otomatis (dari antrean / auto-ide Gemini)
- `/buat 2` — Render 2 video HD berurutan (maks. `5`)
- `/buat Kenapa pesawat dicat putih` — Gemini tulis naskah ID & langsung render HD
- `/buaten Why airplanes are painted white` — Versi Bahasa Inggris
- `/cepat` atau `/cepat <topik>` — Render penuh resolusi cepat (`540×960`)
- `/tes` atau `/tes <topik>` — Tes cepat 4 detik (`dry_mark=true`, tidak mengurangi antrean)
- `/id t06-velcro-1941` — Render topik tertentu di `data/topics.json`
- `/status` — Lihat status 3 render terakhir di GitHub Actions
- `/batal` — Batalkan render yang sedang jalan / mengantre

---

## Cara Pasang (100% Lewat Browser, ≈ 5 Menit)

### Langkah 1 — Buat GitHub Token Khusus `Actions`
1. Buka https://github.com/settings/personal-access-tokens/new
2. **Token name:** `bot-remotion-telegram`
3. **Repository access:** pilih **Only select repositories** → pilih `dwilesmanarud/bot-remotion`
4. **Permissions → Repository permissions:**
   - **Actions:** pilih **Read and write** *(lainnya biarkan No access)*
5. Klik **Generate token** → **salin tokennya** (`github_pat_...`).

### Langkah 2 — Buat Cloudflare Worker Gratis
1. Daftar / login gratis di https://dash.cloudflare.com *(tidak perlu kartu kredit)*.
2. Di menu kiri klik **Workers & Pages** → **Create** → **Create Worker** (Start with Hello World!).
3. Beri nama mis. `bot-remotion-telegram` → klik **Deploy**.
4. Klik **Edit code** → hapus semua kode contoh → **copy-paste seluruh isi [`worker.js`](worker.js)** → klik **Deploy** (pojok kanan atas).
5. **Catat URL Worker Anda**, misalnya: `https://bot-remotion-telegram.<subdomain>.workers.dev`

### Langkah 3 — Isi *Variables and Secrets* di Cloudflare Worker
Buka Worker Anda → tab **Settings** → **Variables and Secrets** → klik **Add** satu per satu:

| Name | Type | Value |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | **Secret** | Token bot dari `@BotFather` |
| `ALLOWED_CHAT_ID` | Text | `1181650807` *(hanya chat ID ini yang diizinkan)* |
| `GITHUB_TOKEN` | **Secret** | Token `github_pat_...` dari Langkah 1 |
| `GITHUB_REPO` | Text | `dwilesmanarud/bot-remotion` |
| `WEBHOOK_SECRET` | **Secret** | Kata acak bebas, mis. `rahasia_remotion_9823` *(huruf/angka/`_`/`-`)* |

Klik **Deploy / Save** setelah selesai.

### Langkah 4 — Hubungkan Bot Telegram ke Worker (1× Klik di Browser)
Buka tautan berikut di tab browser baru *(ganti 3 bagian huruf besar dengan milik Anda)*:

```text
https://api.telegram.org/botTOKEN_BOT_ANDA/setWebhook?url=URL_WORKER_ANDA&secret_token=WEBHOOK_SECRET_ANDA
```

Jika di layar muncul:
```json
{"ok":true,"result":true,"description":"Webhook was set"}
```
**Selesai!** Buka Telegram Anda dan ketik **`/help`** atau **`/tes`** ke bot Anda.

---

*(Opsional — tambah menu perintah klik di Telegram: chat `@BotFather` → `/setcommands` → pilih bot Anda → tempel:)*
```text
buat - Render 1-5 video HD atau topik bebas
buaten - Render video HD Bahasa Inggris
cepat - Render video penuh versi cepat
tes - Tes cepat 4 detik (mode dry_mark)
id - Render topik id tertentu
status - Cek status 3 render terakhir
batal - Batalkan render aktif
help - Tampilkan bantuan
```
