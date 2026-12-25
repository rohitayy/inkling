# Inkling

A private AI journal that talks back, captures your tasks, and learns what helps you. Built as a calm, mobile-first web app (PWA) with zero personal credentials baked in.

## What it does

- **Open and write**: Opens on an empty box ("Write anything."). One-tap mood check-in, personalized follow-up prompts, live voice recording bar (`● MM:SS` timer, waveform, and 1-tap voice send), read-aloud `Listen` playback on replies, and photo / handwritten page scanning. Light by default, dark or auto in Settings.
- **It talks back, and gives you something**: Reflects what matters, then offers a concrete next step, a recommendation, or a link to an earlier entry. Never asks two questions in a row, detects weekly rumination loops, refuses reassurance spirals, and shifts to a settling tone late at night. Tapping **Done** returns Home immediately while your recap, tasks, and suggestions stream in live.
- **Smart task detection & follow-through**:
  - Automatically extracts committed tasks (with due dates, times, repeats, and priority focus) and checks off existing tasks when you write that you completed them.
  - Late at night (after 10 PM), detected tasks are offered as one-tap opt-in steps instead of cluttering your list at bedtime.
  - Click `from your journal ↗` on any task to jump back to the entry where you committed to it.
  - Pin up to 3 **Focus** tasks (from Tasks or straight from your entry recap), defer with one tap, export `.ics` calendar reminders, or tap `⚡` on any open task to **break it into a 5-minute first step** or **untangle why you're stuck**.
- **Suggestions & Memory**: Up to three recommendations per entry (one <10-min `Try` activity + up to two videos, podcasts, or books) with thumbs up/down taste learning, decoupled Gemini Search grounding for verified links, one-tap "+ Task", and segmented **Memory** tabs (**Facts**, **Saved**, **Taste**).
- **Feel-better tools (offline, no AI)**: Park a worry (with prediction reality-check tally + optional daily worry time), Check a thought, Breathe (1-minute 4–6 orb), Ground (5-4-3-2-1).
- **Guided entries & custom templates**: Time-of-day ordered Morning, Evening, Gratitude, Untangle, and Week review guides, plus create your own reusable guides.
- **Insights & Calendar**: Monthly mood calendar, 30-day mood chart, clickable topics & feelings bars, interactive topic/feeling/person connection map, worry tally, and a grounded 30-day AI review.
- **Ask your journal**: Semantic search (with `gemini-embedding-2`) + keyword retrieval to question your own history (*"What keeps draining me?"*).
- **Gemini 4-native & multi-provider**: First-class **Google Gemini 4** support with 1-step key setup and one-tap preset combos (**Free-Tier Friendly** `Gemini 4 Hydrogen` + `3.5 Flash-Lite`, **Helium + Carbon**, and **Neon + Carbon**), native `thinkingLevel` routing, Structured JSON Outputs, decoupled Search grounding for recommendation links, native audio transcription, vision scan, and live token/cost estimate — alongside OpenAI, Anthropic, OpenRouter, Groq, Mistral, DeepSeek, Ollama, and custom endpoints. Bring your own API key — kept strictly in your browser's `localStorage`, never exported or synced.

## Three ways to run the same codebase

1. **Private Google Cloud deployment (recommended for phone + desktop)**:
   - Deploy to **Google Cloud Run** (free Starter Tier) with **Firebase Authentication** (Google Sign-In) and **Firestore** for private per-user cloud sync.
   - Set `ALLOWED_EMAILS=you@example.com` as a Cloud Run environment variable to lock the instance strictly to your own Google account.
   - Open the HTTPS URL on your phone and tap **Share → Add to Home Screen** to install it as a PWA.
2. **Standalone / Static (zero backend)**:
   - Open `index.html` directly in a browser or host statically on GitHub Pages / Cloudflare Pages / Netlify.
   - Data stays locally in your browser (IndexedDB), with JSON / Markdown / CSV export and optional Supabase sync.
3. **As a Claude Artifact (dual-mode intact)**:
   - Publish `index.html` as a Claude artifact declaring `sample`, `db`, `user`, `dictation`, `downloads`, and `ui`. The page auto-detects Claude, hides API key and sync settings, and stores records privately under the viewer's Claude account.

## Self-hosting on Google Cloud (clean setup)

No personal credentials or project IDs are stored in this repository.

1. Copy `.env.example` to `.env` if running locally, or pass environment variables on Cloud Run:
   - `ALLOWED_EMAILS` *(optional)*: Comma-separated Google email(s) allowed to unlock the journal.
2. Provide your Firebase Web SDK config in either:
   - `firebase-applet-config.json` (gitignored, containing `apiKey`, `authDomain`, `projectId`, `appId`, `firestoreDatabaseId`), or
   - the `FIREBASE_CONFIG_JSON` environment variable.
3. Install dependencies and build the browser Firebase bridge:
   ```bash
   bun install   # or npm install
   bun run build
   ```
4. Deploy `firestore.rules` to your Firestore database, then deploy to Cloud Run and authorize your Cloud Run URL in Firebase Auth.
5. Open your live URL, sign in with Google, go to **Settings**, paste your **Gemini API key** (from Google AI Studio), choose your models, and tap **Test connection**.

## Local tests

```bash
node tests/run.js index.html
node tests/edge.js index.html
```
*(Requires Playwright.)*

## Not a medical service

Inkling is a journal. It does not diagnose or treat anything. The worry, thought-check, grounding, and breathing tools borrow widely used self-help techniques; they are not therapy.

MIT License.
