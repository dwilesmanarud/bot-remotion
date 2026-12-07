#!/usr/bin/env python3
"""
Select the next pending topic from data/topics.json and produce:
  - <run_dir>/episode.json   (validated EpisodeData for DioramaEpisode)
  - <run_dir>/SCRIPT.md      (| # | Beat | Narasi | Gambar | table for words_from_voice.py)
  - <run_dir>/sources.md     (fact citations / links)
  - <run_dir>/meta.json      (safe upload title, description, tags, topic_id)

Supports:
  - LLM_PROVIDER=none          : uses prebuilt episode from topics.json (100% offline, Rp0, 0 API keys)
  - LLM_PROVIDER=gemini        : Google Gemini API free tier via GEMINI_API_KEY (REST urllib, no SDK)
  - LLM_PROVIDER=openai_compat : Groq / OpenRouter / Ollama / any OpenAI-compatible chat completions API
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path

VALID_SETS = {"courtyard", "workshop", "street", "bridge", "hall"}
VALID_LIGHTS = {"day", "golden", "sunset", "night"}
VALID_CAMERAS = {
    "push_in",
    "pull_back",
    "pan_right",
    "pan_left",
    "rise_reveal",
    "macro_close",
    "arc_right",
    "arc_left",
}
VALID_HERO_PROPS = {
    "none",
    "board",
    "crate",
    "workbench",
    "bell",
    "chest",
    "blueprint_table",
    "signpost",
    "barrel_stack",
    "scale_stand",
    "bridge_model",
    "lectern",
}
VALID_ARMS = {"none", "hug", "point", "chest", "hips", "fold", "up", "fist", "reach", "shrug"}
VALID_EXPRS = {
    "neutral", "stern", "grin", "laugh", "whistle", "nervous", "shock", "relief",
    "relief_open", "dazed", "pained", "smile", "smile_closed", "sly", "suspicious",
    "sad", "angry", "slygrin", "biggrin", "wink", "aha", "skeptic", "determined",
    "sheepish", "awe", "disgust", "fake_smile", "smug", "bored", "confused", "fear",
    "terror", "cry", "furious", "joy", "idea", "deadpan", "awkward", "unamused",
    "annoyed", "smirk", "worried", "sleepy", "plotting", "alarmed", "puzzled",
    "delighted", "cringe", "overwhelmed", "gloom", "thinking", "unbothered", "cool",
    "pout", "yell", "smug_content", "rage", "content", "unimpressed",
}
VALID_HAND_PROPS = {
    None, "icecream", "shako", "letter", "scroll", "pouch", "brick", "cup", "card",
    "box", "magnifier", "parcel", "gem", "plum", "calculator", "phone", "receipt",
    "camera", "mic", "bundle", "spoon", "lantern", "newspaper", "sausage", "flatcap",
    "mirror", "emerald", "stethoscope", "pocketwatch", "hose", "valve", "valve2", "drill",
}
VALID_SFX = {"none", "pop", "whoosh", "chime", "thud", "ding", "footsteps"}
VALID_MOODS = {"curious", "playful", "tense", "warm"}
VALID_FABRICS = {"plain", "quilt", "studs"}


def safe_filename(title: str, max_len: int = 70) -> str:
    cleaned = re.sub(r'[\\/:*?"<>|]+', "", title).strip().rstrip(". ")
    cleaned = re.sub(r"\s+", " ", cleaned)
    return (cleaned[:max_len].rstrip(". ") or "Diorama Short")


def slugify(text: str) -> str:
    s = re.sub(r"[^a-zA-Z0-9]+", "-", text.lower()).strip("-")
    return s[:48] or "episode"


def sanitize_hex(val: object, default: str) -> str:
    if isinstance(val, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", val.strip()):
        return val.strip()
    return default


def clamp(v: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, float(v)))


def build_llm_prompt(topic: str, lang: str) -> str:
    lang_label = "Bahasa Indonesia" if lang == "id" else "English"
    return f"""Write an original, engaging 40-55 second vertical 3D diorama cartoon short script in {lang_label} about:
"{topic}"

