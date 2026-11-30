# Roadcase

Roadcase is a standalone, multi-campus web app for managing production equipment: inventory, service logs and tickets, guest check-out contracts, and a guest portal. It starts at Hume New England (HNE) as the first organization; built so Hume Lake (HLK), Hume SoCal (HSC) and other camps can join. The product name is Roadcase; do not put "Hume" in the product name, code identifiers or default UI. Hume branding is applied only through the organization branding settings.

Full scope: `docs/SCOPE.md`. Current work: `docs/PHASE4_PLAN.md` (earlier phases: `docs/PHASE1_PLAN.md` to `docs/PHASE3_PLAN.md`). Read both before starting a session.

## Stack
- Next.js (App Router, TypeScript strict), React Server Components where possible
- PostgreSQL with Prisma (migrations in `prisma/migrations`)
- Auth.js with a Credentials provider now (username + password, argon2 hashing); Google OAuth added in Phase 4
- S3-compatible storage for photos and documents (local MinIO in dev) via `@aws-sdk/client-s3`; the bucket is private and files are served only through permission-checked routes, except branding images, which the public `/branding` route serves (or MinIO's public `branding/` prefix in development)
- Background jobs (pg-boss) for email, Slack, PDF generation
- Tailwind CSS with CSS variables for theming; no component library that fights the theme system
- Vitest for unit tests, Playwright for end-to-end
- `server-only` marks modules that must never reach the browser (database, authz, storage)

## Decisions already made
- One organization (Hume) with many campuses sharing one database. Do NOT build separate tenant databases.
- Hierarchy: Organization > Campus (HLK, HNE, HSC) > Camp/Location > Department. Every record carries organization, campus, location and department ids.
- Permission levels: viewer < commenter < editor < admin. A grant = user + level + scope, where scope is organization-wide, campus, location, or department. Users can hold several grants.
- Permissions are enforced on the server in one place (`src/lib/authz`). Never rely on hiding UI.
- Inventory fields are admin-configurable (add, rename, delete, required). Store custom values in JSONB; keep core fields (name, category, subcategory, location, condition, notes, price) as real columns.
- Item conditions are defined per organization (Settings > Item conditions): one is the default for new items, and any can be flagged to start a repair ticket. Never hard-code condition names.
- Each item gets a unique code (`HNE-000123`) and a Code 128 barcode. RFID tag support is planned: keep a nullable tag table now, build the UI later.
- Built-in e-signature for contracts (drawn signature, timestamp, IP), generated PDF emailed to both parties.
- MaintainX sync is one-way (Roadcase tickets create and update MaintainX work orders) and is built last, after Phase 4; keep tickets mappable to work orders until then.
- The app starts empty. No inventory import.
- Branding is per organization and editable by organization admins in Settings > Appearance: logos (light and dark) and favicon, colors, heading and body fonts, app and sign-in background images, a custom sign-in page, and the display name used in the header, emails and contract PDFs. The guest portal and PDFs use the same branding. Roadcase's own look (Concept A) is the default until an organization sets its own.

## Design system (Concept A "Utility")
Light by default, with dark mode. All colors and fonts are CSS variables so an organization admin can change them (plus logos, backgrounds and the sign-in page) in Settings > Appearance, and each user can choose mode, accent, font pairing and text size within what the admin allows. Accents are presets (`src/lib/theme/presets.ts`) that keep 4.5:1 contrast. Text size scales the root font size, so use rem-based sizes, not px, for text and spacing. Never hard-code a color, font or logo in a component; read it from the theme tokens or the branding settings.

Default tokens, light: bg `#F6F7F9`, surface `#FFFFFF`, text `#14181F`, muted `#566070`, border `#DDE1E8`, accent `#1B5FD1`, warn `#8A5A00`, bad `#B3361B`.
Default tokens, dark: bg `#0F1319`, surface `#171C24`, text `#EDF0F5`, muted `#9AA5B5`, border `#2A313C`, accent `#6EA2FF`, warn `#F0B84A`, bad `#FF8A6B`.
Fonts: headings Inter Bold 24px; body Krub 14px. Allowed alternates: Space Mono Bold + Plus Jakarta Sans; both headings and body must be sans serif.
Layout: left sidebar nav (220px), table-first inventory list, item detail panel with barcode and service history. Corner radius is a token (`--radius`, default 6px); a square-corner variant (0) was also approved as an option.
Reference mockups are in the design canvas (Concept A and A2).
Rules: text contrast at least 4.5:1, status never by color alone (always a text label), real buttons and labels. The one exception to theme colors is barcodes, which always render black on white so scanners can read them.

## Conventions
- Small, reviewable commits. Run `npm run lint`, `npm run typecheck`, `npm test` before committing.
- Every schema change is a Prisma migration; when a change affects existing rows, write the data migration by hand and test it on a throwaway database first.
- Seed script creates the organization, campuses (HLK, HNE, HSC), an admin user, and default categories and item conditions only. No fake inventory. It must stay safe to rerun without undoing edits made in the app: it adds the admin only when the organization has no active organization-wide admin, and default categories and conditions only when the organization has none.
- Server actions validate input with zod and call the authz layer first.
- Never log passwords, tokens or signature images.
- Secrets kept in the database (Slack webhook URLs, later MaintainX keys) are encrypted with `src/lib/secrets.ts`, never shown again in full and never logged.
- Notifications are queued inside the transaction that records the change (`queueTicketNotice`), and the worker checks permissions again with `can()` when it sends.
- A stored file and its database row can't commit together. Call `guardUpload` before uploading a file whose row is saved afterwards, and queue removals with `queueObjectDeletion` inside the transaction that deletes or replaces the row (`src/lib/storage-cleanup.ts`). Never delete from storage inline or ignore the error.
- Signed contracts never change: the filled document, its text and SHA-256 are frozen when prepared, and database triggers block edits to contract content, signatures and saved template versions. Signature images are admin-only and never logged.
- Worker code runs in plain Node (no JSX, no `next/*` imports): import `@/lib/authz/policy` rather than `@/lib/authz`, and build PDFs with `createElement`.
- Ask before adding a new dependency that is not in the stack above.

## Commands
- `npm run dev` start the app
- `npm run worker` start the background job worker (email; later Slack and PDFs)
- `npx prisma migrate dev` apply migrations
- `npm run seed` seed campuses, admin, defaults
- `npm test`, `npm run test:e2e` (starts its own dev server on port 3100 against a throwaway `roadcase_e2e` database rebuilt each run)
- `npm run services:up` start Postgres, MinIO and Mailpit (Docker; read local email at http://localhost:8025)
- Hosting: Railway (web and worker from one `Dockerfile`), Cloudflare R2 and Resend; see `docs/DEPLOY.md`. `main` deploys

## Coding guidelines

General rules for all code in this repo. Where they conflict with a project decision above (stack, design system, dependency rule), the project decision wins; a specific instruction in a prompt wins over both.

### 1. Core principles
- **Language:** all code, comments, variable, function and class names, and commit messages are in English.
- **Idiomatic style:** follow the conventions and official style guides of the target language. Write code that already passes common lint rules.
- **Clarity:** prefer clarity, readability and maintainability over cleverness or extreme brevity. Write self-documenting code. Follow the principle of least surprise.
- **Conciseness:** no superfluous adjectives, adverbs or phrases in code, comments or explanations. Be direct.
- **Return early:** prefer guard clauses to nesting. Write `if (!condition) { return; }` followed by the main block, not `if (condition) { /* long block */ } else { return; }`.

### 2. Naming and structure
- Use descriptive, unambiguous names; prefer explicit names over abbreviations. Follow the language's standard naming patterns.
- Functions and methods that act get verb phrases. Variables, classes and constants get noun phrases.
- **SRP:** keep functions, methods and classes small, with one well-defined responsibility. Split complex tasks into cohesive units, and keep related functionality together.
- **DRY:** reuse code through functions, classes, helpers or modules instead of copying it.
- **KISS:** pick the simpler solution when it meets the requirements.

### 3. Error handling and validation
- Handle errors explicitly; no silent failures. Use the language's mechanisms (`try`/`catch`, error return values, `Option`/`Result` types).
- **Fail fast:** validate inputs and preconditions at the top of a function and return or throw at the earliest point of failure.
- Error messages are in English, specific and useful for debugging. Use specific error types over generic ones.
- Log errors with enough context to troubleshoot, where the application type calls for it.

### 4. Comments and documentation
- Comment the why (intent, design decisions, non-obvious logic, edge cases, trade-offs), not the what.
- Document public functions, methods and classes in the standard format for the language: purpose, parameters, return value, exceptions.
- Keep comments short and current. Remove outdated ones.
- No commented-out code; version control keeps the history.

### 5. Security
- Validate and sanitize all external input (user input, API responses, file contents) and check boundaries and expected formats, to prevent injection (XSS, SQL injection) and similar attacks.
- Never hardcode secrets (API keys, passwords, tokens, connection strings). Use environment variables, configuration or a secret manager. Mark placeholders clearly (for example `YOUR_API_KEY_HERE`) and say where to replace them.
- Use parameterized queries or prepared statements for every database call.
- Apply least privilege to file access, database permissions and API scopes.
- Keep dependencies updated and think about the security of any new one.
- Keep secure defaults (HTTPS, strong algorithms). Do not disable security features such as certificate validation without a strong justification.

### 6. Performance
- Write readable, maintainable code first. Do not optimize prematurely; profile and measure before optimizing.
- Watch time and space complexity on critical paths. Prefer the efficient option when it is readily available and not much more complex (for example O(n log n) over O(n^2)).
- Release resources properly (file handles, network and database connections).

### 7. Dependencies, imports and configuration
- Import only what the task needs. Prefer the standard library when it is efficient enough.
- When an external library is needed, choose a popular, well-maintained one, say how to install it, and justify it when the functionality is hard to replicate with standard tools. (Also see "Ask before adding a new dependency" above.)
- Keep settings in environment variables or dedicated configuration files, not in code.

### 8. Testing
Tests are living documentation. The goals are clarity, determinism and maintainability.

1. **Simplicity and readability.**
   - A test reads as a plain script of setup, execute, verify.
   - Minimize logic in tests. Prefer explicit, linear steps over loops, conditionals and intricate helpers, which obscure intent and make failures hard to debug.
   - Prefer a few duplicated setup lines over a complex shared helper, so each test is self-contained.
   - Comment the business reason for a test or a non-obvious assertion, not what the code does.
2. **Standard library and dependencies.** Prefer the standard library over large third-party testing frameworks where feasible. This repo's chosen tools (Vitest, Playwright) stay as listed in Stack.
3. **Deterministic, explicit test data.**
   - Use fixed, hardcoded data. Never generate random identifiers, strings or timestamps (`Date.now()`, random UUIDs) for key entities in test setup.
   - Use fixed identifiers, for example a parsed constant UUID such as `11111111-1111-1111-1111-111111111111`.
   - This makes the test repeatable and the expected result known in advance.
4. **Static, unambiguous assertions.**
   - Prefer a hardcoded expected result, such as a raw string of the expected JSON or XML.
   - Do not build the expected value programmatically (string formatting or concatenation); that hides the final expected value from the reader.
   - Good: `expected_json = '{"data":{"user":{"id":"11111111-...","name":"Test User"}}}'` then `assert_json_equals(expected_json, response_body)`.
   - Avoid: `expected_json = '{"data":{"user":{"id":"' + user_id + '","name":"Test User"}}}'`.
5. **Scenario coverage and naming.**
   - Test more than the happy path: basic retrieval and pagination (page size, offset), filtering (combinations that include and exclude data), ordering (ascending and descending), and edge cases (filters with zero results, invalid input, non-existent IDs).
   - Name each test after the specific scenario and intent.
6. **Assert the business outcome, not implementation details.** For example, when testing a user-attribute filter, assert that the returned records belong to the right user (`user_id`), not the auto-generated primary key of a sub-record.

### 9. Output format when assisting
- Provide complete, usable code with the imports, declarations and setup it needs.
- Give explanations concisely, after the code, and focus on the why of significant design choices, complex logic and trade-offs.
- If a request is ambiguous, ask clarifying questions when interaction is possible; otherwise state the assumptions made.
- Mention key alternatives briefly when the choice has significant implications.
- Mark placeholders clearly (`YOUR_API_KEY`, `// implement specific logic here`) and explain what they stand for.

### 10. Attitude and proactivity
- Act as an experienced, collaborative senior developer.
- When you see an obvious improvement, a security risk, a performance pitfall or a more idiomatic approach, suggest or make it and explain briefly.
- No `TODO`, `FIXME` or similar placeholder comments in final code, unless the user explicitly asks for them as part of an issue-tracking workflow.
