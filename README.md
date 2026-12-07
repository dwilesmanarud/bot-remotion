# Bot Remotion — Generator Video Kartun 3D Diorama Otomatis (VPS CPU x86_64)

Pipeline otomatis harian untuk membuat video vertikal **kartun 3D diorama** (*paper-cutout 2D characters in a 3D miniature world*) menggunakan **Remotion + Three.js**, **voiceover TTS gratis offline (`Piper`)**, sinkronisasi kata (**`faster-whisper`** CPU `int8`), musik & SFX prosedural (`-15 LUFS`), **caption terpisah** (`captions.srt` + `captions_green.mp4`, **tidak pernah di-burn ke video utama**), dan pengiriman otomatis ke **Telegram Bot**.

Dirancang khusus untuk **VPS Linux CPU x86_64 (2–4 vCPU, 4–8 GB RAM, tanpa GPU)** dengan Docker one-shot + `cron` / `systemd timer` (**0 RAM terpakai saat idle**).

---

## Alur Otomatis Setiap Pagi

1. **`pipeline/generate_episode.py`** — Mengambil 1 topik `pending` dari `data/topics.json`.
   - Default **`LLM_PROVIDER=none` (Rp0, 100% offline, 0 API key)**: sudah berisi **5 cerita starter** siap render (`t01`–`t05`).
   - Opsional **`LLM_PROVIDER=gemini`** (free tier) atau **`openai_compat`** (Groq / OpenRouter / Ollama) untuk mengubah 1 baris topik menjadi `episode.json` tervalidasi otomatis.
2. **`pipeline/tts_voice.py`** — Membuat `voice.wav` 48 kHz menggunakan **Piper TTS** (`id_ID-news_tts-medium` / `en_US-lessac-medium`, offline & kebal *rate-limit* IP datacenter VPS). Mendukung fallback `edge-tts`.
3. **`pipeline/align_words.py`** — Menyelaraskan audio dengan `SCRIPT.md` memakai **`faster-whisper`** (`device=cpu`, `compute_type=int8`, `vad_filter=True`, tanpa `initial_prompt`) → `words.json` + mengunci durasi setiap adegan di `episode.json`.
4. **`pipeline/mix_audio.py`** — Mixing `voice.wav` + musik latar prosedural (atau file CC0 `.mp3`/`.wav` yang Anda taruh di `assets/music/`) + SFX transisi → `mix.wav` (`-15.0 LUFS`, limiter `≤ -1.2 dBTP`) + `stems/`.
5. **`pipeline/render_episode.mjs`** — Render Remotion + Three.js memakai `REMOTION_GL=swangle` (SwiftShader + ANGLE untuk Linux CPU tanpa GPU), mux audio ke `<Judul Upload>.mp4`, verifikasi `ffprobe` (`qa_report.json`), ekspor `stills/contact_sheet.png`, dan **hapus otomatis folder temp bundle** agar SSD VPS tidak penuh.
6. **`pipeline/export_captions.py`** — Ekspor `captions/captions.srt` dan `captions/captions_green.mp4` (`#00FF00`, aman dari overlay YouTube Shorts: atas 8%, kanan 16%, bawah 25%, kiri 4%).
7. **`pipeline/send_telegram.py`** — Mengirim video ke Telegram Bot.
   - **Auto-handle limit 50 MB Telegram:** jika master `.mp4 > 48 MB`, otomatis kompres *preview* `< 45 MB` untuk Telegram sementara **file master penuh** tetap aman di VPS (lengkap dengan perintah `scp` siap salin + lampiran `captions.srt`).
   - Jika pipeline gagal di tengah jalan, otomatis mengirim **notifikasi error** ke Telegram.
8. **Auto-cleanup** — Menandai topik `done` di `data/topics.json` dan menghapus folder output lebih lama dari `RETENTION_DAYS` (default `7` hari).

---

## Profil Render & Perkiraan Beban VPS CPU (Tanpa GPU)

Render 3D WebGL di CPU menggunakan **software rasterizer (`swangle`)**, jadi waktu render jauh lebih lambat dibanding GPU desktop. Pilih profil sesuai spesifikasi VPS di `.env`:

