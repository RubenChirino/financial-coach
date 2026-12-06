# Contributing

Thanks for considering a contribution. This project aims to be a calm, well-crafted tool that people trust with sensitive financial data, so the bar for changes is high — not because we want to gatekeep, but because bugs here can leak PII.

## Ground rules

1. **Privacy first.** Any change that adds outbound network calls, telemetry, or persisted data requires explicit discussion in an issue first.
2. **No secrets, ever.** `.env.local` stays on your machine. The [pre-commit hook](#pre-commit-hook) scans every commit with gitleaks, and CI scans the whole history.
3. **Test what you change.** Crypto, redaction, categorization, and bank-sync logic must ship with tests.
4. **i18n lockstep.** Any user-facing string added to `src/messages/es.json` must also go into `en.json`.

## Understanding the codebase

Before your first change, skim **[ARCHITECTURE.md](ARCHITECTURE.md)**. It explains
the two runtime modes, where business logic lives (`src/lib/*`), the
server/client boundary rules (and the serialization pitfalls that have bitten us
in production), and the security model your change has to respect.

## Dev setup

```bash
git clone https://github.com/rubenchirino/financial-coach
cd financial-coach
cp .env.example .env.local                          # fill in APP_SECRET
pnpm install
pnpm db:migrate
pnpm db:seed                                         # optional: synthetic data for local dev
pnpm dev
```

### Pre-commit hook

The hook in [`.githooks/pre-commit`](.githooks/pre-commit) runs gitleaks, Biome
and the typecheck before each commit. Turn it on once per clone:

```bash
git config core.hooksPath .githooks
```

It needs Docker. Only the hook script runs on your machine, and it calls only
`git` and `docker`. The checks run in the hardened containers of
[`compose.hooks.yaml`](compose.hooks.yaml) against a snapshot of the staged
files, never your working tree, so `.env.local` is never mounted:

- non-root user, read-only root filesystem, all capabilities dropped,
  `no-new-privileges`, pids/memory/CPU limits, images pinned by digest;
- dependencies install from the lockfile, with no dependency scripts, in the
  only step that has network;
- gitleaks, lint and typecheck run with no network and no secrets.

If Docker isn't running, the hook stops and says so. CI runs the same checks on
every pull request.

The hook scans the staged diff, not git history, so `.gitleaksignore` (whose
fingerprints name a commit) doesn't apply to it. To let a reviewed false
positive through, end that line with a `gitleaks:allow` comment.

Requirements: Node.js 24 LTS, pnpm 12+. `.nvmrc` pins the Node version if you use nvm or fnm.

Useful scripts: `pnpm test` (Vitest), `pnpm db:studio` (Drizzle Studio),
`pnpm lint:fix` (Biome), `pnpm eval:invest` (the Investments analysis prompt
on synthetic scenarios against the configured model; not part of CI).

## Branching & commits

- Branch from `main`. Branch names: `feat/short-topic`, `fix/short-topic`, `docs/...`, `chore/...`.
- Use [Conventional Commits](https://www.conventionalcommits.org/): `feat(advisor): stream responses from Ollama`.
- We recommend signing commits (`git commit -S`). GitHub's "Verified" badge is nice.

## Pull requests

Small and focused beats big and sprawling. A good PR:

- Does one thing.
- Updates tests for the changed code.
- Updates docs/i18n if user-visible.
- Passes CI: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm gitleaks`, `pnpm build`.
- Has a description explaining **why**, not just **what**.

The PR template walks you through the checklist.

## Recommended GitHub branch protection

For maintainers of forks or production deployments, we recommend enabling on `main`:

- Require a pull request before merging.
- Require status checks: `ci / test`, `ci / typecheck`, `ci / lint`, `ci / gitleaks`.
- Require signed commits.
- Require linear history.
- Do not allow force pushes.

## Code of Conduct

By participating, you agree to the [Code of Conduct](CODE_OF_CONDUCT.md).

## Questions?

Open a [discussion](https://github.com/rubenchirino/financial-coach/discussions) or an issue. For security issues, follow [`SECURITY.md`](SECURITY.md).