Rules:
- 5 or 6 scenes (beats), total narration 100-165 words, one steady flowing narrative voice.
- Write years and numbers as natural spoken words (e.g. "delapan belas enam belas" / "nineteen oh three") for crisp TTS pronunciation.
- Base all historical/scientific claims on real facts and list sources.
- Return STRICT JSON ONLY (no markdown fences, no commentary) matching this exact structure:
{{
  "slug": "short-kebab-slug",
  "title": "Hooky Title Under 65 Chars",
  "language": "{lang}",
  "mood": "curious|playful|tense|warm",
  "summary": "1-2 sentence video description",
  "tags": ["shorts", "history", "science", "animation"],
  "sources": [{{"label": "Source name", "url": "https://..."}}],
  "cast": [
    {{
      "id": "lead",
      "name": "Character Name",
      "seed": 11,
      "fabric": "quilt|studs|plain",
      "scale": 0.96,
      "outfit": {{
        "jacket": "#2c4b7c",
        "pants": "#2e313d",
        "boots": "#241726",
        "belt": null,
        "glasses": false,
        "bowtie": "#b8383f",
        "build": "adult|stout|kid|tall"
      }}
    }}
  ],
  "scenes": [
    {{
      "beat": 1,
      "label": "hook",
      "narration": "Spoken narration sentence for this beat.",
      "visualNote": "Short description of the action.",
      "set": "courtyard|workshop|street|bridge|hall",
      "light": "day|golden|sunset|night",
      "camera": "push_in|pull_back|pan_right|pan_left|rise_reveal|macro_close|arc_right|arc_left",
      "focusTarget": "lead|center|prop",
      "dof": 12,
      "sfx": "none|pop|whoosh|chime|thud|ding|footsteps",
      "heroProp": {{"kind": "none|board|crate|workbench|bell|chest|blueprint_table|signpost|barrel_stack|scale_stand|bridge_model|lectern", "x": 0.2, "z": -1.0, "yaw": 0.1, "scale": 0.85, "accentColor": "#b8383f"}},
      "actors": [
        {{
          "id": "lead",
          "x": -0.7,
          "z": 0.45,
          "facing": 1,
          "mode": "stand|stroll|march|sit",
          "expr": "neutral|worried|confused|skeptic|thinking|idea|aha|shock|awe|determined|delighted|smug|smug_content|grin|joy|relief|stern|alarmed|annoyed|awkward|sheepish|deadpan",
          "arm": "none|point|chest|hips|fold|up|fist|reach|shrug",
          "prop": null,
          "lean": 0,
          "speaking": true
        }}
      ]
    }}
  ]
}}
Allowed actor props: letter, scroll, pouch, brick, cup, card, box, magnifier, parcel, gem, calculator, phone, receipt, camera, mic, lantern, newspaper, mirror, stethoscope, pocketwatch, drill, or null.
Keep actor x between -1.6 and 1.3 and z between -0.4 and 0.9 so every character stays inside the YouTube Shorts safe zone. Max 3 cast members."""


def extract_json_block(raw: str) -> dict:
    raw = raw.strip()
    if raw.startswith("```"):
        raw = re.sub(r"^```[a-zA-Z]*\s*", "", raw)
        raw = re.sub(r"\s*```$", "", raw)
    start = raw.find("{")
    end = raw.rfind("}")
    if start < 0 or end <= start:
        raise ValueError("LLM response did not contain a JSON object")
    return json.loads(raw[start : end + 1])


def call_gemini(prompt: str) -> dict:
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY is not set")
    model = os.environ.get("GEMINI_MODEL", "gemini-2.5-flash").strip()
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
    payload = {
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {"temperature": 0.7, "responseMimeType": "application/json"},
    }
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=90) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    text = data["candidates"][0]["content"]["parts"][0]["text"]
    return extract_json_block(text)


def call_openai_compat(prompt: str) -> dict:
    base_url = os.environ.get("LLM_BASE_URL", "https://api.groq.com/openai/v1").rstrip("/")
    api_key = os.environ.get("LLM_API_KEY", "").strip()
    model = os.environ.get("LLM_MODEL", "llama-3.3-70b-versatile").strip()
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    payload = {
        "model": model,
        "temperature": 0.7,
        "messages": [
            {"role": "system", "content": "You output only valid JSON objects for 3D animated shorts."},
            {"role": "user", "content": prompt},
        ],
    }
    req = urllib.request.Request(
        f"{base_url}/chat/completions",
        data=json.dumps(payload).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=90) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    text = data["choices"][0]["message"]["content"]
    return extract_json_block(text)


def validate_episode(raw: dict, fallback_lang: str) -> dict:
    lang = "en" if str(raw.get("language", fallback_lang)).lower().startswith("en") else "id"
    title = safe_filename(str(raw.get("title") or "Diorama Story"), 68)
    slug = slugify(str(raw.get("slug") or title))
    mood = raw.get("mood") if raw.get("mood") in VALID_MOODS else "curious"

    raw_cast = raw.get("cast") or []
    cast = []
    seen_ids = set()
    for idx, c in enumerate(raw_cast[:4]):
        cid = slugify(str(c.get("id") or f"char{idx+1}")).replace("-", "_")
        if cid in seen_ids:
            cid = f"{cid}_{idx}"
        seen_ids.add(cid)
        o = c.get("outfit") or {}
        outfit = {
            "jacket": sanitize_hex(o.get("jacket"), "#2c4b7c" if idx == 0 else "#b44a5c"),
            "pants": sanitize_hex(o.get("pants"), "#303440"),
            "boots": sanitize_hex(o.get("boots"), "#241726"),
            "belt": sanitize_hex(o["belt"], "#241726") if isinstance(o.get("belt"), str) else None,
            "build": o.get("build") if o.get("build") in {"adult", "stout", "kid", "tall"} else "adult",
        }
        for hex_key in ("buttons", "bowtie", "tie", "scarf", "moustache", "beard", "bigBeard", "cap", "plume", "hair", "band", "hbelt", "skirt", "skirtTrim"):
            if isinstance(o.get(hex_key), str) and re.fullmatch(r"#[0-9a-fA-F]{6}", o[hex_key]):
                outfit[hex_key] = o[hex_key]
        if isinstance(o.get("hat"), str) and o["hat"] in {"cap", "shako", "shako_tall", "dome", "mop", "police", "hijab", "blangkon", "hair", "helm"}:
            outfit["hat"] = o["hat"]
        for bool_key in ("glasses", "monocle", "pearls", "watch"):
            if o.get(bool_key) is True:
                outfit[bool_key] = True
        cast.append({
            "id": cid,
            "name": str(c.get("name") or cid.title())[:32],
            "seed": int(c.get("seed") or (idx * 13 + 7)),
            "fabric": c.get("fabric") if c.get("fabric") in VALID_FABRICS else "plain",
            "scale": round(clamp(c.get("scale", 0.95), 0.78, 1.1), 2),
            "outfit": outfit,
        })

    if not cast:
        cast.append({
            "id": "narrator",
            "name": "Host",
            "seed": 11,
            "fabric": "quilt",
            "scale": 0.96,
            "outfit": {"jacket": "#2c4b7c", "pants": "#2e313d", "boots": "#241726", "belt": None, "build": "adult"},
        })
    cast_ids = [c["id"] for c in cast]

    raw_scenes = raw.get("scenes") or []
    if not raw_scenes:
        raise ValueError("Episode has zero scenes")

    scenes = []
    for idx, s in enumerate(raw_scenes[:10]):
        narr = re.sub(r"\s+", " ", str(s.get("narration") or "")).strip()
        if not narr:
            continue
        hp = s.get("heroProp")
        clean_hp = None
        if isinstance(hp, dict) and hp.get("kind") in VALID_HERO_PROPS and hp.get("kind") != "none":
            clean_hp = {
                "kind": hp["kind"],
                "x": round(clamp(hp.get("x", 0.1), -2.2, 2.0), 2),
                "z": round(clamp(hp.get("z", -1.0), -2.5, 0.8), 2),
                "yaw": round(clamp(hp.get("yaw", 0.0), -3.14, 3.14), 2),
                "scale": round(clamp(hp.get("scale", 0.86), 0.55, 1.25), 2),
            }
            if hp.get("accentColor"):
                clean_hp["accentColor"] = sanitize_hex(hp["accentColor"], "#b8383f")

        actors = []
        for a_idx, a in enumerate((s.get("actors") or [])[:3]):
            aid = str(a.get("id") or cast_ids[a_idx % len(cast_ids)])
            if aid not in cast_ids:
                aid = cast_ids[a_idx % len(cast_ids)]
            prop = a.get("prop") if a.get("prop") in VALID_HAND_PROPS else None
            expr = a.get("expr") if a.get("expr") in VALID_EXPRS else "neutral"
            actor_obj = {
                "id": aid,
                "x": round(clamp(a.get("x", -0.65 if a_idx == 0 else 0.75), -1.8, 1.5), 2),
                "z": round(clamp(a.get("z", 0.4), -0.6, 1.0), 2),
                "facing": -1 if a.get("facing") == -1 else (0 if a.get("facing") == 0 else 1),
                "mode": a.get("mode") if a.get("mode") in {"stand", "stroll", "march", "sit"} else "stand",
                "expr": expr,
                "arm": a.get("arm") if a.get("arm") in VALID_ARMS else "none",
                "prop": prop,
                "lean": round(clamp(a.get("lean", 0), -18, 18), 1),
                "crouch": round(clamp(a.get("crouch", 0), 0, 0.9), 2),
                "speaking": bool(a.get("speaking", a_idx == 0)),
            }
            if isinstance(a.get("enterFrom"), list) and len(a["enterFrom"]) == 2:
                actor_obj["enterFrom"] = [
                    round(clamp(a["enterFrom"][0], -3.6, 3.6), 2),
                    round(clamp(a["enterFrom"][1], -1.0, 2.0), 2),
                ]
                actor_obj["enterEnd"] = round(clamp(a.get("enterEnd", 0.3), 0.12, 0.75), 2)
            if isinstance(a.get("exprSeq"), list):
                seq = [
                    {"at": round(clamp(k.get("at", 0), 0, 0.95), 2), "expr": k["expr"]}
                    for k in a["exprSeq"]
                    if isinstance(k, dict) and k.get("expr") in VALID_EXPRS
                ]
                if seq:
                    actor_obj["exprSeq"] = seq
            actors.append(actor_obj)

        if not actors:
            actors.append({
                "id": cast_ids[0],
                "x": -0.25,
                "z": 0.45,
                "facing": 1,
                "mode": "stand",
                "expr": "neutral",
                "arm": "none",
                "prop": None,
                "speaking": True,
            })

        focus = str(s.get("focusTarget") or "center")
        if focus not in {"center", "prop"} and focus not in cast_ids:
            focus = "center"

        scene_obj = {
            "beat": idx + 1,
            "label": str(s.get("label") or f"beat{idx+1}")[:24],
            "narration": narr,
            "visualNote": str(s.get("visualNote") or "")[:160],
            "set": s.get("set") if s.get("set") in VALID_SETS else "courtyard",
            "light": s.get("light") if s.get("light") in VALID_LIGHTS else "golden",
            "camera": s.get("camera") if s.get("camera") in VALID_CAMERAS else "push_in",
            "focusTarget": focus,
            "dof": round(clamp(s.get("dof", 12), 0, 22), 1),
            "sfx": s.get("sfx") if s.get("sfx") in VALID_SFX else "none",
            "actors": actors,
        }
        if clean_hp:
            scene_obj["heroProp"] = clean_hp
        scenes.append(scene_obj)

    return {
        "slug": slug,
        "title": title,
        "language": lang,
        "fps": 30,
        "mood": mood,
        "summary": str(raw.get("summary") or "")[:400],
        "tags": [re.sub(r"[^a-zA-Z0-9_]", "", str(t)) for t in (raw.get("tags") or ["shorts", "animasi3d"])[:12]],
        "sources": raw.get("sources") if isinstance(raw.get("sources"), list) else [],
        "cast": cast,
        "scenes": scenes,
        "words": raw.get("words") if isinstance(raw.get("words"), list) else [],
    }


def write_script_md(ep: dict, path: Path) -> None:
    lang_line = "Bahasa: Indonesia" if ep["language"] == "id" else "Language: English"
    lines = [
        f"# {ep['title']}",
        "",
        f"- {lang_line}",
        f"- Mood: {ep['mood']}",
        f"- Slug: {ep['slug']}",
        "",
        "| # | Beat | Narasi | Gambar |",
        "|---|---|---|---|",
    ]
    for sc in ep["scenes"]:
        narr = sc["narration"].replace("|", "-")
        vis = (sc.get("visualNote") or f"{sc['set']} ({sc['light']}, {sc['camera']})").replace("|", "-")
        lines.append(f"| {sc['beat']} | {sc['label']} | {narr} | {vis} |")
    lines.append("")
    path.write_text("\n".join(lines), encoding="utf-8")


def write_sources_md(ep: dict, path: Path) -> None:
    lines = [f"# Sources — {ep['title']}", ""]
    sources = ep.get("sources") or []
    if not sources:
        lines.append("- (No external sources recorded; review facts before public upload.)")
    else:
        for s in sources:
            if isinstance(s, dict):
                label = s.get("label", "Reference")
                url = s.get("url")
                note = s.get("note")
                if url:
                    lines.append(f"- [{label}]({url})" + (f" — {note}" if note else ""))
                else:
                    lines.append(f"- {label}" + (f" — {note}" if note else ""))
            else:
                lines.append(f"- {s}")
    lines.append("")
    path.write_text("\n".join(lines), encoding="utf-8")


def resolve_provider() -> str:
    raw = os.environ.get("LLM_PROVIDER", "auto").strip().lower()
    if raw in {"", "auto"}:
        if os.environ.get("GEMINI_API_KEY", "").strip():
            return "gemini"
        if os.environ.get("LLM_API_KEY", "").strip():
            return "openai_compat"
        return "none"
    return raw


def build_auto_topic_prompt(avoid_list: list[str], lang: str) -> str:
    avoid_text = "\n".join(f"- {t}" for t in avoid_list[-40:]) if avoid_list else "- (none yet)"
    base = build_llm_prompt(
        "PICK ONE surprising, real, verifiable historical invention, scientific accident, "
        "or clever engineering quirk (weird choice that turned out right / accidental breakthrough) "
        "that is NOT related to any previously covered topic below.",
        lang,
    )
    return f"{base}\n\nDO NOT repeat or overlap with these already-used topics/titles:\n{avoid_text}"


def call_llm(provider: str, prompt: str) -> dict:
    return call_gemini(prompt) if provider == "gemini" else call_openai_compat(prompt)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--topics", default="data/topics.json")
    ap.add_argument("--topic-id", default="", help="Pick specific topic id (even if already done)")
    ap.add_argument("--topic", default="", help="Ad-hoc custom topic text generated directly via LLM")
    ap.add_argument("--lang", default="", help="Override language (id or en) for custom/auto topics")
    ap.add_argument("--auto-topic", action="store_true", help="Let LLM invent a fresh non-repeating topic when queue is empty")
    ap.add_argument("--force-llm", action="store_true", help="Call LLM even if topic has a prebuilt episode")
    ap.add_argument("--run-dir", required=True)
    ap.add_argument("--recycle", action="store_true", help="Loop back to oldest done item when queue is empty")
    ap.add_argument("--dry-mark", action="store_true", help="Do not mutate topics.json status")
    args = ap.parse_args()

    topics_path = Path(args.topics)
    run_dir = Path(args.run_dir)
    run_dir.mkdir(parents=True, exist_ok=True)

    queue = json.loads(topics_path.read_text(encoding="utf-8")) if topics_path.exists() else {"version": 1, "items": []}
    items = queue.setdefault("items", [])

    provider = resolve_provider()
    allow_fallback = os.environ.get("LLM_FALLBACK", "1") == "1"
    force_llm = args.force_llm or os.environ.get("FORCE_LLM", "0") == "1"
    auto_topic = args.auto_topic or os.environ.get("AUTO_TOPIC", "0") == "1"
    default_lang = (args.lang or os.environ.get("DEFAULT_LANG", "id")).strip().lower()
    if default_lang not in {"id", "en"}:
        default_lang = "id"

    chosen = None
    is_new_item = False
    raw_ep = None
    source_mode = "prebuilt"

    custom_text = args.topic.strip()
    if custom_text:
        if provider not in {"gemini", "openai_compat"}:
            raise RuntimeError(
                "Custom --topic requires GEMINI_API_KEY (or LLM_API_KEY). "
                "Add GEMINI_API_KEY in GitHub Secrets first."
            )
        lang = default_lang
        print(f"[generate_episode] Calling LLM provider={provider} for custom topic ({lang})...")
        raw_ep = call_llm(provider, build_llm_prompt(custom_text, lang))
        source_mode = f"llm:{provider}:custom"
        stamp = dt.datetime.now().strftime("%Y%m%d-%H%M")
        chosen = {
            "id": f"custom-{stamp}-{slugify(custom_text)[:24]}",
            "status": "pending",
            "language": lang,
            "topic": custom_text,
        }
        is_new_item = True
    elif args.topic_id:
        for it in items:
            if it.get("id") == args.topic_id:
                chosen = it
                break
        if chosen is None:
            print(f"ERROR: topic id '{args.topic_id}' not found.", file=sys.stderr)
            return 1
        lang = chosen.get("language") or default_lang
    else:
        for it in items:
            if it.get("status", "pending") == "pending":
                # If offline (no API key), prefer items with prebuilt scripts so an API-only item doesn't block prebuilt ones
                if provider == "none" and not it.get("prebuilt"):
                    continue
                chosen = it
                break
        if chosen is None and auto_topic and provider in {"gemini", "openai_compat"}:
            lang = default_lang
            avoid = []
            for it in items:
                if it.get("topic"):
                    avoid.append(str(it["topic"]))
                pb_title = (it.get("prebuilt") or {}).get("title")
                if pb_title:
                    avoid.append(str(pb_title))
                if it.get("generated_title"):
                    avoid.append(str(it["generated_title"]))
            print(f"[generate_episode] Queue empty -> auto-generating fresh unique topic via {provider} ({lang})...")
            raw_ep = call_llm(provider, build_auto_topic_prompt(avoid, lang))
            source_mode = f"llm:{provider}:auto"
            stamp = dt.datetime.now().strftime("%Y%m%d-%H%M")
            gen_title = str(raw_ep.get("title") or "Auto Story")
            chosen = {
                "id": f"auto-{stamp}-{slugify(gen_title)[:24]}",
                "status": "pending",
                "language": lang,
                "topic": str(raw_ep.get("summary") or gen_title)[:220],
                "generated_title": gen_title,
            }
            is_new_item = True
        elif chosen is None and (args.recycle or os.environ.get("RECYCLE_TOPICS", "0") == "1"):
            for it in items:
                if provider != "none" or it.get("prebuilt"):
                    it["status"] = "pending"
            chosen = next((it for it in items if it.get("status") == "pending"), None)
            lang = (chosen or {}).get("language") or default_lang
        elif chosen is not None:
            lang = chosen.get("language") or default_lang

        if chosen is None:
            print("NO_PENDING_TOPICS: all topics in data/topics.json are already done (add GEMINI_API_KEY for AUTO_TOPIC).")
            return 2

    if raw_ep is None and provider in {"gemini", "openai_compat"} and (not chosen.get("prebuilt") or force_llm):
        prompt = build_llm_prompt(chosen["topic"], lang)
        try:
            print(f"[generate_episode] Calling LLM provider={provider} for topic={chosen['id']}...")
            raw_ep = call_llm(provider, prompt)
            source_mode = f"llm:{provider}"
        except (urllib.error.URLError, RuntimeError, KeyError, ValueError, json.JSONDecodeError) as exc:
            print(f"[generate_episode] WARN: LLM call failed ({exc}).", file=sys.stderr)
            if not allow_fallback or not chosen.get("prebuilt"):
                raise

    if raw_ep is None:
        if chosen.get("prebuilt"):
            raw_ep = chosen["prebuilt"]
            source_mode = "prebuilt"
        else:
            raise RuntimeError(
                f"Topic '{chosen['id']}' has no 'prebuilt' data and LLM_PROVIDER resolved to '{provider}'. "
                "Add GEMINI_API_KEY (or LLM_API_KEY) in GitHub Secrets / .env."
            )

    ep = validate_episode(raw_ep, lang)
    (run_dir / "episode.json").write_text(json.dumps(ep, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    write_script_md(ep, run_dir / "SCRIPT.md")
    write_sources_md(ep, run_dir / "sources.md")

    hashtags = " ".join(f"#{t}" for t in ep["tags"] if t)
    meta = {
        "topic_id": chosen["id"],
        "slug": ep["slug"],
        "title": ep["title"],
        "filename": f"{safe_filename(ep['title'])}.mp4",
        "language": ep["language"],
        "mood": ep["mood"],
        "source_mode": source_mode,
        "summary": ep["summary"],
        "tags": ep["tags"],
        "description": f"{ep['summary']}\n\n{hashtags}".strip(),
        "word_count": sum(len(s["narration"].split()) for s in ep["scenes"]),
        "scene_count": len(ep["scenes"]),
    }
    (run_dir / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    if not args.dry_mark:
        chosen["status"] = "processing"
        if source_mode.startswith("llm:"):
            chosen["generated_title"] = ep["title"]
        if is_new_item:
            items.append(chosen)
        topics_path.write_text(json.dumps(queue, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print(f"[generate_episode] Ready: {ep['title']} ({meta['scene_count']} scenes, {meta['word_count']} words, mode={source_mode})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
