# inventory-api

## Language

- Talk to the user in Ukrainian.
- Write all documentation in English: project docs, issues, specs, tickets, code comments and commit messages.

## Agent skills

### Issue tracker

Issues live as local markdown files under `.scratch/<feature>/`. See `docs/agents/issue-tracker.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.

## Git workflow

We use sequential, incremental development with vertical slices at the ticket level.

### Branches

- `main` is the finished product.
- `dev` is the integration branch. It holds all verified and approved changes.
- `feat/skeleton` is the branch for the skeleton implementation.
- `docs/<feature-name>-spec` is the branch for the spec, tickets and domain docs of one feature.
- `ticket/<feature-name>/<NN>-<slug>` is the branch for one ticket.
- Create every working branch from the current `dev`.
- A feature is a logical group of specs and tickets. Do not create long-lived integration branches for features.

### Rules

- Start a ticket only when all its blockers are done.
- Each ticket must deliver behavior that can be verified with an API request.
- Before a merge, check that tests pass. Include regression tests of earlier functionality.
- Do not delete finished branches, locally or on GitHub.
- Do not use force push.
- Write commit messages in English, in Conventional Commits format.
- Name the ticket (number and slug, for example `01-register`) in the commits of that ticket.
- Merge `dev` into `main` only when the whole project is finished and only with the user's separate permission.
- Before starting any skeleton implementation, feature specification or ticket implementation, create and switch to the corresponding working branch from the up-to-date `dev`.
- Do not make implementation or specification changes directly on `main` or `dev`.

## Access control

- Every new route requires authentication by default. Only `GET /health` and `POST /auth/login` are public.
- Every route that creates, changes or deletes data must declare its allowed roles with `requireRole(...)`. A route without `requireRole` is open to every authenticated role.
- Operations on the caller's own session and password (`POST /auth/logout`, `GET /auth/me`, `PUT /auth/password`) are open to all authenticated roles and do not use `requireRole`.

## Ticket workflow

- After you implement a ticket, it waits for the user's review.
- Do not mark the ticket as done until the user says the review is passed.
- When the user says the review is passed:
  1. Commit all uncommitted changes of the ticket, including code and tests.
  2. Set `Status: done` in the ticket's markdown file.
  3. Commit that change separately.
  4. Check that tests pass, including regression tests.
  5. Push the ticket branch.
  6. Merge the ticket branch into `dev`.
  7. Push `dev`.

## Completed features

- Do not read the specs and tickets of a completed feature unless the current task needs them.
- Keep all files of a completed feature in `.scratch/`. Do not delete, move or rewrite them. A mentor reviews them.
