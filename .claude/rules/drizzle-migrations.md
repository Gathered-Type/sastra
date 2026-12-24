---
paths:
  - "lib/db/schema/**"
  - "drizzle/**"
  - "drizzle.config.ts"
description: "Drizzle schema and migration workflow"
---

# Drizzle Migrations

Schema lives in `lib/db/schema/`. Generated SQL migrations live in `drizzle/`.

## Rules

- Edit schema files first, then generate migrations with `pnpm db:generate`.
- Do not hand-edit `drizzle/meta/**` unless the user explicitly asks for migration repair.
- Keep schema changes and generated migration files in the same commit.
- Review generated SQL before trusting it.
- Use `pnpm db:migrate` to apply migrations locally.
- Do not run destructive database commands against production from an agent session.

## Old and new versions run together

A release migrates the database while the previous version still serves visitors. Every migration must
therefore work for both versions:

- Add first, remove later. Ship a new column or table together with the code that uses it. Drop or rename the
  old one in a later release, once no running version reads or writes it.
- Give a new `NOT NULL` column a default, or add it as nullable and tighten it in a later release. The previous
  version does not know the column and inserts rows without it.
- Do not narrow a type or an enum that the previous version still writes to.

If a change cannot follow this, say so in the pull request and release it at a quiet time.

## Useful checks

```bash
pnpm db:generate
pnpm db:migrate
pnpm typecheck
```

If a migration touches existing data, explain the data impact and rollback strategy before applying it.

