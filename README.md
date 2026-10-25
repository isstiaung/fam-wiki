# Family Wiki

A private place for the family to add what they know about each other, read about anyone (living or not), and talk about them. See [docs/spec.md](docs/spec.md) for the full v1 spec and build status.

Built on [Payload CMS](https://payloadcms.com) inside Next.js, on Cloudflare Workers with D1 and R2 (from Payload's `with-cloudflare-d1` template).

## What's in it

- **People and the tree**: relationships including remarriage, adoption and placeholders; relationship labels in English, Tamil, Telugu and Hindi; an interactive tree at `/tree`.
- **Content**: a shared article per person, news and memories with photos, voice notes, video and PDFs, filed "on behalf of" someone; comments and a discussion thread per person.
- **Moderation**: everything except discussion waits in the admin review queue (`/admin/review`); members never write to the database directly.
- **Sign-in**: Google, by invitation (an admin adds the email); uninvited sign-ins become access requests.
- **Seeding**: spreadsheet import at `/admin/import` (templates in `public/templates/`).
- **Phones**: installable app; on Android, share from WhatsApp straight into "Add a memory".
- **Search** at `/search`; Claude reads scanned documents and photos when `ANTHROPIC_API_KEY` is set.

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

Optional in `.env`: `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` for Google sign-in (redirect URI `${SERVER_URL}/api/users/oauth/google/callback`), `ANTHROPIC_API_KEY` for reading documents and photos, and `DISPLAY_TIMEZONE` (default `Asia/Kolkata`).

**Before deploying**, set `BOOTSTRAP_ADMIN_EMAIL` to your Google email: it's the only account ever made admin automatically (being the first to sign in is not enough).

Local D1 and R2 live in `.wrangler/state`. Delete `.wrangler/state/v3` to start over.

## Tests

```bash
pnpm test:unit   # kinship engine, import, migrations guard, etc. (fast, no server)
pnpm test:e2e    # browser tests against `pnpm dev`; refuse to run unless the dev seed is loaded
```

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
| `src/collections/`, `src/globals/` | Payload schema |
| `src/app/(frontend)/` | Member-facing pages and server actions |
| `src/components/admin/` | Review queue and import screens in the admin panel |
| `src/seed/` | Sample family used by tests and the dev seed |

Note: `next build` runs in production mode and uses the **remote** D1 binding (`"remote": true` in `wrangler.jsonc`), so building needs a real D1 database and a logged-in wrangler.