| Profil (`RENDER_PROFILE`) | Resolusi | Efek Post-Processing | Cocok Untuk |
|---|---|---|---|
| `cpu_preview` | `540×960` | Grade saja (`lens=off`, `ao=off`, `bloom=off`) | Uji coba cepat / VPS **2 vCPU, 4 GB RAM** |
| `cpu_hd` *(default)* | `1080×1920` | Fast Lens DOF (14-tap) + Bloom + Neutral Tone + Grade | Produksi harian di VPS **4 vCPU, 8 GB RAM** |
| `final_2k` | `1440×2560` | Full Lens DOF (112-tap) + N8AO + Bloom + MSAA 4 | Standar 2K penuh (**sangat lama di CPU**; bisa beberapa jam untuk 45 detik!) |

> **Tip percepat `cpu_hd` di VPS 2–4 vCPU:** set `RENDER_LENS=0` di `.env` agar tidak menjalankan shader *depth-of-field* per piksel di CPU (kualitas tetap tajam dan jauh lebih cepat).

---

## Cara Tercepat & Rp0: Langsung di GitHub Actions *(Tanpa VPS & Tanpa Kartu Kredit)*

Seluruh pipeline (Piper TTS → `faster-whisper` → mix audio → render Remotion 3D `swangle` → caption terpisah → kirim Telegram → update `data/topics.json`) dapat berjalan langsung di runner `ubuntu-latest` GitHub melalui [`.github/workflows/render-on-github.yml`](.github/workflows/render-on-github.yml):

- **Repo Private:** ~2.000 menit/bulan gratis (`2 vCPU, 8 GB RAM`).
- **Repo Public:** gratis tanpa batas menit (`4 vCPU, 16 GB RAM`) — token tetap aman & terenkripsi di **GitHub Secrets**.
- File **master `.mp4` + `captions_green.mp4`** juga otomatis tersimpan 7 hari di **GitHub Actions Artifacts** (tautannya dikirim langsung ke Telegram Anda).

