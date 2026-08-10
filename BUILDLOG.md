# BUILDLOG — read before building or deploying ANYTHING

Mandatory for every agent/session that builds or ships artifacts. Two parts:
the rules (stable), then the dated log (append-only, newest first). After any
build or deploy, append an entry: date, version, what was built, how verified,
where deployed.

## Rules

1. **Windows installers: never run bare `electron-builder` for a release.**
   The build Mac is Apple Silicon — a bare run produces an ARM64 app that
   installs NOTHING on customer x64 machines (see log entry 2026-08-08).
   Use `pnpm --dir hud run dist:win` — it forces `--win --x64` and runs the
   arch verifier (`hud/scripts/verify-win-artifact.mjs`).
2. **Verify before upload, always**: `node hud/scripts/verify-win-artifact.mjs`
   must print OK for every Windows exe in `hud/dist-app/`. It parses the PE
   header of the packed `JARVIS HUD.exe` inside the installer's `app-64.7z` —
   filename and build host prove nothing.
3. **Testing in the Windows-on-ARM VM proves nothing about x64.** The VM runs
   arm64 payloads happily — the exact blind spot that shipped the 2026-08-08
   incident. A Windows release needs an x64 check (the verifier at minimum).
4. **Upload = instant release.** `PUT /admin/bundle/:filename` (curl -T, admin
   token in `landing/server/.env`) goes live immediately — personal download
   links always serve the newest matching file by mtime. There is no staging.
   Filenames must match `jarvis-hud-<ver>-win-x64.exe` /
   `jarvis-hud-<ver>-mac-universal.dmg`.
5. **Version-bump every rebuild that ships**, even a rebuild of "the same"
   release: telemetry (`onboarding_events.app_version`) and support threads
   can't tell two different binaries with one version apart.
6. **A release isn't done until support knows** (repo-root CLAUDE.md rule):
   `support/releases/vX.Y.Z.md`, `support/PRODUCT-STATE.md`, check
   `support/BUGS.md` for customers waiting on the fix.
7. Mac: DMG is signed (Developer ID + hardened runtime); Windows exe is still
   unsigned (SmartScreen warning expected; signing is on the backlog —
   `support/BUGS.md`).

## Log

### 2026-08-09 — landing site (no product version change)
- **Changes**: analytics dashboard's Page events table now shows seconds in
  timestamps ("08/08/2026 17:07:43 LA" instead of "17:07"). One file,
  `landing/server/dashboard.js`: `shortDate()` gained an optional
  `{ seconds }` flag (`timeStyle: 'medium'` vs `'short'`, same en-GB locale,
  LA timezone, comma-strip and " LA" suffix), used only by the events call
  site in `activityHtml()`; the other three call sites keep the short format.
