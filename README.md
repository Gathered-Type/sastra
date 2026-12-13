# Sastra

Sastra is a project planner for publishing and translation teams: books,
articles, podcasts, and video series move through their stages with clear
ownership; rights, budgets, print runs, and funding are tracked with blockers;
correspondence with publishers and printers lands in one place; and built-in
AI agents draft, extract, and summarize so the team spends less time on
administration. The interface uses plain language and one term per idea.

Sastra is **free software under the AGPL-3.0**. You can self-host it, or let
[Sastra Cloud](https://sastra.cloud) host it for you. The public release
includes the full application and defaults for self-hosting.

## Launch Sastra with your AI agent

Start with one publishing project. Your team can plan work without an AI subscription. You’ll need a domain, an email provider and private file storage.

You own the hosting account and pay the provider directly. Copy this prompt into an AI coding agent that can run commands.

```text
Help me launch Sastra from https://github.com/Gathered-Type/sastra
Read AGENTS.md and setup/README.md. Ask about my domain, budget and region.
Compare my existing hosting, if any, with a low-cost server. Estimate the
monthly bill including backups and email. Use Coolify or Docker in my account.
Ask before spending money, changing DNS or making the site public.
Keep secrets out of chat. Help me connect email and private file storage. Leave
paid AI features off.
Check sign-in, storage and backups. Show me how to restart and update it.
If we fix a setup problem others may face, offer to draft a pull request. Keep
our details private and ask before sharing anything.
```

**Prefer to do it yourself?** [Set up Coolify](setup/README.md#recommended-for-a-dashboard), [use Docker with automatic HTTPS](setup/README.md#alternative-for-one-vps-without-a-dashboard) or [try it locally](setup/README.md#optional-local-trial) before renting a server.

<details>
<summary>Instructions for AI agents</summary>

Read [AGENTS.md](AGENTS.md) and the [setup guide](setup/README.md) first. Preserve existing installations. For a new server, prepare private settings with `node setup/host.mjs YOUR_HOSTNAME --json`. After the owner fills in missing values, add `--check` to validate them. For a local trial only, use `node setup.mjs check --json`, then `node setup.mjs start --json`. Verify a running trial with `node setup.mjs verify --json`. Keep credentials in private settings.

</details>

**Help other teams.** Did you make setup easier or fix a bug? Your agent can [prepare a pull request](CONTRIBUTING.md) for you to review. For example, you could share a fix for a task that loses its due date when reassigned while keeping the project names, manuscripts and team assignments private.

## Connect your AI to a running workspace

Ask ChatGPT or Grok how far along a translation is. A manager or admin can
[connect an assistant](./content/help/ai-assistant-connector.md) on a plan
that supports custom MCP connections. Each connection starts with access to
project progress and payment details. Check your team’s sharing policy first.

To let your assistant propose assignments, open **Settings → AI connector →
Your assistants**. Choose **Edit permissions** for that connection and enable
**Tasks**. Ask it to assign a glossary review, then check the project, teammate
and date before approving. See the [walkthrough and prompts](https://gatheredtype.com/field-guide/#connect-planner).

## Self-host

The quickest path is the Compose bundle: Postgres, the app, migrations, and a
scheduler on one server.

```bash
mkdir sastra && cd sastra
curl -fsSLO https://raw.githubusercontent.com/Gathered-Type/sastra/main/deploy/compose/docker-compose.yml
curl -fsSL  https://raw.githubusercontent.com/Gathered-Type/sastra/main/deploy/compose/.env.example -o .env
# fill in .env, then:
docker compose up -d
```

Guides for [Docker Compose](./docs/self-hosting/compose.md),
[Coolify](./docs/self-hosting/coolify.md), and [Railway](./docs/self-hosting/railway.md),
plus the full [environment reference](./docs/self-hosting/environment.md), are in
[`docs/self-hosting/`](./docs/self-hosting/README.md). Container images are
published at `ghcr.io/gathered-type/sastra` for `linux/amd64` and `linux/arm64`.
See [upgrading an existing installation](./docs/self-hosting/compose.md#upgrading)
and [verifying a release image](./docs/self-hosting/compose.md#verify-a-release-image).

You need PostgreSQL 18 or newer with `pgvector`, an S3-compatible bucket, an email provider
(Resend or SMTP), and optionally an OpenRouter key for the AI features.
Optional database backups use a separate private bucket; see
[Database backups](./docs/self-hosting/database-backups.md).
Without an AI key, manual planning and tracking work, while the assistant,
AI planning, document extraction, drafting, and summaries are unavailable.

For managed Postgres, we recommend [Neon](https://neon.com). You host the
Sastra app on your own server or platform, and Neon manages the database. See
the [Neon setup guide](./docs/self-hosting/neon.md) for the ready-made Compose
bundle, `pgvector`, secure connections, and migrations.

## Sastra Cloud

One flat plan per workspace with hosting, a ready correspondence address,
backups, upgrades, included AI credits, and support. See
[sastra.cloud](https://sastra.cloud). The hosted service adds operations, not
features; the application is this repository.

## Stack

- **Next.js 16** (App Router) + React 19 + TypeScript
- **Tailwind v4** + **shadcn/ui** (Base UI), dark mode
- **PostgreSQL 18** + **Drizzle ORM**, `pgvector` for semantic search
- **Better Auth** (password, magic link, passkeys)
- Email through **Resend** or **SMTP**; inbound mail by IMAP or webhook
- Files on any **S3-compatible** bucket
- AI through **OpenRouter** with per-task model choice

## Local development

Use the Node.js version pinned in [`.nvmrc`](./.nvmrc) and pnpm 10.32.1.
See [local setup](./CONTRIBUTING.md#local-setup) for installation commands.

```bash
docker compose up -d      # Postgres (pgvector), Mailpit (http://localhost:8025), MinIO
cp .env.example .env      # defaults already target the local containers
pnpm install
pnpm db:migrate && pnpm db:seed
pnpm dev                  # http://localhost:3243
```

The development bundle pins PostgreSQL 18.6 with pgvector 0.8.6.

`/login` shows **Create the first admin** on an empty database. Useful commands:

| Command | What |
|---|---|
| `pnpm typecheck` · `pnpm lint` · `pnpm test` · `pnpm build` | what CI runs |
| `pnpm typecheck:tsc` | compare tsrs results with the official TypeScript 7 compiler |
| `pnpm db:generate --name <name>` | write a migration after editing `lib/db/schema/` |
| `pnpm ai:map` | regenerate the `.ai/` context index after route or schema changes |
| `pnpm agent-browser:open /dashboard` | open an authenticated local session for UI review |

See [`CONTRIBUTING.md`](./CONTRIBUTING.md) for how to propose changes,
[`SECURITY.md`](./SECURITY.md) for reporting vulnerabilities, and
[`SUPPORT.md`](./SUPPORT.md) for where to ask questions.

## License

AGPL-3.0-only. See [`LICENSE`](./LICENSE), [`NOTICE`](./NOTICE), and the
[trademark policy](./TRADEMARKS.md) for the Sastra name and logo. The **Source** link in the
sidebar and on the sign-in screen uses the configured source repository. A
published build links to its recorded revision or release tag when available.
If you ship a different build, set `SASTRA_SOURCE_REPOSITORY_URL` to where
users can get its corresponding source.
