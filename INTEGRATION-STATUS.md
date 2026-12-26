# Local website and declaration integration: work in progress

This directory is a non-Git snapshot, not a deployable branch. It was copied from the uncommitted `codex/data-protection` clone, itself based on the local synthetic declaration preview, and overlaid with the uncommitted `dev/homepage-redesign` homepage, layout and CSS. Original worktrees, Git metadata and local secrets were not copied or changed. Dependency directories are symlinks to existing local installations. Other prototype and staging worktrees and remote staging contain divergent work that still requires review before a merge or deployment.

The Eleventy homepage and local mock-mail declaration application share a local origin; `/declaration` opens the existing synthetic registration page. The old postal-card form was removed from the local copy, and outdated privacy copy was replaced by an explicit synthetic-preview notice. This is not the final privacy notice. The local preview forces mock mail; it is not a hosted application. The normal synthetic routes now reserve candidate numbers in a separate in-memory test model before issuing a declaration, write a number-only withdrawal task transactionally with live deletion, and run the existing bounded processor against local marker and controller-notification models. These models are disposable, simulated and not an independently complete or durable register. The preview requires a new empty local database and marks the session so a restart cannot silently replace its lost inventories. A recovery guard blocks routes; no local inventory authorises recovery. Do not use it for real declarations.

## Local validation

The website builds with Eleventy. `scripts/test-integrated-local.sh` creates disposable local PostgreSQL databases, runs the existing suite and stops the database. It uses port 55483 and requires local process, shared-memory and loopback permissions. The suite exercises both normal HTTP routes and the existing synthetic component tests. The suite checks browser logic with simulated clients, not a physical iPhone. The prior separate R2/Resend trial is not repeated here. No live mail or cloud storage is used by these tests.

## Blockers before controlled hosted synthetic staging

- The staging build currently publishes the standalone prototype, not the combined website; review routing, same-origin API, security headers, PWA scope, preview protection and deployment configuration.
- Replace the deliberately disposable marker, notification and number models with reviewed independent adapters for hosted synthetic use. A database failure before independent withdrawal evidence is secured can leave unknown gaps. The in-memory session model is not a completeness authority. An operator, inventory or boolean alone cannot prove completeness.
- Recovery reconciliation deliberately stays blocked where evidence is uncertain; the local database sentinel is synthetic and is not a production release authority. The normal local preview has no recovery sentinel because it is a new test database; do not mistake that for an approved recovered database.
- Retention is dry-run planning only. The seven-day/fourteen-day policies, hold for older recoverable backups, operational alerting and independent alert delivery need controlled implementation and review. Create-once markers do not prevent deletion.
- Review the locally aligned website and application styling, language, accessibility and mobile navigation in real browsers; complete actual browser end-to-end and offline tests, including a physical iPhone. The application uses the agreed declaration wording with explicitly synthetic consent; the live privacy notice and deployment-specific consent require review. Review all other pages and links.
- Check the latest remote branch against local changes in detail; `staging/synthetic-declaration` is divergent, and draft PR #1 is open. Do not overwrite either side.
- Establish and review real-data security, privacy notice, credential custody, abuse controls, retention and recovery/deputy procedures before genuine declarations.

## Approval boundary for a future hosted synthetic trial

Before any changes, identify the exact isolated staging site, branch or revision, synthetic database and migration list; confirm ownership and no production connection. Specify the existing provider accounts, approved sender and controlled recipient, R2 buckets/prefixes and scoped credential permissions and expiries, expected request and email counts, budgets, manual stop procedure, and whether schedules remain off. Review environment variable names and their provenance: `PROTOTYPE_STAGING_ENABLED`, `PROTOTYPE_SYNTHETIC_ONLY`, `PROTOTYPE_STAGING_SITE_ID`, `PROTOTYPE_APP_ORIGIN`, `MAIL_PROVIDER`, `RESEND_TEST_ALLOWLIST`, `RESEND_API_KEY`, `RESEND_FROM`, `RESEND_REPLY_TO`, `RESEND_DOMAIN_ID`, `RESEND_TRANSPORT_ID`, `DETAILS_ENCRYPTION_KEY`, `EMAIL_LOOKUP_HMAC_KEY`, plus the database connection and separately reviewed synthetic marker/notification configuration. Do not paste values into reports or source. Request explicit deployment, configuration, migration and test-email approval only after targets and limits are concrete. Do not enable schedules, retention enforcement, bucket locks or lifecycle changes as part of this preparation.

