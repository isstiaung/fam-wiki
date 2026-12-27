# Family Wiki

A private place for the family to add what they know about each other, read about anyone (living or not), and talk about them. See [docs/spec.md](docs/spec.md) for the full v1 spec and build status.

Built on [Payload CMS](https://payloadcms.com) inside Next.js, on Cloudflare Workers with D1 and R2 (from Payload's `with-cloudflare-d1` template).

https://github.com/user-attachments/assets/c2ad2dc6-bb1d-410e-8bac-a87e42b057b2

*A 53-second walk through the wiki with a made-up family: a memory added in a grandmother's name, the admin's review queue, the family tree, her relationship word in Tamil, Telugu and Hindi, recent changes, tagging a photo, a question the wiki asks the family, a Talk thread and a page's history. The video has no sound; the captions are on screen.*

## Use it for your own family

The wiki is one site for one family: you run your own copy, and your family's data stays in your own Cloudflare account. Nothing in this repository is anyone's real family; the people in the tests and the sample data are made up.

1. **Try it** with the made-up family: follow [Local development](#local-development) below.
2. **Start your own** on your computer: `pnpm family admin you@gmail.com`, then `pnpm family` (see [Your real family, on this laptop](#your-real-family-on-this-laptop)). Add people by hand, or import a spreadsheet or GEDCOM file at `/admin/import`.
3. **Put it online** when you're ready. You need a Cloudflare account (Workers, a D1 database and an R2 bucket) and a Google OAuth client for sign-in; a Claude API key and Workers AI are optional. Then follow [Move your local data to the live site](#move-your-local-data-to-the-live-site).

The kinship words cover Tamil, Telugu, Hindi and English; admins can override any term for their family. The interface is in English, with every string in `src/messages/` ready for translation.

**Keep your family's data out of git.** Backups (`*.zip`) and `.env` are ignored; the real wiki's data lives outside this folder.

## What's in it

- **People and the tree**: relationships including remarriage, adoption and placeholders; relationship labels in English, Tamil, Telugu and Hindi; an interactive tree at `/tree`.
- **Photos**: bulk upload (many photos or a whole folder) with thumbnails made in the browser, a fast keyboard-driven tagging screen (who's in it, caption, rough date, place), a *Photos* tab per person and a site-wide `/photos` with a lightbox and "Set as profile photo".
- **Content**: a shared article per person, news and memories with photos, voice notes, video and PDFs (files too big for the form upload straight to R2 in parts, up to 2 GB each), filed "on behalf of" someone; comments and a discussion thread per person.
- **What's missing** at `/missing`: for admins, a to-do list of gaps (dates, photos, articles, parents, who-is-older questions for kinship words) and doubtful records (likely duplicates, impossible dates) across the family or one branch; members see a lighter *Help fill in* list for their close family.
- **Merge two people** at `/people/merge` (admins; also from a duplicate on What's missing or *Merge with…* on a person page): compare the two side by side, choose which details to keep, and everything about the copy (relatives, memories, photo tags, article, discussion, accounts) moves to the person who stays. Refused, with the reason, if it would make an impossible tree or bury a change waiting for review; each merge is recorded and can be undone.
- **Moderation**: everything except discussion waits in the admin review queue (`/admin/review`); members never write to the database directly. Admins' own changes from the wiki's forms go live straight away (or to the queue if they tick *Send to the review queue instead*), and *View as a member* in the sidebar shows the wiki the way the family sees it (view-only).
- **Sign-in**: Google, by invitation (an admin adds the email); uninvited sign-ins become access requests.
- **Seeding**: spreadsheet (uploaded CSVs, or straight from a private Google Sheet) or GEDCOM import at `/admin/import` (templates in `public/templates/`); importing the same sheet again updates the people it added, with a preview of every change, and keeps edits made in the wiki since unless you choose the sheet's value, and **Tell the wiki** at `/tell` (admins): paste notes or WhatsApp messages, add a scanned document or pick a voice note, and Claude proposes people, relationships, facts and stories to review, apply and undo as one change set.
- **Backup**: one zip with everything (data, history, pending drafts, files) and restore into an empty site, at `/admin/backup` or from the command line; GEDCOM export for other family tree apps.
- **Phones**: installable app; on Android, share from WhatsApp straight into "Add a memory".
- **Search** at `/search`; Claude reads scanned documents and photos when `ANTHROPIC_API_KEY` is set.
- **Transcripts**: voice notes and short videos are transcribed by Workers AI Whisper and tidied by Claude, in the language spoken (see below). Readers see them under the player; search covers them.

## Local development

Requires Node 24 (`.nvmrc`) and pnpm 10. `corepack enable pnpm` picks the right pnpm version from `package.json`; pnpm 11 can't install this project yet.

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

This is the **test site**: a made-up family that the automated tests add to and delete from, and that gets wiped and reseeded. Never put real family information in it.

### Your real family, on this laptop

Load your real family into a separate wiki with its own database and files, kept in `~/FamilyWiki` (outside the project folder, so nothing here can delete it; set `FAMILY_WIKI_DATA` to keep it somewhere else):

```bash
pnpm family admin you@gmail.com   # once: create your admin account (asks for a password)
pnpm family                       # start it at http://localhost:4000
pnpm family backup family.zip     # a backup zip of it, any time
```

It starts empty, is never seeded (`pnpm seed` refuses its folder, also when `LOCAL_STATE_PATH` points there: `pnpm family` leaves a `.family-wiki` file in it, which is how the seed knows), and the tests refuse to run against it. It can run alongside the test site. Use the same email you'll sign in with on the live site; when you deploy, its backup restores into the live site (below).

Optional in `.env`: `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` for Google sign-in (redirect URI `${SERVER_URL}/api/users/oauth/google/callback`), `ANTHROPIC_API_KEY` for reading documents and photos, tidying transcripts and Tell the wiki (`TELL_WIKI_FIXTURE=1` instead makes Tell the wiki answer with a built-in sample, in development only), `CLOUDFLARE_ACCOUNT_ID` / `CLOUDFLARE_AI_API_TOKEN` for transcription, `GOOGLE_SERVICE_ACCOUNT_EMAIL` / `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` for importing straight from a Google Sheet (below), `CRON_SECRET` for the nightly cleanup of unfiled uploads (a Worker secret in production; the cron runs from `custom-worker.ts`), and `DISPLAY_TIMEZONE` (default `Asia/Kolkata`).

**Before deploying**, set `BOOTSTRAP_ADMIN_EMAIL` to your Google email: it's the only account ever made admin automatically (being the first to sign in is not enough). If you signed in before setting it and are waiting for approval, set it and sign in with Google again. The live site is Google sign-in only: password sign-in is refused in production unless you set `ALLOW_PASSWORD_LOGIN=true` (for example before Google sign-in is configured). Set `SERVER_URL` to the site's `https://` address; the sign-in cookie is https-only on the live site either way.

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

## Importing from a Google Sheet

`/admin/import` can read the family sheet (the template's **People** and optional **Partnerships** tabs, same columns as the CSVs) straight from a private Google Sheet, as a Google Cloud *service account*: a robot Google account the sheet is shared with. Nobody signs in to Google for it, and the sheet stays private. One-time setup:

1. In the [Google Cloud console](https://console.cloud.google.com/), pick or create a project (the one used for Google sign-in is fine).
2. **APIs & Services → Library**, search for **Google Sheets API**, and click **Enable**.
3. **IAM & Admin → Service accounts → Create service account**. Any name (e.g. `family-wiki-sheets`); it needs no roles or user access, so skip those steps. Note its email (`…@<project>.iam.gserviceaccount.com`).
4. Open the service account → **Keys → Add key → Create new key → JSON**. A `.json` file downloads; keep it private and delete it once step 5 is done. (If your organisation blocks key creation, the policy `iam.disableServiceAccountKeyCreation` has to allow it for this project.)
5. Give the wiki the two values from that file:
   - production: `pnpm wrangler secret put GOOGLE_SERVICE_ACCOUNT_EMAIL` and paste `client_email`; then `pnpm wrangler secret put GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` and paste `private_key` (the whole `-----BEGIN PRIVATE KEY-----…-----END PRIVATE KEY-----\n` text; the `\n`s may stay as they are);
   - local: the same two lines in `.env`, the key in double quotes on one line, as it appears in the JSON file.
6. In Google Sheets, **Share** the family sheet with the service account's email as **Viewer** (untick "Notify people"). The import page shows the email to share with.
7. On `/admin/import`, give the sheet a name, paste its link and press **Check Google Sheet**. The link is remembered with the name (Admin → Import sources), so next time it's one click.

Without the two variables the page says Google Sheets isn't set up and offers CSV upload only. If a check fails, the message says why: the sheet isn't shared with the service account (403), the link is wrong or the sheet was deleted (404), the Sheets API isn't enabled, there's no tab called People, or a column problem as with CSVs. To stop the wiki reading the sheet, remove the service account from the sheet's sharing, or delete its key.

## Backup and restore

A backup is one zip: every record as JSON (accounts without passwords or sessions, Tell the wiki submissions included), the version history (which includes changes waiting for review), the kinship terms and every file from R2 with its photo thumbnail. Restoring recreates all of it in an **empty** site (accounts may exist) with new ids, keeping slugs, dates and pending drafts (a restored Tell the wiki submission can still be undone); it refuses a site that already has people, posts or files, and if anything fails it removes what it added. A record that can't be restored (a photo whose file was missing from storage when the backup was made, say) is skipped with a warning naming it; everything else is restored. See docs/spec.md §7a.

**Keep the zip private.** It holds everything, including changes waiting for review and rejected ones, hidden comments, the text of Tell the wiki notes, voice note transcripts, every account's email and private uploads not yet in any post.

- **From the admin panel**: Admin → Backup & restore. The download is made in one request to the server, which can fail for a big library (thousands of photos, or many gigabytes of video): use the command line then. Restoring from there sends the zip in small batches from your browser; keep the tab open. While a restore runs (in a tab or on the command line) the page says so and refuses a second one; if it stops part-way (the tab closed, the script was killed), after 5 quiet minutes the page offers to clear what it added.
- **From the command line** (better for big backups; zips over 4 GB are fine):

  ```bash
  pnpm payload run scripts/backup.ts [family.zip]    # back up the local site
  pnpm payload run scripts/restore.ts family.zip     # restore into the local site (must be empty)
  pnpm payload run scripts/restore.ts clear          # remove what a restore that stopped part-way added
  ```

  Both use whatever site the config points at: the local `.wrangler/state` by default, another local folder with `LOCAL_STATE_PATH=/some/folder`, or the live D1 and R2 with `NODE_ENV=production` (needs `wrangler login`). For a restore, `RESTORE_AS=<email>` names the admin who is credited with posts whose author's account isn't restored (created if missing, and made an active admin if it isn't one; defaults to `BOOTSTRAP_ADMIN_EMAIL`), and `RESTORE_ACCOUNTS=yes` also creates the backup's accounts with the role and status they had (no passwords: they sign in with Google). The dev seed's `@family.local` accounts are never created by a restore; their posts are credited to `RESTORE_AS`.

### Move your local data to the live site

1. **Back up the local site** (no need to stop it). For your family wiki that's `pnpm family backup family.zip`; for the test site:

   ```bash
   pnpm payload run scripts/backup.ts family.zip
   ```

2. **Check the backup** (optional) by restoring it into a scratch local site:

   ```bash
   LOCAL_STATE_PATH=/tmp/wiki-check pnpm payload migrate
   LOCAL_STATE_PATH=/tmp/wiki-check RESTORE_AS=you@gmail.com pnpm payload run scripts/restore.ts family.zip
   ```

   It prints what it restored. To look around, stop `pnpm dev` and start it with the same `LOCAL_STATE_PATH`, then sign in with Google as `RESTORE_AS` (needs `GOOGLE_CLIENT_ID` in `.env`). Delete the folder afterwards.

3. **Set up the live site** if you haven't: `wrangler login`, create the D1 database and R2 bucket (`wrangler d1 create family-wiki`, `wrangler r2 bucket create family-wiki`), and tell the deploy which database is yours in a `.deploy.env` file here, which git ignores:

   ```bash
   D1_DATABASE_ID=<the id wrangler d1 create printed>
   DEPLOY_HOSTNAME=wiki.example.com   # optional: an address on a domain in your Cloudflare account
   ```

   Then deploy with `pnpm run deploy` (`pnpm run deploy --check` only says what it would use). It writes those values into `wrangler.jsonc` while it runs the migrations, builds and uploads, and puts the file back afterwards, so the repository never names your database. With `DEPLOY_HOSTNAME` the site is served at that address only and `SERVER_URL` is set to it. Then set `BOOTSTRAP_ADMIN_EMAIL` and the other secrets (`wrangler secret put <NAME>`). Don't add anything on the live site yet; signing in is fine.

4. **Restore into the live site** from your computer, through wrangler's remote bindings to the real D1 and R2:

   ```bash
   NODE_ENV=production RESTORE_AS=you@gmail.com pnpm payload run scripts/restore.ts family.zip
   ```

   Add `RESTORE_ACCOUNTS=yes` to bring the accounts across too (relatives you had invited locally). It prints what it restored and anything worth checking. Every record is a request to Cloudflare, so a big family takes a while; if it fails, it removes what it added and you can run it again. If it was killed (or the computer slept) before it could, run it with `clear` instead of the zip first (after 5 minutes, so it's sure the restore stopped): that removes what the restore added, keeping accounts.

5. **Sign in** on the live site with Google as `RESTORE_AS`. Pending changes are in the review queue as before; check the people and a few photos, then invite the family.

For a small backup you can do step 4 in the browser instead: sign in on the live site, Admin → Backup & restore → Restore.

## Tests

```bash
pnpm test:unit   # kinship engine, import, migrations guard, client-import guard, etc. (fast, no server)
pnpm test:e2e    # browser tests against `pnpm dev`; refuse to run unless the dev seed is loaded
SERVER_URL=http://localhost:3100 E2E_BASE_URL=http://localhost:3100 pnpm test:e2e   # against a dev server on another port (SERVER_URL=http://localhost:3100 PORT=3100 pnpm dev)
```

The Tell the wiki e2e test needs the dev server started with `TELL_WIKI_FIXTURE=1` (Playwright's own server sets it); otherwise it's skipped.

## Schema changes — read this

D1 can't turn foreign keys off, so a migration that rebuilds a table (drizzle's `__new_x` pattern) silently nulls every relationship pointing at it. Automatic schema push is therefore **off**, even in dev. After changing a collection:

```bash
echo n | pnpm payload migrate:create <name>   # `echo n` skips a prompt when nothing changed
pnpm payload migrate
```

`pnpm test:unit` fails if a new migration rebuilds a table. Prefer additive changes (new nullable fields); see docs/spec.md §11.

## Client components and server code

A `'use client'` file must not import a server module for its value (anything that reaches `payload`, a `node:` built-in, drizzle or `next/headers`): `next dev` says nothing, but the production build fails or ships server code to the browser. `pnpm test:unit` checks every client component's imports (`tests/unit/clientImports.spec.ts`) and names the chain. Put what the browser needs in a module without server imports (`src/lib/import/limits.ts`, `src/lib/backup/format.ts`), or import only the type.

## Where things are

| Path | What |
|---|---|
| `src/lib/family/` | Family graph, fuzzy dates, neutral-view filter, chart adapter, loading |
| `src/lib/family/kinship/` | Kinship engine: path finding with loops, descriptors, term tables |
| `src/lib/moderation.ts` | Drafts, review queue, change sets, claims; admins' changes going live |
| `src/lib/stateMachine.ts` | The shared state-machine helper: `defineMachine` declares a job's states and moves, `claim` makes each move a compare-and-set. The machines: `RESTORE` (`src/lib/backup/restore.ts`), `TELL` (`src/lib/tell/status.ts`), `IMPORT` (`src/lib/import/status.ts`), `MERGE` (`src/lib/merge/apply.ts`), `REVIEW` (`src/lib/moderation.ts`), `ACCOUNT` and `CLAIM` (`src/lib/accounts.ts`) |
| `src/lib/changeSets.ts` | What `changeSet` (review grouping) and `origin` (what created a record, for undo) hold, and the version markers |
| `src/lib/viewer.ts`, `src/lib/viewAs.ts` | Who's viewing (`requireViewer`), and *View as a member* |
| `src/lib/import/`, `src/lib/tell/` | Spreadsheet import; Tell the wiki (Claude's proposal, review → plan, apply and undo) |
| `src/lib/photos.ts`, `src/app/(frontend)/photos/` | Tagged photos (entries of type `photo`): thumbnails, saving, who sees what; upload, tagging and gallery pages |
| `src/lib/uploadRules.ts`, `src/lib/directUpload.ts` | Which files go with the form and which straight to R2; the multipart upload behind `/uploads/*` |
| `src/collections/`, `src/globals/` | Payload schema |
| `src/app/(frontend)/` | Member-facing pages and server actions |
| `src/lib/backup/` | Backup zip (export), restore steps with old→new id mapping, the step runner shared by the admin page and `scripts/restore.ts` |
| `src/lib/gedcom/` | GEDCOM lines, dates, export (with the neutral view) and import (into the spreadsheet import's plan) |
| `scripts/` | `backup.ts` and `restore.ts` for the command line |
| `src/components/admin/` | Review queue, import and backup & restore screens in the admin panel |
| `src/seed/` | Sample family used by tests and the dev seed |

Note: `next build` runs in production mode and uses the **remote** D1 binding (`"remote": true` in `wrangler.jsonc`), so building needs a real D1 database and a logged-in wrangler.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). To report a security problem, see [SECURITY.md](SECURITY.md).

## Licence

MIT, see [LICENSE](LICENSE).