- **Review**: `codex review --uncommitted` — no findings ("correctly scoped to
  recent activity timestamps while preserving existing formatting for all
  other callers"). Server tests green first: 120/120 (node 22).
- **Deploy**: DONE 2026-08-09 ~02:52 CEST — commit `7848826` pushed to
  `origin/main` (push-to-deploy still broken, push is inert), then
  `railway up --detach` from `landing/`; deployment `b3ed9bca` SUCCESS.
  This push also carried the three previously local-only commits
  (`6c6d660`, `546f9b8`, `ba6bd9f` — guides + goals work already deployed).
- **Verified**: https://jarvis-agent.tech/ 200; `/api/stats` 200
  (`{"sold":27,…}`). Dashboard is auth-gated; format change covered by the
  green test suite and Codex's format probe (`05:34:56 LA`).

### 2026-08-09 — v1.3.11 (source bundle only)
- **Changes**: the setup wizard's API-key step now points customers at the
  2-minute key guide. One line under the key field: "Don't have a key yet?
  2-minute guide: jarvis-agent.tech/guides/api-keys". Rather than duplicating
  the copy per frontend, the line is plumbed as an optional `SecretPromptGuide`
  ({text, linkText, url}) on `SetupIO.promptSecret` — declared in
  `setup/src/io.ts` (re-exported from `engine.ts`), passed through
  `setup/src/ui.ts`, and supplied once by `setup/src/steps/model.ts` (the
  `KEY_GUIDE` constant, on both the first prompt and the retry-loop prompt).
  The terminal wizard prints it in gray above the prompt in
  `setup/src/terminal-io.ts` (before the TTY/non-TTY split, so raw-mode secret
  reading is untouched); the HUD wizard carries it on the `secret` prompt in
  `hud/src/setup-protocol.ts` + `hud/src/setup-host.ts` and renders it under
  the input via a new `guideLine()` in `hud/src/setup-renderer.ts`, styled by a
  new `.field-guide` rule in `hud/src/setup.html` (muted `--dim`, mirroring the
  `.finish .support` line added in v1.3.10). The Slack token prompts pass no
  guide, so the line appears on the model key only. The link is an anchor with
  **no href** — the setup page is a file:// page and `hud/src/main.ts` has no
  `setWindowOpenHandler`/`will-navigate` guard, so a real href would let a
  middle-click navigate the wizard window; click and Enter/Space call
  `bridge.openExternal` → IPC `shell:open-external` → `shell.openExternal`
  (http/https only), same path the log's existing links use.
  `README.md` "Accounts and keys" gained a "New to API keys? Follow the
  2-minute guides: https://jarvis-agent.tech/guides/api-keys" line above the
  table plus a per-provider `[2-minute guide]` link in the Anthropic,
  OpenRouter and OpenAI "Get your key" cells (console URLs kept). Versions
  bumped 1.3.10 → 1.3.11 in lockstep: `hud/package.json`, `setup/package.json`,
  `hud/build/jarvis-content.json` (the `resources.test.ts` invariant).
- **Review**: `codex review --uncommitted` — no findings ("guide data
  propagates correctly through both setup frontends… version markers remain
  synchronized"). A second focused `codex-exec -s read-only` review aimed at
  the file:// navigation risk, prompt scoping, raw-mode TTY handling, dry-run
  behaviour and README table validity: "No concrete defects found."
- **Build**: `node scripts/build-bundle.mjs --src ../../jarvis --version 1.3.11`
  from `landing/server`. Tests green first: 94 setup, 59 HUD.
- **Verified**: zip unpacked to a temp dir — `KEY_GUIDE` present in
  `setup/src/steps/model.ts` and `setup/dist/steps/model.js`; the gray print in
  `setup/src/terminal-io.ts` + `setup/dist/terminal-io.js`; `guideLine()` and
  `openExternal(guide.url)` in `hud/src/setup-renderer.ts` +
  `hud/dist/setup-renderer.js`; `.field-guide` CSS in `hud/src/setup.html`;
  all four README guide links present; `hud/package.json`, `setup/package.json`
  and the content marker all read 1.3.11.
- **Deploy**: DONE 2026-08-09 ~00:22 CEST — `PUT /admin/bundle/jarvis-v1.3.11.zip`
  returned 200 `{"ok":true,"filename":"jarvis-v1.3.11.zip","bytes":1035435}`.
  Prod `/data` confirmed over `railway ssh`: `jarvis-v1.3.11.zip` is the newest
  `jarvis-v*.zip` by mtime (2026-08-08 22:22:32 UTC), so `/download/:token`
  serves it; sha256 matches the local build (`817956e6…9fce05`). No customer
  download token was used.
- **Unchanged**: Mac DMG stays at 1.3.8 and the Windows exe at 1.3.9 — neither
  was rebuilt. Both pick up the guide line at their next installer release.
- **Depends on**: the `/guides/api-keys` hub and the three provider pages being
  live on the landing site (deployed separately). The wizard link is dead until
  they ship.

### 2026-08-08 — landing site (no product version change)
- **Changes**: human-support promise in two places. New FAQ entry "What if I get
  stuck?" in `landing/index.html` section 07, immediately after "What if it's not
  for me?"; matching entry added to the source of truth
  `support/faq/faq.md` (its "Last synced with site" bumped to 2026-08-08). And a
  "PS — replies to this email come straight to me, not a ticket system…"
  paragraph appended to the license email body in
  `landing/server/email.js` (`sendDownloadEmail`, plain-text template literal).
  Purely additive; no Stripe/webhook/download-link logic touched.
- **Review**: `codex review --uncommitted` from `landing/` — zero findings on
  these two files (its 4 findings were all against unrelated in-progress
  dashboard/goals work sitting uncommitted in the same tree). A second focused
  `codex-exec -s read-only` review of `git diff -- index.html server/email.js`:
  "No findings. The diff is clean."
- **Deploy**: DONE 2026-08-08 ~13:36 CEST — `railway up --detach` (per
  `support/faq/README.md`; GitHub push-to-deploy is broken). Deployed from a
  throwaway git worktree at commit `b82a456` so the unrelated uncommitted
  dashboard/goals work in the main tree was NOT shipped. Worktree removed after.
- **Verified**: https://jarvis-agent.tech/ 200 and now serves the new
  `<details>` block as the 7th and last FAQ entry, text and markup exact;
  `/api/stats` 200 (`{"sold":26,…}`) and `/privacy` 200, so the server is
  healthy. No test purchase triggered, no customer download token used.
- **Note**: commit `b82a456` is local-only — deliberately not pushed to
  `origin/main`, since the repo's GitHub deploy trigger is known-broken and a
  push could replace this good deployment with a failing build.

### 2026-08-08 — v1.3.10 (source bundle only)
- **Changes**: the setup wizard's failure screen now points customers at a human.
  One line, beneath the failed-step error/fix list: "Stuck? Email
  jarvis.agent.tech@pm.me — a real person reads and answers." Added to both
  wizard frontends — the HUD wizard (`hud/src/setup-renderer.ts` `renderFinish`,
  failed branch only, styled by a new `.finish .support` rule in
  `hud/src/setup.html`) and the terminal wizard (`setup/src/cli.ts`, printed
  after the summary when `result.failed`). Versions bumped to 1.3.10:
  `hud/package.json` (1.3.9 →), `setup/package.json` (1.3.8 →), and
  `hud/build/jarvis-content.json` (1.3.8 →) — the content marker had drifted
  out of lockstep with the HUD version in v1.3.9, which was failing the
  `resources.test.ts` invariant; bumping it restores a green suite.
- **Review**: `codex review --uncommitted` — no findings.
- **Build**: `node scripts/build-bundle.mjs --src ../../jarvis --version 1.3.10`
  from `landing/server` (runs `pnpm install --frozen-lockfile` + `pnpm -r build`,
  then the secret scan). Tests green first: 94 setup, 59 HUD.
- **Verified**: zip unpacked to a temp dir — the support line is present in
  `setup/src/cli.ts`, `setup/dist/cli.js`, `hud/src/setup-renderer.ts`, and
  `hud/dist/setup-renderer.js`; the `.finish .support` CSS is in
  `hud/src/setup.html`; `hud/package.json`, `setup/package.json`, and the
  content marker all read 1.3.10.
- **Deploy**: DONE 2026-08-08 ~13:32 CEST — `PUT /admin/bundle/jarvis-v1.3.10.zip`
  returned 200 `{"ok":true,"filename":"jarvis-v1.3.10.zip","bytes":1031643}`.
  Prod `/data` confirmed over `railway ssh`: `jarvis-v1.3.10.zip` is the newest
  `jarvis-v*.zip` by mtime, so `/download/:token` serves it; sha256 matches the
  local build (`dc42bc5b…68e288`). No customer download token was used.
- **Unchanged**: Mac DMG stays at 1.3.8 and the Windows exe at 1.3.9 — neither
  was rebuilt. Both pick up the support line at their next installer release.

### 2026-08-08 — v1.3.9 (hotfix for broken v1.3.8 Windows installer)
- **Incident**: `jarvis-hud-setup-1.3.8-win-x64.exe` shipped with an
  ARM64-only payload (`app-arm64.7z`, no `app-64.7z`) — bare `electron-builder`
  on the Apple Silicon host + manual rename to the `-win-x64` name the upload
  route requires. On x64 machines it installed only the uninstaller; customers
  hit "Missing Shortcut — Windows is searching for JARVIS HUD.exe". Telemetry
  confirms zero packaged win32-x64 runs ever. Full post-mortem:
  `hud/INCIDENT-260808-win-installer-arm64.md`. Affected: Scott Reed, Poran
  Singh, Ventsislav (notify on release — support/BUGS.md).
- **Changes**: `hud/package.json` `dist:win` (arch-explicit + verifier),
  `hud/scripts/verify-win-artifact.mjs` (new guardrail), CI Windows job now
  `--x64` + verification gate. Version bumped 1.3.8 → 1.3.9.
- **Build**: `corepack pnpm run dist:win` in `hud/`; verifier must pass;
  broken 1.3.8 artifacts parked in `/tmp/jarvis-bad-138/`.
- **Deploy**: DONE 2026-08-08 ~11:59 CEST — built with `dist:win` (verifier
  passed: PE32+ x86-64), uploaded via `PUT /admin/bundle/` (200 OK,
  94,182,218 bytes), download route confirmed serving
  `jarvis-hud-setup-1.3.9-win-x64.exe`. Mac stays on the 1.3.8 DMG
  (unaffected). Support notes: `support/releases/v1.3.9.md`; customers
  notified per `support/BUGS.md`. Repo changes still uncommitted at deploy
  time (package.json 1.3.9, dist:win, verifier, CI gate, incident doc) —
  commit them.

### Backfill — earlier releases (for context)
- v1.3.8 (2026-08-07 14:33): onboarding telemetry in setup wizard. Mac DMG
  fine; Windows exe was the broken arm64 build above.
- v1.3.7 (2026-08-07 13:01): removed Skip/demo from customer wizard. Windows
  x64 build was healthy (verifier-checked retroactively).
- v1.3.6 (2026-08-07 09:39): wizard paste accessibility + interrupted-setup
  resume. Windows x64 healthy (verifier-checked retroactively).
