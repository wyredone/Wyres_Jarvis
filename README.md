# JARVIS

Self-hosted AI chief-of-staff system with a desktop HUD, multi-agent profiles, setup automation, integrations, and local configuration.

JARVIS is built around a private distribution of [Hermes Agent](https://github.com/NousResearch/hermes-agent), pinned to `v2026.7.1`, with a TypeScript setup system and Electron desktop HUD.

## Overview

JARVIS provides a local AI staff environment designed to run using your own API keys and machine configuration.

| Agent | Role | Primary responsibility |
| --- | --- | --- |
| **Jarvis** | Chief of staff | Coordination, briefs, delegation, approvals |
| **Sarah** | Support | Inbox triage, reply drafting, support metrics |
| **Tom** | Developer | Repository work, planning, bug fixes, testing |
| **Bobby** | Media buyer | Advertising analysis, ROAS reporting, proposed budget changes |
| **Scout** | Research | Market monitoring, research, change detection |
| **Ava** | Content | Hooks, drafts, posting cadence |

The **JARVIS HUD** is the desktop command center for interacting with Jarvis, viewing agent activity, reviewing session history, running setup, and managing local configuration.

## Requirements

### Required

- **Node.js 22 or newer**
- **pnpm 9.x** (`packageManager` is pinned to `pnpm@9.15.0`)
- One supported AI provider API key:
  - Anthropic
  - OpenRouter
  - OpenAI

### Supported platforms

- Windows 10/11
- macOS
- Linux
- Headless Linux/VPS for terminal-based operation

Voice functionality is not currently available on Windows.

### Optional integrations

- Slack
- Gmail / IMAP-compatible email
- Stripe
- Meta Ads
- RevenueCat
- Postiz
- Claude Code

Integration instructions live in `playbooks/`.

## Quick start

Clone or unzip the repository, open a terminal in the project root, and run:

```sh
npm install --global pnpm
pnpm install --frozen-lockfile
pnpm run hud
```

On a machine without an existing JARVIS profile, the HUD opens in first-run setup mode.

For terminal-only setup:

```sh
pnpm -r build
pnpm run wizard
```

To build and install the desktop HUD:

```sh
pnpm run install-app
```

## Windows quick start

From PowerShell:

```powershell
cd D:\Projects\Wyres_Jarvis
corepack enable
pnpm install --frozen-lockfile
pnpm run hud
```

If `pnpm` is unavailable after enabling Corepack:

```powershell
npm install --global pnpm
```

Then reopen PowerShell and retry.

## Project architecture

```text
Wyres_Jarvis/
├─ setup/                 TypeScript setup wizard and installer logic
├─ hud/                   Electron desktop application
├─ agents/                Agent/profile distributions
├─ playbooks/             Optional integration guides
├─ slack/                 Slack application manifest/configuration
├─ demo/                  Demo-mode data
├─ examples/              Example projects and test material
├─ package.json           Workspace scripts
└─ pnpm-lock.yaml         Locked dependency graph
```

### `setup/`

The setup package handles machine checks, Hermes installation/configuration, environment setup, profile creation, command execution, and installation workflows.

Important commands:

```sh
pnpm --dir setup run build
pnpm --dir setup run test
pnpm --dir setup run dev
```

The package requires Node.js `>=22`.

### `hud/`

The HUD is an Electron application that uses the setup package and packages agent/playbook/demo content with the desktop application.

Important commands:

```sh
pnpm --dir hud run build
pnpm --dir hud run test
pnpm --dir hud run smoke
pnpm --dir hud run dev
```

Windows package build:

```sh
pnpm --dir hud run dist:win
```

## Root commands

| Command | Purpose |
| --- | --- |
| `pnpm run wizard` | Build and launch the terminal setup wizard |
| `pnpm run hud` | Build and launch the Electron HUD |
| `pnpm run install-app` | Build setup + HUD and run application installer |
| `pnpm -r build` | Build workspace packages |
| `pnpm -r test` | Run workspace tests |

## Development workflow

Install exact locked dependencies:

```sh
pnpm install --frozen-lockfile
```

Build everything:

```sh
pnpm -r build
```

Run tests:

```sh
pnpm -r test
```

Run the HUD smoke test:

```sh
pnpm --dir hud run smoke
```

Before committing changes, a useful minimum validation sequence is:

```sh
pnpm install --frozen-lockfile
pnpm -r build
pnpm -r test
pnpm --dir hud run smoke
```

## Security model

JARVIS can perform privileged actions such as executing local commands, configuring software, reading environment configuration, and connecting to optional third-party services. Treat the project as privileged desktop software.

### Command execution

The setup system uses Node's `child_process.spawn` / `spawnSync` for local commands. On Windows it contains explicit handling for `.cmd` / `.bat` shims and PowerShell execution.

Review any new command-execution path carefully. Prefer direct executable invocation with an argument array instead of shell interpolation whenever possible.

### Secrets

API keys and service credentials should be stored only in local environment/profile configuration.

Do **not** commit:

```text
.env
.env.*
API keys
OAuth tokens
GitHub tokens
private keys
passwords
service credentials
```

The setup code includes secret-redaction support for command output. New logging code should preserve that behavior and should never dump the complete process environment.

### External downloads

For installer/download changes:

1. Pin versions whenever possible.
2. Prefer HTTPS sources controlled by the upstream project.
3. Verify checksums/signatures when available.
4. Never silently execute an unverified downloaded binary.

### Electron security

When modifying the HUD:

1. Keep privileged Node/system functionality in the Electron main process or tightly controlled preload APIs.
2. Do not expose unrestricted process execution to renderer code.
3. Validate IPC payloads before processing them.
4. Restrict navigation and external URL handling.
5. Use least privilege for filesystem access.

## Configuration and profiles

After setup, personalize the JARVIS profile knowledge directory.

macOS/Linux default:

```text
~/.hermes/profiles/jarvis/knowledge/
```

Windows default:

```text
%LOCALAPPDATA%\hermes\profiles\jarvis\knowledge\
```

If `HERMES_HOME` is explicitly configured, use:

```text
<HERMES_HOME>/profiles/jarvis/knowledge/
```

Common files include:

| File | Purpose |
| --- | --- |
| `product.md` | Product/business details |
| `targets.md` | Revenue/business targets |
| `sarah/faq.md` | Support FAQ |
| `sarah/refund-policy.md` | Refund policy |
| `bobby/account.md` | Advertising account details |
| `bobby/limits.md` | Advertising limits |
| `scout/sources.md` | Research sources |
| `tom/repos.md` | Repositories Tom may access |
| `ava/style.md` | Content style |
| `ava/cadence.md` | Publishing cadence |

Scheduled jobs ship disabled. Review and enable only the jobs you want after configuration is complete.

## Accounts and API keys

Only one AI model provider is required for basic setup. Other integrations are optional.

| Service | Purpose | Required? | Guide |
| --- | --- | --- | --- |
| Anthropic | AI provider | One provider required | `playbooks/models.md` |
| OpenRouter | AI provider | One provider required | `playbooks/models.md` |
| OpenAI | AI provider | One provider required | `playbooks/models.md` |
| Slack | Mobile/chat control | Optional | `playbooks/slack.md` |
| Email | Support mailbox | Optional | `playbooks/email.md` |
| Stripe | Revenue metrics | Optional | `playbooks/stripe.md` |
| Meta Ads | Ad performance | Optional | `playbooks/meta-ads.md` |
| RevenueCat | Subscription metrics | Optional | `playbooks/revenuecat.md` |
| Postiz | Social scheduling | Optional | `playbooks/postiz.md` |
| Claude Code | Development integration | Optional | `playbooks/claude-code.md` |

## Demo mode

The HUD contains a demo mode that loads sample business data from `demo/` so the interface can be evaluated without using real operational data.

Demo content should remain clearly identified as sample data and should never be mixed with production metrics.

## Setup telemetry

The setup wizard may report anonymous setup telemetry such as installation ID, operating system, application version, completed/failed wizard steps, and selected AI provider.

Disable setup telemetry with:

```sh
JARVIS_NO_TELEMETRY=1
```

Do not include API keys, personal content, passwords, or business data in telemetry.

## Troubleshooting

### HUD does not start

Build packages directly and inspect the error output:

```sh
pnpm -r build
pnpm run hud
```

### Dependencies appear inconsistent

Delete local dependency artifacts and reinstall from the lockfile.

PowerShell:

```powershell
Remove-Item -Recurse -Force node_modules -ErrorAction SilentlyContinue
pnpm install --frozen-lockfile
```

### Setup needs to be reopened

```sh
pnpm run hud -- --setup
```

### Desktop application was not installed

```sh
pnpm run install-app
```

### Slack does not respond

Verify `SLACK_ALLOWED_USERS` in the profile `.env` contains the correct Slack member ID.

### HUD chat returns HTTP 401

Verify the HUD API key matches `API_SERVER_KEY` in the JARVIS profile `.env`.

### Scheduled jobs do not run

Scheduled jobs are disabled by default. Check the Hermes cron configuration before assuming setup failed.

### Windows command/path problems

Check the effective versions and executable paths:

```powershell
node --version
pnpm --version
git --version
where.exe node
where.exe pnpm
where.exe git
```

Node.js must be version 22 or newer.

For detailed manual setup and recovery instructions, see `SETUP.md`.

## Testing checklist

Before releasing a change:

- [ ] Install dependencies from `pnpm-lock.yaml`
- [ ] Build `setup`
- [ ] Run `setup` tests
- [ ] Build `hud`
- [ ] Run `hud` tests
- [ ] Run HUD smoke test
- [ ] Verify Windows command/path handling if system execution changed
- [ ] Verify no secrets or `.env` files were committed
- [ ] Verify installer/download source changes are pinned and reviewed

## Repository map

| Path | Purpose |
| --- | --- |
| `setup/` | TypeScript setup wizard |
| `hud/` | Electron HUD |
| `agents/` | Staff/profile distributions |
| `slack/` | Slack app manifest |
| `playbooks/` | Integration recipes |
| `demo/` | Sample/demo data |
| `examples/sample-app/` | Example Express application |

## License

The JARVIS distribution is proprietary and licensed to the purchaser for use in businesses they own and operate. Redistribution, resale, or deployment for unrelated companies requires a separate agreement.

Hermes Agent remains licensed separately under its upstream MIT license.
