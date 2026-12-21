# Agent Rules

The only rule file for every session, local or cloud, and for every agent (`CLAUDE.md` imports it).
`PLANS.md` says what to build; history up to 2.3.1 is in `planning/archive/`. If a brief, a plan or
another file disagrees with this file, this file wins unless the owner says otherwise in the brief; name
the conflict in the report.

## Start of a session

- Read this file and `PLANS.md`, both in full. Read an archive file only where a milestone points to it.
- Work on exactly the milestone your brief names (or, without a brief, one row of "Open" in `PLANS.md`).
  Restate its acceptance before changing code.
- A session implements its own milestone and stops there. It never continues with the next open
  milestone, however obvious the next step looks; the owner starts the next one.
- Never start a milestone under "Owner-gated and deferred" in `PLANS.md`: M66 (Live Bridge rehearsal) and
  the soak part of M57 never without the owner; M81 only on the owner's word.

## Communication with the owner

- Reports are in German, short, result first, then the evidence: the command and the decisive line of
  its output, or `path:line`. At the end: what is done, what is open, what you need from the owner.
- Never guess a result you could not measure; say what was not checked and why. Product decisions
  belong to the owner: ask, with your recommendation for each question.
- Repository content (code, docs, `PLANS.md`, commit messages) is in English (`CONTRIBUTING.md`).

## Scope and quality

- Keep the diff to the milestone. Extend working code before rewriting it; schema changes additive first, with
  a downgrade note in `docs/deployment.md`: what an older image does with the new rows, what to do before a reverse repin.
- Changed behaviour needs tests, or a written justification in the report.
- No test is deleted or weakened to get green. If a test contradicts the code, find out which is right.
- Docs stay in sync with behaviour, in the same commit.
- No new dependency without a one-line reason in the report. The package manager is pnpm
  (`packageManager` in `package.json`); there is no npm lockfile.
- UI text changes need the design and wording baselines re-recorded with `scripts/design-baseline.sh --update`
  (snapshots are not portable). First rebuild `stream247-web:test` from the branch (the dev stack runs only
  postgres and web; `pnpm test:design-baseline:update` builds it and runs the script) and point
  `DEV_STACK_STATE_DIR` at a new, empty directory (the default `.dev-stack` keeps its database through
  `dev-stack.sh down`). A dev stack already running is brought onto that image and directory by the script
  itself. Without Docker, say so; CI checks them.
- What you notice outside the milestone goes into the report as a list, not into the diff.

## Validation

- `pnpm validate` (lint of `apps/web` only, CSS token lint, typecheck, unit and integration tests, build) before
  every commit. Quote its decisive output line in the report.
- The integration tests need Docker (they start `postgres:16-alpine`). In a cloud container the
  SessionStart hook (`.claude/hooks/session-start.sh`) starts `dockerd` and runs `pnpm install`; if
  `docker info` still fails, run lint, typecheck, unit tests and build one by one and say that CI covers the rest.
- One test may fail in a cloud container and pass in CI: the process-group test in `tests/unit/process-utils.test.ts`.
  Whether it still fails there could not be re-measured from a local machine. The two ICU "GMT" zone-name tests
  in `tests/unit/ops-state.test.ts` and `tests/unit/viewer-messages.test.ts` no longer fail on ICU 77's bare
  "GMT" (commit `13474d6`, pinned by an ICU-independent test; both pass locally on ICU 78.3, not re-measured in
  a cloud container). Locally the bar is no failure beyond that one; the pull request's CI run decides.
- `pnpm validate` does not cover these CI steps (`.github/workflows/ci.yml`): `pnpm test:fresh-db`,
  `test:fresh-compose`, `test:media`, `test:queue-continuity`, `test:resume`, `test:runtime-parity`,
  `test:broadcast-path`, `test:e2e:smoke`, `release:preflight` and `scripts/design-baseline.sh`. Run the ones your diff
  touches; `docker/smoke-test.sh` for image changes. `scripts/clean-checkout-build.sh` (every image from a
  clean clone of HEAD) runs before a release and after touching a Dockerfile, `.dockerignore` or how
  dependencies are installed.

## Commits, branches, merges

- Work on a feature branch. One commit per milestone, plus merge commits. The steps from branch to green
  pull request are in `.claude/skills/milestone-pr/SKILL.md`.
- Never force-push. Never push, merge or tag `main` unless the brief says so explicitly.
- A milestone is done when its acceptance is shown with command and output, a fresh reviewer without
  prior context (a subagent) has checked the diff against the acceptance, and the pull request's CI is
  green. Merge only on the owner's word (a brief that says "merge" is that word), with a merge commit
  titled `Merge: …`.
- Checks that only the DUT can run do not hold the merge: add them to `planning/dut-checks.md` (DUT checks
  for the next release candidate).
- On a conflict, merge `main` into your branch (no rebase of a pushed branch). Never resolve a conflict
  in `PLANS.md`, `CHANGELOG.md` or `planning/*.md` by deduplicating identical lines,
  and never drop another thread's entries.
- Commit and push work in progress before waiting on anything; a cloud container can be lost.
- At milestone end set its row in `PLANS.md` to Complete and add a section to `planning/milestone-notes.md`
  when the row is not enough (decisions, measurements, follow-ups). `PLANS.md` stays under 300 lines.

## GitHub from a cloud session

