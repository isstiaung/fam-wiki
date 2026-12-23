# Family Wiki — v1 Spec

One private place for the family to **add** what they know about each other, **read** about anyone (living or not), and **talk** about them.

Status: draft (2026-10-25). Everything below is v1 unless marked otherwise.

---

## 1. Decisions so far

| Area | Decision |
|---|---|
| Audience | One family per site. No multi-tenancy. |
| Subjects | Living relatives and ancestors equally: one profile per person. |
| Tree scope | Open-ended: anyone connected by blood or marriage, including in-laws' families. |
| Content | Each person has **one shared article** (wiki-style) plus **entries** under it: *news* (current, dated when posted) and *memories* (the past, dated when it happened, approximate dates allowed). |
| Discussion | Comments (with replies) on any entry, **and** a discussion thread per person. Everything is visible to all members, including the person being discussed. |
| Grandparents | Don't use the app. They WhatsApp a relative as usual, and the relative files the content "on behalf of" them. |
| Login | Google sign-in, invited emails only. On first login each user claims "this is me" in the tree. |
| Moderation | **Everything except comments and discussion needs admin approval before going live**, from every user. Admins (2–4) approve their own changes: what they submit through the wiki's forms goes live straight away unless they send it to the review queue (§4). Every change is logged. Comments and discussion publish instantly and admins can hide them. |
| Admin view | Approval queue, recent-changes feed with revert, hide/delete content, member management. |
| Media | Photos, voice notes, video, documents/PDFs. |
| Languages | Content is mixed English, Tamil, Telugu, Hindi, Kannada, Malayalam. Voice notes and short videos are **transcribed by Workers AI Whisper** (`whisper-large-v3-turbo`) and tidied by Claude, in the language and script spoken; never translated (§7). |
| Kinship labels | Show how each person is related to the viewer in **Tamil, Telugu, Hindi or English**, switchable per user. |
| UI language | English for v1, with every string behind i18n hooks so translations can be added later. |
| Person fields | Names, nicknames, dates, places, contact and life details, nakshatram, rasi. (Not gotram or kuladeivam.) |
| Relationship edge cases | Multiple marriages, divorce/separation, adoption, unknown placeholder people are all **recorded in full**. Members get a **neutral view** for now (see §5). |
| Seeding | Bulk import from a spreadsheet (uploaded CSVs or a private Google Sheet), re-importable to update. |
| Export | Full backup (zip of JSON plus every file) and restore into an empty site, from the admin panel or the command line; GEDCOM 5.5.1 export and import (§7). A static HTML snapshot is later. |
| Claude API | Read scanned documents and photos (text extraction plus description), and tidy Whisper's transcripts (punctuation, paragraphs, misheard family names). **Claude can't transcribe audio** (it takes text, image and PDF input only), hence Whisper. |
| Stack | **Payload CMS 3** on Next.js, running on Cloudflare Workers (OpenNext) with D1 and R2. Started from Payload's official `with-cloudflare-d1` template. Payload provides the admin panel, auth, access control, drafts/versions and the media library; we build the family graph, kinship, tree, filing flow and discussion. Requires Node 24. |
| Budget | Free tiers to start. Expect Workers Paid ($5/mo) early (see §9). |
| v1 scope | Everything listed here. Built in milestones (§10). |
| Rollout | Decide later. |

---

## 2. Roles

- **Admin (2–4 people).** Approves the queue, reverts changes, hides or deletes content, manages members, runs imports, edits kinship term overrides. Sees sensitive relationship details.
- **Member.** Any invited Google account. Reads everything, submits entries, article edits and tree edits (all queued for approval), comments and discusses (instant).
- **Non-users (grandparents, kids, ancestors).** Exist only as people in the tree. Their words reach the wiki through a member filing "on behalf of" them.

Access: an admin adds an email to the allowlist. A Google sign-in from any other email lands on a "request access" screen, and the request appears in the admin members queue.

---

## 3. Core concepts

### Person
A node in the family graph. A person may or may not be claimed by a user account.

- Names: given name, family name or initial (stored as written; no forced surname convention), display name, any number of **aliases/nicknames** ("Kutty", "Babu"). All of them are searchable.
- Gender: needed by the kinship engine. `unknown` is allowed, and kinship terms fall back to neutral ones.
- Dates: birth and death as **fuzzy dates** (day, month, year or decade precision, plus a "circa" flag). `is_living` is stored separately, because a death date is often unknown.
- **Birth order** among siblings: optional explicit rank, otherwise derived from birth dates. Required for elder/younger kinship terms.
- Places: native place (oor/ooru), places lived, current location.
- Contact (living people only): phone, email, address.
- Life: occupation, education.
- Traditional: nakshatram, rasi.
- Placeholder flag: an unknown person ("Thatha's mother, name unknown") who connects people whose link is known.
- Profile photo, linked to a media item.

### Relationships
Two edge types:
- **Parent → child**, with `kind`: `biological | adoptive | step | guardian`.
- **Partnership** between two people: order (1st, 2nd marriage…), fuzzy start and end dates, and `end_reason`: `death | divorce | separation | null`.

Siblings are **derived** from shared parents and never stored. Half-siblings fall out naturally.

The graph **can contain loops**: one person can be reachable by two routes. The data model, tree view and kinship engine all have to handle this; it's never treated as an error.

### Article
One per person: a living wiki page, edited in Payload's Lexical rich-text editor. Each edit saves a draft version that waits for approval. The published article is the latest published version, and Payload keeps the full history.

### Entry (news, memory or photo)
- `type`: `news` (dated when posted), `memory` (dated `occurred_on`, a fuzzy date) or `photo` (see *Photo* below).
- Body text plus attached media.
- **Subjects:** the people it's about (one or more). It appears on each subject's page.
- **Source person:** whose words or knowledge it is (for example Paati), separate from **filed by** (the user who uploaded it). Displayed as *"Paati's memory · shared by Arjun"*.

### Comment and discussion
- Comments attach to an entry, with one level of replies.
- Discussion messages attach to a person: a chat-style thread on their page.
- Both publish instantly and can be hidden by admins.

