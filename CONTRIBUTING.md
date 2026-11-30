# Contributing

## Setup
See the quick start in [README.md](README.md). You need Node 20+ and PostgreSQL.

## Workflow
1. Branch from `main` (`feat/...`, `fix/...`, `docs/...`).
2. Keep a pull request to one change. Migrations, API changes and UI for the same feature belong together.
3. Before pushing:
   ```bash
   cd server && npm run check && npm test
   cd ../client && npm run build
   ```
4. Open a pull request. CI must pass: unit tests, migrations on PostgreSQL with no schema drift, API integration tests, client build, secret scan.

## Rules that matter
- **Authorization first.** Every route and socket event that touches a conversation checks membership on the server (`services/access.js`). Return 404, not 403, for things the caller may not know exist. Add a test that a non-member is refused.
- **Validate input** at the boundary (`utils/validate.js` and the `*Rules.js` helpers). Never trust client file names, content types or ids.
- **Database changes go through migrations** in `server/prisma/migrations`, additive first, with the rollback written in the file header. Never use `prisma db push` outside a throwaway local database. After editing `schema.prisma` run `npx prisma migrate dev --name <change>` and commit the generated SQL.
- **No secrets in git.** Use `.env` files (ignored) and document new variables in `server/.env.example` and `docs/ENVIRONMENT_VARIABLES.md`. Nothing sensitive goes in a `NEXT_PUBLIC_` variable.
- **Do not log message text, tokens or emails.**
- **No placeholder UI.** A control either works or is not shown. Features that need an external service must show an honest "not configured" state.
- **Tests:** service logic gets unit tests next to the existing ones in `server/tests`. Anything that depends on real SQL, cookies or sockets belongs in `server/tests-integration`.

## Commit messages
Short imperative subject (`feat: ...`, `fix: ...`, `docs: ...`, `chore: ...`), then the reason if it is not obvious.

## Reporting security problems
Do not open a public issue. See [SECURITY.md](SECURITY.md).