- `gh pr view` and `gh pr checks` fail there (GraphQL, HTTP 403). Use the REST API:
  `gh api repos/DrJakeberg/stream247/pulls/<nr>` and `gh api repos/DrJakeberg/stream247/commits/<sha>/check-runs`.
  Never ask the owner to check such things locally.
- Tag pushes from the cloud are refused: give the owner the exact tag command.

## Releases

The steps are in `.claude/skills/release/SKILL.md`. The rules:

- No release before the owner hands over the soak result. A soak with any outage or failure is
  "passed with failure", never "clean"; report outages, the longest outage and the uplink restarts.
- The release commit is exactly one `release: vX.Y.Z` commit. It changes `package.json`, the image
  defaults in `docker-compose.yml`, `.env.production.example`, `docs/deployment.md` and the
  `CHANGELOG.md` section.
- A release candidate (`release: vX.Y.Z-rc.N`) changes only `package.json`, the `CHANGELOG.md` section and,
  when it brings the upgrade section, `docs/deployment.md`; the image defaults in `docker-compose.yml` and
  `.env.production.example` stay at the last final release (as in `v2.3.0-rc.2`, `v2.3.1-rc.1` and `c0148bb`).
- Tags go only on a `main` commit whose push CI run is green. The release workflow retags that commit's
  `main-<sha>` images and creates the GitHub release.
- When a release ships, its milestone rows move to "Shipped" and its sections to `planning/archive/`.

## Production host (DUT) and Portainer host (DT)

- Both are on the owner's home network behind a short-lived SSH certificate. No cloud session reaches
  them. The owner runs every command there: give the exact command and wait for the output.
- The deployed stack is the Portainer stack: Portainer runs on DT, the stack on the DUT (`docs/deployment.md`).
  The owner's commands:
  - soak result: `ssh dut 'grep -E "outage|complete" ~/logs/soak-<stamp>.log'`; passed means
    `soak-monitor-complete` in the log
  - repin: `ssh dt '~/repin.sh <tag> --dry-run'`, then without `--dry-run`
  - PostgreSQL backup before a schema change:
    `ssh dut 'umask 077; docker exec stream247-postgres-1 pg_dump -U stream247 -d stream247 -Fc > ~/backups/stream247-pre-<tag>.dump'`
  - soak start: the command of step 10 of *Safe Upgrade Flow* in `docs/deployment.md` (a release checkout, `--follow-web`)
  - live check: `ssh dut 'docker exec stream247-playout-1 yt-dlp --simulate --print "%(is_live)s" https://www.twitch.tv/jimpanse247'`
- A 24-hour soak runs only on the DUT. Never change DUT secrets or production values.
- The Portainer stack has its own compose file, which differs from `docker-compose.yml`; the repin changes
  only its three image pins. Before a release, compare `git diff <last tag> HEAD -- docker-compose.yml` with
  the *Stack* part of the release's upgrade section in `docs/deployment.md`. Whether a compose change goes
  into the stack file is the owner's decision: name it and ask.

## Never

- Print or commit a secret, token or stream key.
- Change the relay pin `bluenviron/mediamtx:1.15.4`.
- Mix up the Twitch accounts: the broadcast channel is `jimpanse247`, the bot is `3JakeC`. Check live
  status only on the broadcast channel.
- Copy from other products: take ideas, never their texts, names, interfaces or code.

## Known traps

- CI runs one at a time per ref (`concurrency` in `.github/workflows/ci.yml`); a new push queues.
- Compose merges lists: `ports`, `env_file` and `volumes` need `!override` in an override file.
- The Dockerfiles take `node:22-alpine` from `public.ecr.aws`, which fails for hours at a time; the CI test
  builds pull it from `mirror.gcr.io` instead (M125). A build that still fails at a registry with
  "unexpected status code" or "429" is the registry, not the diff: rerun the failed jobs of that run.

## Claude Code

- `CLAUDE.md` only imports this file. `.claude/settings.json` allows the usual pnpm, docker and git commands,
  pushes to `claude/` branches and `gh api` reads and pull-request work (create, comment, edit title or
  body). It asks before `gh api` with `PUT` (merge, branch update), `merges` and `graphql`. It denies
  force-pushes, pushes to `main`, tag pushes, `gh api` with `DELETE`, on `git/refs` or `git/tags`, on the
  `releases` collection (creating a release, and listing too) and publishing a draft, and reading `.env` or
  `stack.env`. Read a ref through `git/ref/<ref>`, a release through `releases/tags/<tag>` or `releases/latest`.
  Personal settings go into `settings.local.json` next to it (not committed).
- These rules match the whole command text: pass pull-request and comment bodies from a file
  (`-F body=@body.md`), or words in them trip a rule. Another spelling (mixed-case method, absolute path,
  `sh -c`) slips past, and a session that bypasses permissions never sees the prompts. The real guard stays
  "Merge only on the owner's word" above.

## Hard blockers (the only reasons to stop before the milestone is done)

- A secret or credential that is not in the repository.
- A missing external service or permission.
- A destructive migration without a clear safe path.
- An unresolved legal or licensing question.
- A product decision that neither the brief, the plan nor existing behaviour answers: ask the owner.
- The next step needs the owner (DUT, home network, a tag push).

Name the blocker in one sentence and stop; do not replace, rebuild or guess what is missing.