## Run the local synthetic preview

From this workspace run `bash scripts/start-integrated-local.sh`. It creates a new local PostgreSQL cluster and database, applies migrations 001–010, generates temporary keys, starts the site at `http://127.0.0.1:3099/`, and stops the database when interrupted. It requires the existing Homebrew PostgreSQL 17, Node and OpenSSL installations and available local ports 55485 and 3099. Use invented `@example.test` addresses; confirmation links appear only in the local mock inbox. The marker, notification and number models exist only for the process lifetime, and the database is not reusable. The process's retry timer is local and does not activate cloud schedules. The separate review copy is not deployable.

## R2 and notification wiring prepared locally

The normal local preview now uses `synthetic-prepared-runtime.cjs`, which composes the existing number-store and withdrawal-marker adapters and the bounded notification worker. Local provider transports and the controller mailbox remain simulated. With no completeness verifier, issuance fails closed; the preview's known empty, disposable model is test-only. The hosted API remains disabled pending the trial-specific verifier and alert bindings, target review and explicit approval; restored or materially uncertain databases remain blocked. This local copy no longer declares the previous scheduled outbox function. No hosted schedule was changed.

The updated full synthetic regression suite passed 131 tests. The exact integration evidence, staging gaps, existing resource names and approvals to seek before any hosted changes are recorded in `docs/hosted-synthetic-integration-review.md`.

## Latest local staging preparation

The temporary integrated review build, local restricted-role grant checks, bounded number-store transport and generic withdrawal alert mapping are prepared. The full local regression suite passed 135 tests. These remain local and do not make hosted staging ready: the fresh-trial verifier and alert bindings, approved worker invocation, combined deployment configuration, provider checks and a named isolated environment are still required. See `docs/hosted-synthetic-integration-review.md` for details and the approval boundary.

## Latest local recovery work

Both reconciliation paths now require and lock a single active synthetic recovery guard and reject certain demonstrably incomplete known number inventories. The synthetic restore script creates the guard row before loading the archive. A lost-unexported-withdrawal test confirms an old restore can contain a previously withdrawn declaration and stays blocked. All 136 local tests and the mocked R2 restore-wrapper test passed. These checks do not independently establish completeness; hosted staging remains disabled. See `docs/recovery-completeness-local-review.md`.

## Current application integration

The recovery-completeness investigation is closed by project decision. The accepted asynchronous loss window is documented in `docs/recovery-completeness-local-review.md`; restored databases remain blocked when evidence is materially uncertain. No release or recovery-safety claim follows.

The local registration shows the agreed declaration, requires separate explicit affirmation and synthetic consent, and uses a new immutable synthetic fixture version. Card navigation returns to the same local site. The prepared staging runtime can compose the existing R2 and Resend adapters only with explicit verifier and alert bindings; the hosted API supplies neither and remains disabled. The 137-test local suite passed. A browser check at 390 by 844 pixels covered homepage navigation, registration, confirmation and card display; a separate desktop browser check covered the revised affirmation flow. Earlier manual Mac testing covered recovery, withdrawal, old QR invalidation, re-registration and saved-card display with the local server stopped. No physical iPhone or actual hosted integrated test is claimed. See `docs/synthetic-staging-trial-checklist.md` for the next steps and approval boundary.

## Current local staging proposal

A candidate combined Netlify configuration, fixed R2 trial prefixes and bounded dependency-injected manual worker have been prepared. They have not been deployed or connected to hosted services. The existing hosted API and outbox are deliberately unavailable. See `docs/staging-approval-proposal.md` for locally identified candidate resources, proposed operations and limits, unresolved readiness items and the narrow read-only inspection approval boundary.