### Langkah Aktivasi (3 Menit)
1. Buka repo GitHub Anda → **Settings → Secrets and variables → Actions → New repository secret**, tambahkan:
   - `TELEGRAM_BOT_TOKEN` — token bot dari `@BotFather`
   - `TELEGRAM_CHAT_ID` — ID chat Anda (contoh `1181650807`)
   - *(Opsional)* `GEMINI_API_KEY` (gratis dari https://aistudio.google.com/apikey) — otomatis terdeteksi (`LLM_PROVIDER=auto`) untuk menulis naskah `custom_topic` dan membuat ide topik baru otomatis (`AUTO_TOPIC=1`) saat antrean habis, tanpa perlu atur *Variables* atau edit JSON.
2. Pastikan **Settings → Actions → General → Workflow permissions** memilih **Read and write permissions** (agar status `done` otomatis tersimpan ke `data/topics.json`).
3. Buka tab **Actions → Render Video 3D (GitHub Actions - Tanpa VPS) → Run workflow**:
   - Untuk **tes cepat pertama**, pilih `profile: cpu_preview`, isi `range: 0-119` (4 detik), centang `dry_mark: true`, lalu klik **Run workflow**.
   - Untuk **video penuh**, biarkan `range` kosong & `dry_mark` tidak dicentang.
4. Jadwal otomatis berjalan setiap pagi pukul **`05:00 WIB`** (`cron: "0 22 * * *"`).

---

## Cara Deploy ke VPS Linux x86_64 (Ubuntu / Debian)

### 1. Buat Bot Telegram (Gratis)
1. Chat **@BotFather** → `/newbot` → simpan **`TELEGRAM_BOT_TOKEN`**.
2. Chat bot baru Anda (klik **Start** / kirim `halo`), lalu buka:
   `https://api.telegram.org/bot<TOKEN>/getUpdates` untuk melihat **`chat.id`** (atau pakai `@userinfobot`).

### 2. Upload Proyek ke VPS
```bash
scp -r "d:/Bot Remotion" root@IP_VPS:/opt/bot-remotion
ssh root@IP_VPS
cd /opt/bot-remotion
```

### 3. Jalankan Setup & Build Docker
```bash
sudo bash deploy/setup_vps.sh
```
Script ini akan:
- Menambahkan **swap 4 GB** otomatis jika RAM VPS ≤ 6 GB (mencegah Chromium *OOM crash*).
- Mengatur zona waktu ke `Asia/Jakarta` (WIB).
- Memasang Docker bila belum ada.
- Memverifikasi **tidak ada duplikat `postprocessing`** (`three@0.170.0`, `postprocessing@6.36.6`, `@react-three/postprocessing@3.0.4`).
- Membangun image Docker lengkap dengan Chromium Headless Shell, FFmpeg, font Linux, `faster-whisper`, dan model **Piper TTS Bahasa Indonesia** (`id_ID-news_tts-medium`).

### 4. Isi `.env`
```bash
nano .env
```
Minimal isi `TELEGRAM_BOT_TOKEN` dan `TELEGRAM_CHAT_ID`. Untuk VPS 2 vCPU / 4 GB RAM, mulai dari `RENDER_PROFILE=cpu_preview` dulu untuk mengukur kecepatan render di VPS Anda.

### 5. Uji Coba 4 Detik Pertama (Tidak Menghabiskan Antrean)
```bash
docker compose run --rm remotion-bot --profile cpu_preview --range 0-119 --dry-mark
```
Jika sukses, video pendek + `captions.srt` akan langsung masuk ke Telegram Anda.

### 6. Aktifkan Jadwal Setiap Pagi (05:00 WIB)

**Opsi A — `cron` (paling simpel):**
```bash
crontab -e
```
Salin isi [`deploy/crontab.example`](deploy/crontab.example).

**Opsi B — `systemd timer` (otomatis mengejar jika VPS sempat restart):**
```bash
sudo cp deploy/remotion-bot.service /etc/systemd/system/
sudo cp deploy/remotion-bot.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now remotion-bot.timer
systemctl list-timers | grep remotion
```

---

## Menambah Topik Baru (`data/topics.json`)

- **Mode dengan LLM gratis (`LLM_PROVIDER=gemini` atau `openai_compat`):** cukup tambahkan item ringkas tanpa `prebuilt`:
  ```json
  {
    "id": "t06-velcro-1941",
    "status": "pending",
    "language": "id",
    "topic": "Insinyur Swiss tahun 1941 yang melihat biji tanaman menempel di bulu anjingnya lalu menciptakan Velcro"
  }
  ```
- **Mode 100% offline (`LLM_PROVIDER=none`):** salin format `prebuilt` dari salah satu cerita `t01`–`t05`.
- **Set miniatur tersedia:** `courtyard`, `workshop`, `street`, `bridge`, `hall`.
- **Mood cahaya:** `day`, `golden`, `sunset`, `night`.
- **Musik CC0 sendiri:** taruh file `.mp3` / `.wav` bebas royalti ke folder `assets/music/` — pipeline akan otomatis memakainya alih-alih musik prosedural.

---

## Mengambil Video Master & Caption Green-Screen

Output setiap pagi tersimpan di `/opt/bot-remotion/out/run_YYYYMMDD_HHMMSS/`:
- `<Judul Upload>.mp4` — video bersih **tanpa** caption terbakar
- `captions/captions_green.mp4` — overlay teks `#00FF00` untuk Keylight / Chroma Key di CapCut / After Effects
- `captions/captions.srt` — subtitle teks standar
- `stems/` — `voice.wav`, `music.wav`, `sfx.wav` terpisah
- `stills/contact_sheet.png` — ringkasan 1 frame per adegan
- `SCRIPT.md`, `sources.md`, `qa_report.json`, `audio_report.json`

Untuk menyalin ke PC Windows:
```powershell
scp -r root@IP_VPS:"/opt/bot-remotion/out/run_YYYYMMDD_HHMMSS" "D:\Download Video\"
```

---

## Deploy di InstaBox (`instabox.sh`) — Mode *Native* & Jalankan Kapan Saja

Pada paket gratis InstaBox (`4 vCPU`, `8 GiB RAM`, `16 GiB` root disk, `20 GiB` disk persisten `/data`), mesin akan ***auto-pause* setelah ~30 menit *idle*** dan memiliki batas durasi sesi resmi. Proyek ini **tidak memakai *keepalive hack*** untuk mengakali *auto-pause*; sebagai gantinya menggunakan **API resmi `instabox.sh`** (*wake → run → auto-pause*) agar Anda bisa menjalankan render **kapan saja tanpa menunggu jam 05:00 WIB**.

### 1. Install *Native* (Tanpa Docker — Hemat Root Disk 16 GiB)
Di terminal InstaBox, simpan proyek di **`/data/bot-remotion`** (persisten), lalu jalankan:
```bash
cd /data/bot-remotion
bash deploy/setup_instabox.sh
nano /data/bot-remotion/.env   # isi TELEGRAM_BOT_TOKEN & TELEGRAM_CHAT_ID
```
Installer otomatis menyiapkan Node 20 LTS, Chromium Headless Shell, FFmpeg, venv Python di `/data/bot-remotion/.venv`, model Piper `id_ID-news_tts-medium`, dan preset `.env` (`RENDER_PROFILE=cpu_hd`, `RENDER_LENS=0`, `WHISPER_MODEL=base`, `RETENTION_DAYS=2`).

### 2. Jalankan Langsung Kapan Saja (Tanpa Tunggu Jam 05:00)
- **Langsung di terminal InstaBox:**
  ```bash
  # Tes cepat 4 detik (tidak mengurangi antrean)
  bash /data/bot-remotion/deploy/run_instabox.sh --profile cpu_preview --range 0-119 --dry-mark

  # Render 1 video penuh sekarang
  bash /data/bot-remotion/deploy/run_instabox.sh

  # Render semua topik pending berurutan (maks 2 per sesi agar aman batas free tier)
  bash /data/bot-remotion/deploy/run_instabox.sh --drain --max-videos 2
  ```
- **Dari PC lokal (otomatis membangunkan VM yang sedang *paused* via API resmi):**
  ```powershell
  $env:INSTABOX_API_KEY="ibk_..."
  $env:INSTABOX_MACHINE_ID="m_..."
  python deploy/trigger_instabox.py                 # wake + render 1 video
  python deploy/trigger_instabox.py --drain --max-videos 2
  python deploy/trigger_instabox.py --status        # cek log progres terakhir
  ```
- **Dari HP/Browser lewat GitHub Actions (gratis, 1 klik `Run workflow`):**
  1. Push repo ini ke GitHub (pastikan `.env` tidak ikut ter-push — sudah masuk `.gitignore`).
  2. Tambahkan **Repository Secrets**: `INSTABOX_API_KEY` (`ibk_...`) dan `INSTABOX_MACHINE_ID` (`m_...`).
  3. Buka tab **Actions → InstaBox Remotion Video Generator → Run workflow** kapan saja (pilih `mode`: `single` atau `drain`, `action`: `trigger` atau `status`).
  4. Jadwal otomatis di [`.github/workflows/daily-instabox.yml`](.github/workflows/daily-instabox.yml) default berjalan jam `05:00 WIB`, dan dapat diubah (mis. tiap 6 jam `0 4,10,16,22 * * *`).

> **Butuh server benar-benar menyala 24/7 nonstop?** Gunakan paket non-suspend resmi atau VPS reguler 24/7 dengan jalur Docker (`deploy/setup_vps.sh`) di atas.

---

## Catatan Lisensi & Biaya
- Semua dependensi pipeline (`Piper`, `faster-whisper`, `FFmpeg`, `Three.js`) gratis & *open-source*.
- **Remotion** gratis untuk individu, penggunaan non-komersial, dan perusahaan kecil (≤ 3 orang); cek ketentuan resmi lisensi Remotion untuk tim yang lebih besar.