### Photo
A tagged picture, stored as an entry of type `photo` so it shares drafts, the review queue, change sets and the rule that files stay private until published (`src/lib/photos.ts`):
- one Media item (the photo), the **people in it** (`subjects`, may be empty), a **caption** (`body`), a fuzzy **date** (`occurredOn`) and a **place** (`place`);
- photos uploaded together share a change set (`photos-<account>-<batch>`), so a member's batch is reviewed and published as one;
- they appear in galleries (a person's *Photos* tab, the site-wide *Photos* page), never in the memories timeline.

### Media
Stored in R2: photo, audio, video or document. Each item keeps:
- the original file, untouched, for archival;
- derived files (display-size image, thumbnail, poster frame, playable audio if a transcode was needed);
- `extracted_text` and `description` (from Claude, labelled AI-generated, editable);
- `transcript` (Whisper's, as heard) and `transcriptClean` (tidied by Claude; shown to readers when present), plus `processedAt`.

---

## 4. Moderation model

Built on **Payload drafts and versions**. Every moderated collection (people, parent links, partnerships, articles, entries) has `versions: { drafts: true }`.

- **Members never read or write moderated records through Payload's API.** REST read, write and version history for people, relationships, articles and entries are admin-only, and GraphQL is off. Members see this data only through the server-rendered pages, which apply the neutral view and hide other people's pending changes. Media is readable by a member only when it's part of something published, or they uploaded it. Accounts set back to pending lose all access immediately.
- **Members never write through Payload's REST API or admin panel.** Collection access is admin-only for create, update and delete. Members submit through the app's own server actions, which check the user and **always save with `draft: true`**.
  - A new record is created as a draft.
  - An edit to a published record saves a new draft version, and the published version stays live.
  - (Calling update without `draft: true` would unpublish the live document. That's why members don't get direct write access.)
- **Approve = publish.** An admin opens the draft in the admin panel, compares it with the published version (Payload's built-in version diff) and publishes. Rejecting means deleting the draft version, with a note to the author.
- **History and revert** come from the versions table: every published version is kept and can be restored in one click.
- **Review queue.** A custom admin view lists the latest draft versions across all moderated collections, oldest first. A change set is published all or nothing: if one change is refused (say, a link that would make someone their own ancestor), the new records already published go back to draft and the edits already published get their live version back, with the edit waiting again. "Pending" has one meaning everywhere, the record's latest version is a draft (`isPending` for a document loaded with `draft: true`, `pendingRecordIds` by id), and "held" one test, `heldForReview`, which the admin's photo tagging and *Set as profile photo* now use too (`REVIEW` in `src/lib/moderation.ts`).
- **Change set and origin** (`src/lib/changeSets.ts`). Every moderated record has two text fields. `changeSet` groups drafts reviewed together (a new person and their links, a photo batch `photos-<account>-<batch>`, a Tell the wiki submission `tell-<uuid>`, an import `import-<uuid>`); each save sets its own, so an edit replaces it. `origin` records what created the record (`tell-…`, `import-…` or `photos-…`, taken from the change set it was created under), is never changed afterwards (the field's hook keeps the stored value), and is what undo uses to find what a submission or import added, so an approved edit since doesn't hide a person from Undo. Single versions carry a marker in `changeSet` instead: `restored` (the copy saved by rejecting an edit) and `merged` (saved by a merge), which history and Recent changes skip. `origin` was added by migration `20261214_042407_origin` and filled in from each record's change set, or its first version's where an edit had replaced it.
- Comments and discussion messages aren't versioned. They publish instantly and admins can hide them (a `hidden` flag).
- Admins can publish their own changes; the version history shows who published what.
- **Admins' changes from the wiki's forms go live straight away** (*Share a memory*, *Add someone*, *Edit details*, *Edit article*; photos already did). The owner loads the family's history alone before rollout, and queuing each of their own edits only to approve it a moment later doubled the work without anyone else looking. The forms show **Publish**, with *Send to the review queue instead* for when a co-admin should check something first; members' forms are unchanged. Rules (`saveChange`, `changeSetWriter`, `heldForReview` in `src/lib/moderation.ts`):
  - A live change is saved as the published version and credited to the admin (`submittedBy`), so *Recent changes* and *History* show them as the author.
  - If a change to the record is already waiting for review (a member's, another admin's, or the admin's own inside a change set), the admin's edit is saved as a draft on top of it instead: publishing would put the unreviewed change live under the admin's name. The form says so beforehand, with a link to the queue to review that change first.
  - A new relative and their links go live together or not at all: published records are validated as they're saved (drafts aren't), and if one is refused (a duplicate link, an ancestry loop) the records already created are deleted again and the form shows why. They share a change set, like members' drafts.
- **View as a member.** *View as a member* in the admin sidebar (or *See the wiki as …* on a living person's page) renders every wiki page as a member would see it: the neutral view, nobody's pending drafts (pages see a stand-in account id that matches none), no admin links or notices, *Help fill in* instead of *What's missing*, and kinship words from the admin's own place in the tree or the chosen relative's (in their language, if they have an account). A banner on every page says so, with *Back to admin view*. It is view-only: one cookie (`fw_view_as`, admins only, 12 hours) read in one place, `requireViewer`. Server actions also go through `requireViewer`, and refuse to run while it's on (back to the page, "Nothing was saved"), so nothing is ever done as someone else, nor with the admin's rights from a member's form. Route handlers, the admin panel and Payload's API never see it and always act as the real account. Not covered: what that relative has submitted themselves (their own pending items), and pages only an admin can open (*Tell the wiki*), which show "not found" as for a member.
- **Imports** (spreadsheet, Google Sheet, GEDCOM, Tell the wiki) are run by admins and go live as one change set with undo, since admins approve their own changes (§7). They skip people with a change waiting for review.
- Authors see their own pending items in place, marked "Pending review", and on a *My submissions* page with any rejection notes.
- **Stale article edits.** Payload keeps a single draft head per document, so a second member's draft lands on top of the first. The reviewer sees the diff against the published version. Merging isn't automatic in v1.
- **Claims.** "This is me" is a draft change to the user's `person` link. Until it's approved, the user can browse and submit, with submissions attributed to the account name. Only active accounts' claims are offered for review (a pending account, an access request or someone removed, can't be linked), and approving is one conditional write that links the account only if no other account is that person, so two approvals at once can't link one person twice (`CLAIM`, and the account states `ACCOUNT`, in `src/lib/accounts.ts`; every "is this account allowed in" check is `isActive` in `src/access`).

---

## 5. Sensitive relationships: neutral view

Everything is recorded in full. Until there's a display policy, members see:
- adoptive and step parents simply as **parents**, never labelled;
- biological-parent links for adopted people **hidden**;
- **ended partnerships (divorce or separation) hidden**; a partnership ended by death is shown;
- multiple marriages: only partnerships not hidden by the rules above are shown, without numbering.

Admins see everything, labelled. The rules live in one function, `visibleFamily(data, role)` in `src/lib/family/visibility.ts`, so changing the policy later touches one place. The kinship engine, relationship lists and tree all read from this filtered view, so a hidden relationship can't leak through a label.

---

## 6. Kinship engine

Goal: on any person's page, show *"your Periyappa"* (or *Pedananna*, *Tauji*, *uncle*) relative to the logged-in viewer.

1. **Path finding** (`src/lib/family/kinship/paths.ts`). Enumerate every simple path from the viewer to the target, up to the shortest length plus 2, over parent, child, sibling and partner steps. Siblings are derived from shared parents. Because the graph can contain loops, a person can be reachable by more than one route, so detours are pruned with two rules:
   - **Banned step pairs:** parent→child (that's a sibling), child→parent (a co-parent), sibling→sibling, sibling→parent, child→sibling, partner→partner.
   - **Shortcuts:** a path is dropped if two non-consecutive people on it are directly related. The exception is the viewer and target themselves, and only for routes with no partner step: a second, longer route to someone the viewer is directly linked to is kept, but your son is never also your "wife's son".

   Ranking: blood relations and a direct partner come before in-law paths, then the genealogically closer relation wins (a sibling step counts as two).
2. **Canonical descriptor.** Turn each path into a string of steps: `F` father, `M` mother, `S` son, `D` daughter, `H` husband, `W` wife, `eB`/`yB` elder/younger brother, `eZ`/`yZ` elder/younger sister.
   - Elder/younger is relative to the previous person in the path. For same-generation relatives (cousins) it's relative to the **viewer**, which needs birth years. When a birth year is unknown, the engine falls back to the age-neutral form.
   - Examples: father's elder brother `F.eB`; mother's brother `M.B`; father's sister's son `F.Z.S`.
3. **Term lookup.** Each language has a JSON table that maps descriptors to terms, with fallback chains (`F.eB` → `F.B` → a generated English description such as "father's elder brother"). Tamil and Telugu have one set of words for cousins through a father's brother or a mother's sister and another for cousins through a father's sister or a mother's brother, and the tables encode that.
4. **Family overrides.** Admins can override a term per language: "our family says *Ammamma*, not *Paati*". Families and regions vary, so the defaults are only defaults.
5. **Multiple paths.** Show the closest relationship as the label, and the others as "also: …".

The term tables need checking by a native speaker in the family for each language, Telugu and Hindi especially. That's a v1 task, not an afterthought.

The language switcher is a per-user setting (default English) and only changes kinship labels in v1.

---

## 7. Getting content in

### Web (all phones and desktop)
- **Add memory / news**: choose the type, pick the subject people, optionally "on behalf of" a source person, add text, attach files, and give a fuzzy date for memories. Mobile-first.
- **Add person**: a wizard that starts from a relationship to an existing person ("Add a sibling of Ravi"). It asks for gender and elder/younger relative to the existing siblings, and allows placeholder people.
- **Edit article**: Payload's Lexical rich-text editor, stored as Lexical JSON and converted to Markdown when exported.

### Android share target
The app is an installable PWA with a Web Share Target, so a filer can share a voice note, photo or video from WhatsApp straight into *Add memory* with the files already attached. iOS doesn't support web share targets, so iPhone users save the file from WhatsApp and pick it in the upload screen.

### Uploads
- Small files go with the form (a server action), up to **24 MB together** (`FORM_FILES_LIMIT`; the server action body limit is 25 MB). That covers photos (shrunk in the browser) and voice notes, so Claude and Whisper still get them.
- Anything else uploads **straight into R2 as a multipart upload** as soon as it's picked, with progress and a cancel button: `/uploads/start`, then one `/uploads/part` request per 10 MiB part, then `/uploads/complete`, which files it as a Media item that the form attaches like a file shared from WhatsApp. The routes use the Worker's R2 binding (`createMultipartUpload`, `resumeMultipartUpload().uploadPart/complete/abort`), so no request comes near Workers' 100 MB body limit (Free and Pro plans) and no R2 API keys are needed. A signed token ties each part to the member, file size and type declared at the start. The object sits at `<_objectKey>/<filename>`, where `@payloadcms/storage-r2` looks for a client upload, so Payload serves it at `/api/media/file/<filename>` under the usual access rules and deletes it with its Media item. Directly uploaded files skip Claude and Whisper, and Payload's content checks (it never sees the bytes).
- **What's accepted, and how it's served** (`src/lib/uploadRules.ts`). Photos, audio, video and PDFs: the declared type, without its parameters, must be exactly one `image/…`, `audio/…` or `video/…` type or `application/pdf` (`acceptedType`), because it becomes the file's `Content-Type` and files are served from the wiki's own address (`/api/media/file/…`); "image/png,text/html" there would be a web page. **SVG and other XML aren't taken at all**, by any route: they can carry scripts, and a family archive doesn't need them (Payload's own SVG check only covered files sent through the server). Media's `beforeChange` hook applies the same rule to the type Payload settles on, so the admin panel and a restore are covered too. Every file is served with `X-Content-Type-Options: nosniff` and a `Content-Security-Policy` (`mediaResponseHeaders`): photos, audio and video may load nothing but themselves (`default-src 'none'; img-src 'self'; media-src 'self'; …`), PDFs run no scripts, and a stored file of any other type is a sandboxed download. Not `sandbox` for the accepted types: opened in a tab of its own, a sandboxed voice note doesn't load in Chromium and has no controls in WebKit (both checked with Playwright). PDFs were checked in Chromium only, which shows them under any of these policies; Safari is known to block plug-in content in a sandboxed document, so PDFs aren't sandboxed either. Check a PDF on a real iPhone.
- Photos: shrunk in the browser when over 1.5 MB (see §11). Photos added through *Upload photos* also get a 480 px JPEG thumbnail made in the browser; it's stored next to the photo in R2 as the Media item's `thumbnail` size (`sizes.thumbnail`), so Payload serves it under the same access rules and deletes it with the photo. Other uploads have no thumbnail and galleries fall back to the photo itself.

### Bulk photos
- **Upload** (`/photos/new`): pick many photos, drop them, or (desktop) choose a whole folder. Three upload at a time with progress, retry and cancel; each is shrunk and thumbnailed in the browser, then posted to `/photos/upload` (≤ 24 MB, through `saveUploads`, so Claude still describes it) or, if bigger, sent straight to R2 (§7 Uploads) and then filed by id. Every photo becomes a **draft** photo entry in the sitting's batch at once, so nothing is lost if tagging waits (the nightly cleanup only removes files no entry uses).
- **Tag** (`/photos/tag`): a strip of the batch and one photo at a time: people picker (type a name, Enter), caption (Claude's description offered as a suggestion when there is one), fuzzy date and place (with places used before). Moving on saves the photo if it changed. Keys: ←/→ or J/K move, ⌘/Ctrl+Enter save and next, P people, C caption, D date, L place, R same people/date/place as the last photo, U use the suggestion. `?photo=<id>` edits one photo; with no query it lists the viewer's photos waiting for review (an admin's: everyone's).
- **Moderation:** an admin's save publishes a photo that hasn't been live yet, a member's included: the review queue links to this screen, so fixing a tag and saving is the review, and the photo stays its uploader's (`submittedBy` isn't touched). If the photo is already live and someone else's edit to it is waiting, the admin's tags join that draft instead, so the live photo doesn't change unreviewed (`heldForReview`, §4). *Publish all* publishes the rest of a batch. A member's save is a draft in their batch; an edit to a live photo is a draft of its own and the live version stays. The review queue links each photo, or a whole batch, to the tagging screen. Members can remove their own photos until they first go live; nobody can remove one that's someone's profile photo.
- **Viewing:** a person's *Photos* tab (and the first eight on their article), the site-wide `/photos` and `/photos/<id>`; 48 thumbnails a page, lazy-loaded, newest date first and undated last. Clicking opens a lightbox (`yet-another-react-lightbox`: swipe, keyboard, zoom) with the caption, date, place and who's in it, and **Set as profile photo** for that person (live for an admin unless the person has a pending edit, otherwise a draft for review).
- Video: **up to 2 GB a file** (`DIRECT_UPLOAD_MAX`), no poster frame yet. No server transcoding in v1.

### Claude processing
- Queued once a photo or document is uploaded, before approval, so reviewers see the result.
- Uses the Claude API (`@anthropic-ai/sdk`, model `claude-opus-5-5`) with image or PDF input and returns `extracted_text` (in the original script), the detected language, and a short `description`.
- Results are labelled AI-generated and are editable. They feed search.
- Transcript cleanup runs the same way (see Transcription), keeping the raw transcript alongside.

### Transcription (Workers AI Whisper, then Claude)
- New audio and video uploads up to 10 MB (WhatsApp voice notes are small Ogg/Opus files) go to `@cf/openai/whisper-large-v3-turbo` in the background as base64 audio, with voice-activity filtering on and the language left to Whisper to detect. No `initial_prompt`: Whisper follows a prompt's language and script, so an English name list could pull Tamil speech towards English.
- Whisper's text is saved as `transcript` straight away. Then Claude (`claude-opus-5-5`, low effort, structured output) gets that text, the detected language and a glossary of everyone's display names and nicknames plus the Tamil, Telugu and Hindi kinship words (and the family's overrides). It adds punctuation and paragraphs and fixes misheard names, keeping code-mixed speech as spoken and the original script. If nothing real was said (empty, noise, Whisper's invented "thanks for watching"), no clean version is stored.
- Readers see the transcript in a collapsed *Transcript* under the player, marked machine-transcribed; search covers both versions.
- Whisper runs through the Worker's `AI` binding when it has one, otherwise the Workers AI REST API when `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_AI_API_TOKEN` are set, otherwise not at all. `pnpm dev` never uses the binding.

### Spreadsheet import
- A provided Google Sheet template with a **People** tab and a **Partnerships** tab, exported as CSV.
- People columns: `key, given_name, family_name, display_name, nicknames (;), gender, birth_date, birth_order, death_date, is_living, father_key, mother_key, parent_kind, native_place, current_city, phone, email, occupation, nakshatram, rasi, notes`.
- Partnership columns: `person_key, partner_key, order, start_date, end_date, end_reason`.
- Two ways in, the same checks after: **upload** the tabs as CSV files, or **read a private Google Sheet** directly (below). Validate (unknown keys, gender/parent conflicts, impossible dates), preview, then import live as one change set (admins approve their own changes, §1), with undo.
- **Re-importing updates instead of duplicating.** The admin gives the sheet a name once (default "Family sheet"); each person it creates remembers that name and their `key` (`people.importSource` / `importKey`, so two sheets that both use `p1` never meet), plus what the sheet said about them (`importedValues`). Checking the same sheet again compares, per field, the sheet then, the wiki now and the sheet now (`src/lib/import/diff.ts`):
  - sheet changed, wiki not: an **update**, shown as "Born 1930 → 1929";
  - wiki changed, sheet not (an admin's edit, a member's published edit, Tell the wiki, a merge): **kept**, and listed so the sheet can catch up;
  - both changed, differently: a **conflict** ("changed in the wiki since the last import"). The wiki's value is kept unless the admin picks the sheet's for that field.
  
  The preview counts new, updated, unchanged and skipped people and new links and partnerships, and lists people (and links) from this sheet that are **no longer in it**. Those are never removed by an import: a row deleted by mistake shouldn't delete a person, their memories and their article, and removal needs the reference checks of a normal delete anyway (do it in the admin panel). Links and partnerships the sheet and the wiki disagree on (a different kind, a marriage date) are noted, not changed. People imported before re-imports existed have no remembered values, so every difference shows as a conflict and nothing changes by default.
- **A column the sheet has lost says nothing.** A column that was removed, or whose heading was misspelt (reported as an unknown column), is not the same as a column of empty cells: its field is neither compared nor written, for anyone, and what the sheet last said about it stays remembered, so the comparison is right again when the column comes back. The check says which column went and how many people keep their value (`plan.absent`, `saidNow` in `diff.ts`). Before this, such a re-import offered to clear the field for everyone. Display name and *living* are worked out from other columns when their own is blank (given + family name; no death date and not impossibly old), so they still follow the sheet without their own column, but only for people whose remembered value was the worked-out one: a display name or a "not living" the sheet once stated is left alone. A column the sheet never had counts as empty at the first import, so adding it later is an ordinary update.
- **Checked before anything is written:** an email address the wiki's email field would refuse and a marriage `order` that isn't 1, 2, 3… are row errors in the check, like bad dates; they used to pass it and fail half-way through the import.
- **Pending changes win.** A person with a change waiting for review (a member's draft, or anyone's) is skipped with a note, checked again as each batch is written, since a live write would bury the draft (`pendingEditByOther`); so is an unpublished person. A field edited again between the check and the import keeps that edit.
- **Workers limits.** The check loads this sheet's people, the published links and partnerships, and the pending drafts in a handful of queries whatever the sheet's size. The import is then driven by the admin's browser, 10 records a request (`src/lib/import/limits.ts`; each record costs several D1 queries for its version, nicknames, validation and slug), each step HMAC-signed by the check so it writes only what was checked; `in` queries go through `chunks()`. A failed step undoes the earlier ones.
- **Undo** (Past imports) works a batch at a time from the import's record (`imports`: the ids it created, and for each person it updated the fields it wrote, before and after). Updated people get their earlier values back, field by field, unless the field was edited again since; only the people the import created are removed, after the same `laterReferences` checks as before (nothing added since may point at them). It refuses while a later import updated the same people or one of them has a change waiting for review. States (`IMPORT` in `src/lib/import/status.ts`): applying → done → undoing. Undo starts from `done`, or from an import that stopped part-way (no batch for 5 minutes: the tab closed), never from one still running in another tab (Past imports says *still running* and its Undo is off); starting it is a compare-and-set claim, so a second tab's undo is refused; an undo that stopped part-way shows as such and Undo again finishes it. What an import created is found by `origin`, so a batch killed before its ids were recorded is undone too, and the fields an update batch will change are recorded before it writes them. If the import's own run fails, it takes back what it wrote at once. Imports from before these records are undone by change set, as before.
- **Google Sheets.** The site reads the sheet as a Google Cloud **service account** the admin shares the sheet with (Viewer), so the sheet stays private and nobody signs in to Google for it. `GOOGLE_SERVICE_ACCOUNT_EMAIL` / `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` (Worker secrets in production); without them the page says so and offers CSV upload only. `src/lib/import/googleSheets.ts` signs an RS256 JWT with `jose` (iss = the account, scope `https://www.googleapis.com/auth/spreadsheets.readonly`, aud `https://oauth2.googleapis.com/token`, one hour), trades it at `https://oauth2.googleapis.com/token` (`grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer`), finds the **People** and optional **Partnerships** tabs with `spreadsheets.get?fields=sheets.properties.title` and reads them with one `spreadsheets.values:batchGet` ([service accounts](https://developers.google.com/identity/protocols/oauth2/service-account#httprest), [spreadsheets.get](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/get), [values.batchGet](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values/batchGet)). The rows become CSV text for the same checks as an upload. Not `googleapis`: it's large and leans on Node APIs Workers lack, for two HTTP calls. Plain messages for a sheet not shared (403), a wrong link (404), a missing People tab, a refused key, and the usual column errors. The link is remembered with the sheet's name in `import-sources` (admins only, editable in the admin panel), since the name is what identifies the sheet; the page fills it in when that name is picked.
- GEDCOM files re-import the same way, keyed by their person ids (`@I12@`), under a name for the file; apps that renumber people on export make every re-import look new.
- Not in backups yet: the import records (so a restored site can't undo old imports) and the remembered links. People keep their sheet name, key and remembered values, so re-imports still update them.


### Tell the wiki (admins)
At `/tell` an admin pastes notes or WhatsApp messages, adds a scanned document, photo or PDF, or picks a transcribed voice note, and optionally says who it's about and whose words they are. Claude (`claude-opus-5-5`, high effort, structured output with zod, server-side refusal fallback) reads it together with the family list (every published person's names, nicknames, dates, places and relationships, hidden ones labelled) and every kinship word in the term tables plus the family's overrides, with their descriptors, so "periyappa" or "athai" are resolved the way the kinship engine does. It returns a proposal:
- **people**, each either matched to someone in the tree (with confidence and the evidence) or new;
- **facts** (birth/death as fuzzy dates, living, birth order, nickname, places, occupation, education, nakshatram, rasi), **parent links** (biological, adoptive, step, guardian), **partnerships** (order, dates, end reason) and **stories** (a memory, or paragraphs for one person's article, in the source's own words);
- for every item, the source quote it came from, and a note when Claude inferred or wasn't sure. The prompt forbids inventing anything.

**Review.** Each item is a tickable, editable row. Uncertain items, low-confidence matches, facts the tree already has and facts that contradict it (shown as "The wiki says 1928") start unticked. Each person can be switched between "same person as …" and "someone new". The same checks the server runs on apply run in the browser as you edit (`src/lib/tell/review.ts`).

**Apply** turns the ticked items into the spreadsheet import's plan (new people, parent links, partnerships, keyed so they can point at people already in the tree), plus updates to existing people, memories and article paragraphs. It runs the import's tree checks over the whole family: nobody their own ancestor, at most two birth parents, no duplicate links or partnerships, warnings when a parent was born after a child. Everything is written live (admins approve their own changes, §1) under one `tell-…` change set, at most 60 records per apply (Workers limit the queries one request makes); a failure part-way undoes what was written. People with a member's change pending review, and articles with a pending edit, must be decided in the review queue first, since a live write would bury the pending draft.

**Undo** removes what the submission created and restores the fields it changed, but only where they still hold its values. It first checks that nothing added since (memories, relatives, discussion, accounts) refers to people it created, so it either goes through or changes nothing. It also waits while a change to a person or article it updated is in the review queue (`refuseWhilePending`): putting a field back saves the record as published, and since Payload starts every save from the latest version, a member's waiting draft would go live with it, unreviewed. *Put back what it wrote* (below) waits the same way. A change to a record that no longer exists (an article a merge folded into another, a person deleted since) is skipped, and the submission's page says so, rather than stopping the undo for good.

**States** (`TELL` in `src/lib/tell/status.ts`): reading → ready (or failed) → applying → applied → undoing → undone. Every move is a compare-and-set on the status (`claim`, one conditional UPDATE), so of two tabs or two clicks exactly one goes ahead and the other is told someone is already working on it. *Read again* works from failed, from ready (a fresh proposal, also the way on when a saved proposal isn't in the form this version expects and can't be shown; the review form sends back a fingerprint of the proposal it showed, so ticks made against an older proposal are refused) and from a read that stopped. Apply stores what it is about to do (its change set and each change's before and after) as it claims the submission, so if the request dies part-way, or its own rollback fails, the page says *Applying stopped part-way* and offers *Put back what it wrote*, which reverts it and offers the review again. Once written, a submission is never offered for applying again: if recording `applied` fails, it stays `applying` and is put back from there. Undo claims `undoing` first; refused (something added since refers to its people) it goes back to `applied` unchanged, and stopped part-way it offers *Finish undoing* (undo is safe to run again).

**Traceability.** Each submission is a `tell-submissions` record (admins only): the text as given, the file or voice note (Media, kept by the nightly cleanup), who it was about, Claude's proposal, and what applying changed.

**Why admins only.** It spends the family's API credits, sends the whole family list including hidden relationships to Anthropic, and writes live. Members already have *Share a memory* and *Add someone*, which go through review. Opening it to members later means saving the plan with `saveDraft` under one change set for the review queue, and showing them the neutral view of the family.

**Why in the request, not in the background.** On Workers, background work (`waitUntil`) gets 30 seconds after the response, and reading a long document at high effort can take minutes. A Worker request has no wall-clock limit while the browser stays connected, and waiting on Claude uses no CPU time, so the read runs inside the form's request, streaming from the API (so no HTTP timeout cuts a long answer short). The submission is saved first with status "reading"; if the page is closed mid-read it stays that way, and after 15 quiet minutes the page says reading stopped and offers *Read again* (never while a read may still be running).

**Long inputs.** Up to 60,000 characters of text (about 25 pages), images up to 5 MB and PDFs up to 32 MB. Longer text is refused with a message to split it, and an answer that runs out of room says the same; nothing is silently cut. Off without `ANTHROPIC_API_KEY` (the page says to add it). `TELL_WIKI_FIXTURE=1` answers with a sample about the dev seed family instead of calling Claude, never when `NODE_ENV` is production; the e2e test uses it.
### GEDCOM import
- A `.ged` file from another family tree app (Ancestry, MyHeritage, FamilySearch, Gramps) on the same page, through the same check → import → undo: `src/lib/gedcom/import.ts` turns it into the spreadsheet's import plan. GEDCOM 5.5.1, and the parts of 7.0 that are the same.
- Kept: names (GIVN/SURN or `Given /Surname/`), nicknames (NICK, and extra NAMEs of TYPE aka), sex, birth and death dates, native place (an EVEN of TYPE "Native place", else the birth place), current place (RESI), occupation, education; families become parent links and partnerships (MARR date, DIV or a separation event). Adoptive, step and foster parents from PEDI or the `_FREL`/`_MREL` tags. Nameless people come in as placeholders. Someone born over 105 years ago with no death record is taken to have died (the spreadsheet import's `OLDEST_LIVING`). A family with two `HUSB` or two `WIFE` lines is a same-sex couple; more than two parents are each the children's parent, with a warning and no partnership. Our own `_NOPARTNERSHIP` (§7a) is honoured only in files whose `HEAD.SOUR` is `FAMILY_WIKI`.
- Dates: ABT/CAL/EST become approximate; `BET 1960 AND 1969` becomes the 1960s; other ranges, BEF/AFT and other calendars become an approximate year, with a warning. Unreadable dates are left empty, with a warning.
- The GEDCOM line format is read and written in `src/lib/gedcom/lines.ts`. The npm parsers either bundle graphlib and lodash and call `createRequire(import.meta.url)` at load (`gedcom`), which would bloat and may break the Worker, or are unmaintained (`parse-gedcom`, `read-gedcom`), and none writes GEDCOM.

### Merge two people (admins)
Imports, Tell the wiki and members adding relatives all leave duplicates, and a person can't be deleted while anything refers to them. `/people/merge` merges a copy into the record that stays (`src/lib/merge/plan.ts` decides, `apply.ts` writes). It's reached from a likely-duplicate row on What's missing (*Compare and merge*; the older record stays), from *Merge with…* on a person page, or by picking two people. *Keep … instead* swaps which record stays (its page address, history and id).

**Comparison.** Every detail side by side; where they differ the admin picks one, and the suggestion is the filled-in value, the more precise fuzzy date (day > month > year > decade, exact over "c."), the fuller text ("Ravi Kumar" over "Ravi"), a recorded death over the default "living", a named person over a placeholder; ties keep the staying person's. Values that can't both be true (1958 and 1962, Madurai and Chennai, male and female, two nakshatrams) are flagged *Doesn't match*. Nicknames and places lived are combined.

**What moves.** The copy's parent links (as parent and as child) and partnerships move to the person who stays; a link or partnership both already have is dropped (a partnership's missing dates, order or end reason are filled from the copy's first; a different parent kind is noted, the staying person's kept). Memories, news and photos (`subjects`, `sourcePerson`; photo tags are photo entries' subjects), discussion messages, accounts (`person`, and `requestedPerson`, cleared if that account now is the person), and Tell the wiki submissions (`about`, `toldBy`, a pending proposal's matches, an applied one's record so its Undo still finds the person). If only the copy has an article it moves; if both do, the admin chooses: keep the staying article and append the copy's under a heading "From the page for …" (default), keep only the staying one, or use the copy's. If the copy was imported and the person who stays wasn't, the copy's sheet name, key and remembered sheet values (`importSource`, `importKey`, `importedValues`, §7 Spreadsheet import) move too, so importing that sheet again updates the person who stays instead of adding the copy back; undo returns them. A record follows one sheet row only, so when both were imported the comparison warns that the copy's row should be removed from its sheet. Then the copy is deleted. The person delete guard still runs last, so anything missed undoes the merge instead of being orphaned.

**Refused**, with the reason and what to fix: the same person twice; one recorded as the other's parent or partner; someone becoming their own ancestor; a child with more than two birth parents, or two birth parents of the same known gender (with the gender the admin chose); partners who'd be siblings or parent and child (a loop in the graph is fine); both having an account; more than 50 writes (Workers' per-request query limit; move some memories first). Only new problems stop a merge: ones the family already had are left to What's missing. **Pending drafts** that name either person, or edit any record the merge would change, must be published or rejected in the review queue first: the merge writes live, which would bury them. And if anything the merge touches changed after the comparison was shown (a fingerprint of their update times), it asks to look again.

**All or nothing.** D1 has no transaction a Worker can hold, so each write is recorded with what it replaced and a failure reverts them newest first. Versions the merge saves are marked `changeSet: 'merged'` (the version only: since Payload starts every save from the latest version, the `changeSet` field's hook reads the record's own set from the main table, so a later edit doesn't inherit the marker, nor the `restored` one rejectDraft leaves), so Recent changes shows one row, "Merged X into Y", by the admin (and "Undid the merge…" if undone) instead of every moved memory; the staying person's History tab lists merges into the page; the copy's old `/p/<slug>` redirects to the person who stayed, following later merges.

**States** (`MERGE` in `src/lib/merge/apply.ts`): running → done → undoing → undone. The record is written, with every step the merge will take, *before* it changes anything, so a merge whose request dies part-way shows *stopped part-way* on its page and can be undone (steps that never ran are skipped); a merge that fails and rolls itself back deletes its record. Undo is a compare-and-set on the record's status, so two tabs can't both run it; if it stops part-way it says so and Undo again finishes it (what it has re-created is remembered, so nobody comes back twice).

**Record and undo.** Each merge is kept in Payload's key-value collection (`payload-kv`, key `merge:<uuid>`; no schema change), shown at `/people/merge/<id>`: what moved, the details taken from the copy, the copy's record and article text as they were, and warnings. **Undo** brings the copy back (a new id; its old address if still free) with its links, partnerships, memories, photo tags, article, discussion, accounts and submissions, and puts the staying person's fields back, but only where they still hold what the merge set; records changed since are left and counted. Anything added to the staying person after the merge stays with them. The copy's own version history isn't restored (Payload deletes it with the record). The copy's **profile photo**, when the staying person didn't take it, is on no record after the merge (only in the merge's steps), so the nightly cleanup of unattached files counts photos held by merges that aren't undone as in use (`mediaHeldByMerges`); and if such a photo has been removed anyway, undo brings the person back without it and says so, instead of failing on the missing file every time. Merge records aren't in backups, so a restored site can't undo earlier merges. (`payload.kv.set` isn't used: in Payload 3.92 its SQLite upsert never inserts a new key.)

**Adding someone.** Following a red `[[link]]` to `/people/new?name=…` warns when someone with a sound-alike name (What's missing's name key) is already in the tree, linking to them.

## 7a. Getting everything out (backup, restore, GEDCOM)

**Backup** (Admin → Backup & restore, or `pnpm payload run scripts/backup.ts`): one zip, written as a stream (`@zip.js/zip.js`, native CompressionStream, no WebAssembly) so the Worker never holds it in memory:
- `data/<collection>.jsonl`: every document of every collection. Accounts keep only email, name, role, status, person links and kinship language; never password hashes, salts, sessions, reset tokens or Google ids.
- `versions/<collection>.jsonl`: the whole version history of people, links, partnerships, articles and entries. This is where drafts waiting for review live, and what the History tab, Recent changes and the review queue read.
- `globals/kinship-terms.json`, and `media/<id>/<filename>`: every original file from R2, stored uncompressed, with the photo's browser-made thumbnail (§7, Bulk photos) at `media/<id>/thumbnail/<name>` when it has one.
- `data/tell-submissions.jsonl`: Tell the wiki submissions (§7), with their proposals and what applying them changed.
- `manifest.json`: format version, date, app commit (CLI, or `APP_COMMIT`), the newest migration, counts, the media list, and `missing`: files (or thumbnails) that weren't in R2 when the backup was made. The admin page lists them when the zip is chosen for a restore.
- Zip64 where needed (checked locally with 5 GB zips: entries past 4 GB and single files over 4 GB read back through `scripts/restore.ts` and Info-ZIP). The admin page's download is one Worker request streaming every file, so a big library can hit the Worker's limits: the page says to use `scripts/backup.ts` then.
- The zip holds what members never see: pending and rejected drafts, hidden comments, Tell the wiki text, transcripts, every account's email and private uploads not yet in any post. The page says to store it carefully.

**Restore** (same page, or `pnpm payload run scripts/restore.ts <zip>`) only into a site with no content yet (accounts may exist), and not from a newer schema. Records are created through Payload (hooks, validation and slugs as usual) in an order where everything a record points at exists already, with old ids mapped to new ones; creation dates are kept (news is dated by them). Each moderated record's versions are then replaced by the original ones, with their dates and authors, so the history, Recent changes and **pending drafts come back as they were** (published records stay published, drafts stay drafts in the review queue). Media files go back into R2 as direct uploads would (`<objectKey>/<filename>`), so Claude and Whisper don't run again; their text comes from the backup. A thumbnail goes into the same folder under its original name, and the item's `sizes.thumbnail` (name, type, size, dimensions) is restored with it, so avatars and galleries keep working and deleting the photo still deletes both. Photos with nobody tagged yet are restored too (a post needs a subject; a photo doesn't). A thumbnail is restored only if it's a JPEG (what the browser makes) and is always served as `image/jpeg`, whatever the archive says. A photo batch's change set (`photos-<userId>-<batch>`) follows its uploader to the new account id (or the restoring admin), so the tagging page's `?set=` still opens for them.
- **One bad record doesn't sink the restore.** A file missing from the backup is a warning; a photo post whose only file is missing is skipped with a warning naming the collection and old id, and any other record that fails validation is skipped the same way. Everything else is restored. Other failures (the database or R2 erroring) still undo the whole restore.
- **Ids inside rich text.** Article bodies are Lexical JSON. The wiki's editors never put ids there (BlockNote → Markdown → Lexical; @-mentions are `/p/<slug>` links), and the Payload admin editor has its upload and relationship blocks turned off and no internal links, so new ones can't appear; older upload, relationship and internal-link nodes are still remapped (and dropped, keeping a link's text, when their record isn't restored).
- Tell the wiki submissions come last, pointing at their restored source file, people and author. Their `applied` record (what Undo reverts) lists the records it changed by id: those ids are **remapped** like any relationship, and a change to a record that wasn't restored is dropped, as there's nothing to put back. What a submission created is found by its `origin` (`tell-<uuid>`), which restored people, entries and articles keep (for a backup made before `origin` existed, it's taken from the record's first version's change set), so Undo on a restored site removes exactly what the submission added. A proposal still waiting for review has its matches (`existingId`) pointed at the restored people, or unmatched if they weren't restored, so the review never offers to update the wrong person. (Remapping rather than clearing `applied` keeps Undo working after a move to the live site.) Accounts: matched by email to accounts already on the site; the others are only created when asked (no password, Google sign-in), **with the role and status they had** (the `trustedSetup` context; without it every account a restore made would be a pending member), and their posts are otherwise credited to the restoring admin. The CLI's `RESTORE_AS` account is created, or promoted, as an active admin. The dev seed's `@family.local` accounts (well-known passwords) are never created by a restore, with a warning. If any step fails, everything the restore created is removed again: a failed browser step returns, with its error, the state it had reached, so the undo also removes what that step created before failing.
- **A restore that stopped part-way** (tab closed, connection lost, script killed) can't be undone from its state, so a restore keeps a note in R2 (`_restore/in-progress.json`; the `RESTORE` state machine in `src/lib/backup/restore.ts`): its id, who started it and when, its phase (`running`, then `finished`), a heartbeat, and the new ids of everything it has created so far, rewritten after every step (and every minute while a big file uploads). Every step carries the restore's id and is refused **before it writes anything** if the note is gone, finished or belongs to another restore (`requireRunningRestore`, in the route and in `scripts/restore.ts`), so a tab whose restore was cleared can't carry on: not to add accounts or records no note lists, and not to undo, which deletes by id and could remove another restore's records. (The check used to come only after the step had written.) The last step marks the note `finished`; then it's removed (as it is after a failed restore's undo). From the note, the admin page tells apart:
  - **running** (a step in the last 5 minutes): "still running in another tab or on the command line", and nothing to do but wait. A second restore is refused meanwhile (`start` writes the note with R2's conditional put, so two at the same moment can't both start).
  - **stopped** (running, but quiet for 5 minutes) with content on the site: **Clear the unfinished restore** instead of the restore form, and `scripts/restore.ts clear` does the same. Clearing removes the records the note lists, plus records dated before the restore started (a restore keeps the backup's creation dates and the site was empty when it started, so those can only be its own, including a killed step's not yet in the note); anything added on the site since stays, and so do accounts.
  - **finished** (its note couldn't be removed): just the site's content. Clearing refuses and removes the note; nothing ever offers to clear a finished restore.
- Workers limits: the admin page reads the zip in the browser and sends it in small steps (`/backup/restore`, about 10 records or 40 versions a request, a record with a longer history spread over several requests, accounts 20 at a time; files through the direct-upload routes in 10 MiB parts, a thumbnail as base64 in its file's step), carrying the old→new id map with each step. `in` queries go through the shared `chunks()` to stay under D1's 100 bound parameters.
- The CLI path reads the zip from disk a range at a time (not `fs.openAsBlob()`, whose size wraps past 4 GB) and does the same steps directly, against local D1/R2, another local folder (`LOCAL_STATE_PATH`) or, with `NODE_ENV=production`, the live D1 and R2 through wrangler's remote bindings: the way to move a large local dataset to the live site (README).

**GEDCOM export** (`/export/gedcom`; linked from the tree page and the admin page): the published tree as GEDCOM 5.5.1. Families are built from partnerships and parent pairs. Members get the neutral view (§5): no hidden relationships and no adoptive/step labels. Living people are names, sex and family links only; admins can ask for their details. Contact details are never exported. Fields GEDCOM lacks use underscore tags other apps ignore (`_NAKSHATRAM`, `_RASI`, `_BIRTHORDER`, `_PLACEHOLDER`). A child's leftover parents pair up only within a kind (two birth parents, two adoptive), so an adoptive parent never shares a family with a birth parent. A family of two parents who aren't partners (or whose divorce a member's file hides) is marked `_NOPARTNERSHIP`, which the import honours only when `HEAD.SOUR` is `FAMILY_WIKI`, so a round trip doesn't invent a partnership. A second partnership between the same two people gets its own family. Text starting with `@` is written `@@`.

---

## 8. Pages

| Route | What it shows |
|---|---|
| `/` | Search, recent approved activity, your own person card, an "Add memory" button. |
| `/p/[slug]` | **Person page.** Header: photo, names and nicknames, life dates, *kinship to you*. Then the article and key facts, relationships, **memories** (timeline by when they happened), **news** (by post date), the **discussion** thread, and a mini tree. |
| `/tree/[slug]` | Interactive tree centred on a person: N generations up and down, spouses alongside, click to recentre, pan and zoom. Placeholders are dashed. A person reachable by two paths is drawn once, with an extra connector or an "also appears here" link. |
| `/add` | Add memory/news (also the share-target landing page). |
| `/photos`, `/photos/<id>` | All photos (paginated, lightbox), one photo with "Set as profile photo". |
| `/photos/new`, `/photos/tag` | Bulk upload; tagging screen (§7 Bulk photos). |
| `/p/[slug]/photos` | A person's photos. |
| `/people/new` | Add-person wizard (warns when a red link's name is already in the tree). |
| `/people/merge`, `/people/merge/[id]` | Merge two people (admins): compare, choose, merge; the record of a merge, with Undo (§7). |
| `/me` | Claim status, kinship language, *My submissions*. |
| `/admin/queue` | Pending changes with diffs, approve/reject with a note, bulk approve for imports. |
| `/admin/changes` | Every change, filterable, with revert. |
| `/admin/members` | Allowlist, access requests, roles. |
| `/admin/import` | Google Sheet, CSV or GEDCOM; validation, a preview of what's new, updated, unchanged or no longer in the sheet, conflicts with wiki edits; undo. |
| `/tell`, `/tell/[id]` | Tell the wiki (admins): give Claude notes, a document or a voice note; review, apply and undo its proposal. |
| `/admin/backup` | Download a backup or a GEDCOM file; restore a backup into an empty site. |
| `/admin/kinship` | Kinship term overrides per language. |
| `/missing` | **What's missing.** For admins: a completeness summary and every gap across the family (or one branch), nearest generations and best-connected people first, each with a link to fix it: missing birth/death dates, native place, photo, article, memories, parents (below the oldest generation), placeholders, unknown gender, and "Is Mani older or younger than Kumar?" wherever a kinship word in any language hinges on an unknown age. Also warnings: likely duplicates, death before birth, a child born before a birth parent or to a parent under 12, partners who are also recorded as siblings or parent and child, parent-link loops, living people with a death date or over 110. Members get *Help fill in*: the gentle gaps only, for people within two steps of them in their neutral view, and no warnings (those can be sensitive and are admins' to sort out). Computed in one pass over the loaded family (`src/lib/family/gaps.ts`). |

**Search** uses D1 FTS5 over names and aliases, article text, entry text, extracted text and transcripts (substring matching for now).

---

## 9. Architecture

- **App:** Payload CMS 3 inside Next.js (App Router), on Cloudflare Workers via `@opennextjs/cloudflare`. The member-facing pages live in `src/app/(frontend)` and the admin panel at `/admin`.
- **DB:** D1 (SQLite) through Payload's `@payloadcms/db-d1-sqlite` adapter (Drizzle underneath). Schema changes ship as Payload migrations (`pnpm payload migrate:create`), and FTS5 handles search.
- **Media:** R2 through `@payloadcms/storage-r2`, with keys laid out by person and media id so a future export is straightforward. Large uploads (video) go to R2 in 10 MiB parts through the Worker's R2 binding (see §7, Uploads).
- **Auth:** Payload auth, with Google OAuth added on top, plus an email allowlist checked at sign-in.
- **Background work:** `waitUntil` for Claude processing and transcription to start with; Cloudflare Queues when work outgrows its 30 seconds after the response (see §11).
- **i18n:** `next-intl` (or similar) with English messages only. Kinship tables are separate JSON data files.
- **Secrets:** the Anthropic API key, Google OAuth credentials and (only without the `AI` binding) the Workers AI API token are stored as Worker secrets.

Cost notes:
- The Workers **free** plan's script size limit (3 MB compressed) and 10 ms CPU limit are likely too tight for a Next.js app. Plan on **Workers Paid ($5/mo)**.
- D1 and R2 free tiers are fine for text and photos at family scale. Video is what will push R2 storage past the free allowance; beyond that it costs cents per GB-month.
- Claude: roughly a cent or two per scanned page or photo on Opus 5.5. Set a monthly spend limit on the API key in the Claude Console.
- Whisper turbo: 46.63 neurons per audio minute against Workers AI's free 10,000 neurons a day, so about 200 minutes a day free; $0.0005 a minute beyond that on Workers Paid.

---

## 10. Build order (all v1, in milestones)

Status as of 2026-11-27: ✅ done · 🔶 partly done · ⬜ not started. The wiki UI pass (item 7) and What's missing (item 8) are done.

1. 🔶 **Skeleton.** ✅ Payload on Next.js for Workers, D1/R2 bindings, Google sign-in (`payload-oauth2`, PKCE) with invitation by email and pending access requests, password sign-in for dev. ⬜ Deploy pipeline (needs a real D1 database, R2 bucket and Workers Paid).
2. ✅ **People and tree data.** Person, relationship and fuzzy-date models; drafts plus review queue with change sets (publish/reject all); "this is me" claims; members adding relatives (with placeholder parents) and proposing edits; spreadsheet import (check → import → undo) at `/admin/import`, from uploaded CSVs or straight from a private Google Sheet (service account; not yet run against real Google), where importing the same sheet again updates the people it added, shows each change and keeps edits made in the wiki since unless the admin picks the sheet's value; *Tell the wiki* at `/tell` (admins): Claude turns notes, messages, scans and voice-note transcripts into a proposal to review, apply and undo as one change set (§7; not yet run against the live API).
3. ✅ **Content.** Articles in a block editor (BlockNote, stored as Lexical) with @-mentions and `[[Name]]` links; news and memories with photos, voice notes, video and PDFs (big photos shrunk in the browser first); "on behalf of"; *My submissions*. Files that don't fit in the form (24 MB) upload straight to R2 in parts, up to 2 GB each, with progress (§7). Until then the server action's default 1 MB body limit had been rejecting most phone files.
4. ✅ **Talk and admin.** Comments with replies, per-person discussion (Talk tab), hiding, review queue, version history (History tab, with diffs) and restore via Payload, and a global *Recent changes* feed.
5. ✅ **Tree and kinship.** Kinship engine with loops and four term tables; family overrides (Admin → Kinship terms, keys shown to admins on person pages); neutral view; both words offered when a term depends on an unknown age ("Periyappa / Chithappa", with a prompt to add a birth year); interactive tree at `/tree` (`family-chart`, loops shown as toggled duplicate branches, at most two parents drawn per person).
6. ✅ **Media extras.** Android share target (installable app; WhatsApp → Share → "Add a memory"); Claude extraction of text and descriptions from photos and PDFs (needs `ANTHROPIC_API_KEY`; not yet run against the live API); search across names, nicknames, stories, articles, extracted text and transcripts at `/search`; transcription of voice notes and short videos with Workers AI Whisper plus a Claude cleanup (needs the `AI` binding or `CLOUDFLARE_ACCOUNT_ID`/`CLOUDFLARE_AI_API_TOKEN`; not yet run against the live API).
7. ✅ **Wiki UI.** Light, modern wiki look (Noto fonts for every script); main page with *On this day*, *From the archives*, *Featured* and *Recent changes*; person pages with contents, infobox, timeline of memories, categories and "mentioned in"; *Everyone* A–Z, category pages, random person, ⌘K quick search; redesigned forms with searchable people pickers; phone layouts throughout.
8. ✅ **What's missing** (`/missing`): the pre-rollout to-do list described in §8, with a lighter *Help fill in* version for members. Duplicate detection is a sound-alike name key plus `fastest-levenshtein` among siblings and partners; each duplicate links to *Merge two people* (item 11).
9. ✅ **Bulk photos.** Upload many photos or a folder with progress, browser-made thumbnails, a keyboard-driven tagging screen (people, caption with Claude's suggestion, fuzzy date, place), per-person *Photos* tab and site-wide *Photos* page with a lightbox, "Set as profile photo"; members' photos go through the review queue as one batch (§7 Bulk photos). Face recognition is out of scope.
10. ✅ **Backup and GEDCOM.** Full backup (JSON, version history, pending drafts and every file in one zip) and restore into an empty site with ids remapped, in Worker-sized steps from the admin page or from the command line (also how local data moves to the live site); Tell the wiki submissions (Undo still works after a restore) and photo thumbnails are included. GEDCOM 5.5.1 export with the neutral view and living people's privacy, and GEDCOM import through the spreadsheet import's check → import → undo (§7a). The CLI restore into the live D1/R2 over wrangler's remote bindings hasn't been run against real Cloudflare yet.
11. ✅ **Admin fast path.** Admins' changes from the wiki's forms publish straight away (with *Send to the review queue instead*), held as drafts when a change to the record is already waiting; a new relative and their links go live together or not at all. *View as a member* (or as one relative) to check what the family will see, view-only (§4).
12. ✅ **Merge two people** (`/people/merge`, admins): side-by-side comparison with suggested values, everything re-pointed from the copy, impossible trees and pending drafts refused, all or nothing, one row in Recent changes, a record of each merge with Undo (§7).

## 11. Risks and spikes to do early

- **WhatsApp voice notes on iPhone.** WhatsApp sends Ogg/Opus, and Safari playback of Ogg is unreliable. Spike: test on real iPhones. Fallback: transcode to AAC in the browser at upload time (WebCodecs or ffmpeg.wasm) and keep the original.
- **HEVC video** from iPhones may not play in Chrome on Android. Same spike, and decide whether a transcode service is worth the cost.
- **Tree layout with loops and multiple spouses.** Off-the-shelf family-tree libraries assume a pure tree. Spike `family-chart` against a custom ELK.js layout using test data that has a loop in it.
- **OpenNext on Workers.** Check bundle size and CPU time on the free plan early, then decide on Workers Paid.
- **Kinship tables.** Correctness depends on family speakers checking them.
- **Shared files nobody files.** A file shared into the app is uploaded before the member writes the post. Only the uploader can open it until it's published, and each new upload removes that member's unattached files older than a day. A nightly Workers cron (`custom-worker.ts`, 3am IST) calls `/cron/cleanup` with `CRON_SECRET` to catch everyone else; admins can also POST to it. Files referenced by a pending draft or an older version are kept, so photos awaiting review survive.
- **Kinship labels on big families.** The home and tree pages compute a label for every person separately, each walking the family graph. Fine for hundreds of people; for low thousands, compute all labels in one search from the viewer.
- **First admin.** Only `BOOTSTRAP_ADMIN_EMAIL` is ever promoted automatically, and only by signing in with Google: its account is created as an active admin at its first sign-in, and if it already exists as a pending member (it signed in before the variable was set, or a restore created it), the next Google sign-in promotes it. Set it before the first deploy; otherwise nobody can administer the site until an admin is created from the command line. Any other account created without an admin (a Google sign-in, Payload's first-register endpoint on an empty site) is forced to a pending member, whatever role it asks for; a sign-up with a password never gets the bootstrap email's rights, and a Google sign-in is an access request even when it finishes in a browser where an admin is signed in (only an admin adding the email is an invitation). The sign-in callback marks its own request with the email Google verified (`googleVerifiedEmail`, `src/auth/google.ts`), which is what the Users hook trusts: `payload-oauth2` gives every account it creates a random password, so the data can't tell a Google sign-in from a sign-up. Tested through the plugin's real callback with Google's two responses stubbed (`tests/e2e/googleSignIn.e2e.spec.ts`). In production, password sign-in is refused unless `ALLOW_PASSWORD_LOGIN=true`, so dev logins or admin-typed invitation passwords can't open the live site.
- **D1's 100-parameter limit.** D1 caps a query at 100 bound parameters and Payload binds every value of an `in` filter; Miniflare doesn't enforce it, so it only fails in production. Long id lists go through `chunks()` (`src/lib/chunks.ts`, `MAX_IN` = 40 at a time: Payload binds a relationship's ids twice, so 90 failed with "too many SQL variables"; a query that lists the ids in two filters, like an undo's "parent or child" check, takes `MAX_IN / 2`); media access checks one file at a time instead of listing every published id. Payload's own relationship population (`depth`) may batch ids internally: check on a staging D1 before loading thousands of records.
- **Edits on top of edits.** A member can't open or submit an edit while someone else's change to the same page is waiting: they'd see unreviewed content, and their draft would carry it under their name. Admins see and edit the latest version; their edit then goes to the review queue with the waiting change rather than live (§4). Publishing and rejecting check the change hasn't been edited since the admin's queue was loaded.
- **Transcription untested live (spike).** Cloudflare documents Whisper turbo's input only as base64 audio, with no list of formats and no size limit. Its options and output (`vad_filter`, `transcription_info.language_probability`, `duration_after_vad`) match faster-whisper, which decodes through FFmpeg, so Ogg/Opus and MP4 should work, but that is inferred. Send a real WhatsApp voice note and a phone video once before relying on it; if a format is rejected, the upload is kept and the error (Workers AI's code and message) is logged. Files over 10 MB are skipped with a log line.
- **Long voice notes vs `waitUntil`.** On Workers, background work gets 30 seconds after the response. Whisper plus the Claude cleanup hasn't been timed; short notes should fit, but a long one may be cut off, most likely during the cleanup (the raw transcript is saved first, so it survives). Move transcription to a Queue consumer if that happens in practice.
- **Bulk photos at scale (spike).** Tested locally with a handful of photos. Untested: a few hundred photos from a phone on mobile data, Miniflare vs. real R2 for the thumbnail `put`, and the review queue with hundreds of rows in one batch. D1 allows at most 100 bound parameters per query (Miniflare doesn't enforce it), so photo code never builds an unbounded `id in [...]` list (it uses `chunks()`/`MAX_IN`); `readMedia` still does (§4, being reworked). Payload logs "Image resizing is enabled … but sharp not installed" at start-up: expected, the thumbnail size exists only so Payload stores, serves and deletes the browser-made thumbnail.
- **Large photos for Claude.** The API takes images up to 5 MB and Workers have no `sharp`, so the upload forms shrink photos over 1.5 MB in the browser (2560 px long edge, JPEG). HEIC and other formats the browser can't draw go up as they are and are skipped by extraction if too big. Re-encoding drops EXIF data, including location and the date taken.
- **Direct uploads untested on Cloudflare (spike).** They're tested against Miniflare's local R2 only. On the real Worker, check a 1–2 GB phone video over mobile data (about 205 part requests, each holding 10 MiB in memory); seeking in a big video, which needs Range requests (`@payloadcms/storage-r2` serves ranges on Workers but not in Miniflare), especially in iPhone Safari; and a form with several photos near the 25 MB server action limit against the Worker's 128 MB memory. Cancelled uploads are aborted at once; R2 drops any other unfinished multipart upload after 7 days. The Android share target still posts files through the Worker, so a WhatsApp video over 100 MB gets Cloudflare's 413: save it and pick it in *Share a memory* instead.
- **D1 foreign keys vs. table rebuilds (verified 2026-10-25).** D1 can't switch foreign keys off: `PRAGMA foreign_keys=OFF` is ignored, and `defer_foreign_keys` doesn't stop `ON DELETE` actions. Drizzle's SQLite table rebuild (create `__new_x`, copy, drop, rename) therefore fires `ON DELETE SET NULL` on every table pointing at `x`; rebuilding `people` would null every parent link. Rules:
  - Payload's automatic schema push is **off**, even in dev (`push: false`). Every schema change is a migration.
  - `tests/unit/migrations.spec.ts` fails on any migration that rebuilds a table, unless the file carries `fk-safe: reviewed` after its references have been backed up and restored by hand.
  - Prefer additive changes (new nullable columns) that drizzle can do with `ALTER TABLE ADD`. Avoid changing a column's default or nullability on a referenced table.
- **Tell the wiki untested live.** It has only run against a sample answer. Check a real WhatsApp thread, a scanned register and a horoscope before loading the family's history with it: matching quality, how often it flags uncertainty, time per read, and cost (the family list is sent with every read and cached for 5 minutes). Very large families make the list long; it is one line per person.
- **Required relationships and deletes.** Payload's foreign keys are `ON DELETE SET NULL`, so deleting something a *required* relationship points at fails in SQLite. Entries delete their comments first; people and accounts refuse to delete while referenced, with a plain message.

---

## 12. Open questions

- **Display policy** for adoption, divorce and multiple marriages (the neutral view is temporary).
- **Rollout:** when relatives get invited.
- **Transcription quality:** Workers AI Whisper is the engine for now. Check it on real family voice notes, especially Kannada, Malayalam and code-mixed speech; an Indic speech-to-text service (Sarvam, Google) can replace it later, since the audio is kept and re-transcribing only rewrites the two transcript fields.
- **Storage budget** for video. Files are capped at 2 GB (`DIRECT_UPLOAD_MAX` in `src/lib/uploadRules.ts`); raise or lower it once real use shows what R2 costs.
- **Static HTML snapshot** (later), next to the backup zip and GEDCOM (§7a).
- **Notifications:** none in v1. Revisit if people stop coming back.
