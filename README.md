# Family Wiki

A private place for the family to add what they know about each other, read about anyone (living or not), and talk about them. See [docs/spec.md](docs/spec.md) for the full v1 spec and build status.

Built on [Payload CMS](https://payloadcms.com) inside Next.js, on Cloudflare Workers with D1 and R2 (from Payload's `with-cloudflare-d1` template).

## What's in it

- **People and the tree**: relationships including remarriage, adoption and placeholders; relationship labels in English, Tamil, Telugu and Hindi; an interactive tree at `/tree`.
- **Photos**: bulk upload (many photos or a whole folder) with thumbnails made in the browser, a fast keyboard-driven tagging screen (who's in it, caption, rough date, place), a *Photos* tab per person and a site-wide `/photos` with a lightbox and "Set as profile photo".
- **Content**: a shared article per person, news and memories with photos, voice notes, video and PDFs (files too big for the form upload straight to R2 in parts, up to 2 GB each), filed "on behalf of" someone; comments and a discussion thread per person.
- **What's missing** at `/missing`: for admins, a to-do list of gaps (dates, photos, articles, parents, who-is-older questions for kinship words) and doubtful records (likely duplicates, impossible dates) across the family or one branch; members see a lighter *Help fill in* list for their close family.
- **Moderation**: everything except discussion waits in the admin review queue (`/admin/review`); members never write to the database directly.
- **Sign-in**: Google, by invitation (an admin adds the email); uninvited sign-ins become access requests.
- **Seeding**: spreadsheet import at `/admin/import` (templates in `public/templates/`), and **Tell the wiki** at `/tell` (admins): paste notes or WhatsApp messages, add a scanned document or pick a voice note, and Claude proposes people, relationships, facts and stories to review, apply and undo as one change set.
- **Phones**: installable app; on Android, share from WhatsApp straight into "Add a memory".
- **Search** at `/search`; Claude reads scanned documents and photos when `ANTHROPIC_API_KEY` is set.
- **Transcripts**: voice notes and short videos are transcribed by Workers AI Whisper and tidied by Claude, in the language spoken (see below). Readers see them under the player; search covers them.

## Local development

Requires Node 24 (`.nvmrc`) and pnpm.

```bash
nvm use
corepack enable pnpm
pnpm install
cp .env.example .env            # then set PAYLOAD_SECRET=$(openssl rand -hex 32)
pnpm payload migrate            # create the local D1 schema
pnpm seed                       # sample family + dev accounts
pnpm dev
```

Open http://localhost:3000 and sign in as `admin@family.local` / `family` (admin, Arjun) or `member@family.local` / `member` (member, Priya). Dev only. The admin panel is at `/admin`.

Optional in `.env`: `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` for Google sign-in (redirect URI `${SERVER_URL}/api/users/oauth/google/callback`), `ANTHROPIC_API_KEY` for reading documents and photos, tidying transcripts and Tell the wiki (`TELL_WIKI_FIXTURE=1` instead makes Tell the wiki answer with a built-in sample, in development only), `CLOUDFLARE_ACCOUNT_ID` / `CLOUDFLARE_AI_API_TOKEN` for transcription, `CRON_SECRET` for the nightly cleanup of unfiled uploads (a Worker secret in production; the cron runs from `custom-worker.ts`), and `DISPLAY_TIMEZONE` (default `Asia/Kolkata`).

**Before deploying**, set `BOOTSTRAP_ADMIN_EMAIL` to your Google email: it's the only account ever made admin automatically (being the first to sign in is not enough). The live site is Google sign-in only: password sign-in is refused in production unless you set `ALLOW_PASSWORD_LOGIN=true` (for example before Google sign-in is configured).

Local D1 and R2 live in `.wrangler/state`. Delete `.wrangler/state/v3` to start over.

## Voice-note transcription

New audio and video uploads (up to 10 MB: WhatsApp voice notes, short clips) are sent to `@cf/openai/whisper-large-v3-turbo` in the background. Whisper's text is saved as the Media item's `transcript`; then, if `ANTHROPIC_API_KEY` is set, Claude fixes punctuation, paragraphs and misheard names (using the people's names, nicknames and kinship words) into `transcriptClean`, without translating. Both are editable in the admin panel. It's off until one of these is set:

- **Deployed Worker:** add a Workers AI binding to `wrangler.jsonc`, then run `pnpm generate:types:cloudflare`:

  ```jsonc
  "ai": { "binding": "AI", "remote": true },
  ```

  `pnpm dev` never uses the binding (it has no Worker request context, and dev bindings are loaded with `remoteBindings: false`), so this doesn't make local dev call Cloudflare. `remote: true` only silences wrangler's "always remote" warning.
- **Local dev, or a Worker without the binding:** set `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_AI_API_TOKEN` (a token with Workers AI Read and Edit) to use the REST API. On a Worker, set them with `wrangler secret put`.

Usage counts against Workers AI's free 10,000 neurons a day (about 200 minutes of audio at Whisper turbo's 46.63 neurons a minute); beyond that it needs Workers Paid.

## Tests

```bash
pnpm test:unit   # kinship engine, import, migrations guard, etc. (fast, no server)
pnpm test:e2e    # browser tests against `pnpm dev`; refuse to run unless the dev seed is loaded
E2E_BASE_URL=http://localhost:3100 pnpm test:e2e   # against a dev server on another port (PORT=3100 pnpm dev)
```

The Tell the wiki e2e test needs the dev server started with `TELL_WIKI_FIXTURE=1` (Playwright's own server sets it); otherwise it's skipped.

## Schema changes — read this

D1 can't turn foreign keys off, so a migration that rebuilds a table (drizzle's `__new_x` pattern) silently nulls every relationship pointing at it. Automatic schema push is therefore **off**, even in dev. After changing a collection:

```bash
echo n | pnpm payload migrate:create <name>   # `echo n` skips a prompt when nothing changed
pnpm payload migrate
```

`pnpm test:unit` fails if a new migration rebuilds a table. Prefer additive changes (new nullable fields); see docs/spec.md §11.

## Where things are

| Path | What |
|---|---|
| `src/lib/family/` | Family graph, fuzzy dates, neutral-view filter, chart adapter, loading |
| `src/lib/family/kinship/` | Kinship engine: path finding with loops, descriptors, term tables |
| `src/lib/moderation.ts` | Drafts, review queue, change sets, claims |
| `src/lib/import/`, `src/lib/tell/` | Spreadsheet import; Tell the wiki (Claude's proposal, review → plan, apply and undo) |
| `src/lib/photos.ts`, `src/app/(frontend)/photos/` | Tagged photos (entries of type `photo`): thumbnails, saving, who sees what; upload, tagging and gallery pages |
| `src/lib/uploadRules.ts`, `src/lib/directUpload.ts` | Which files go with the form and which straight to R2; the multipart upload behind `/uploads/*` |
| `src/collections/`, `src/globals/` | Payload schema |
| `src/app/(frontend)/` | Member-facing pages and server actions |
| `src/components/admin/` | Review queue and import screens in the admin panel |
| `src/seed/` | Sample family used by tests and the dev seed |

Note: `next build` runs in production mode and uses the **remote** D1 binding (`"remote": true` in `wrangler.jsonc`), so building needs a real D1 database and a logged-in wrangler.
