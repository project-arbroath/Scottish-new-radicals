# Controlled synthetic staging change set — review draft, not authorised

No commands in this document have been executed against hosted services. The existing Supabase data and all R2 objects must be preserved. This is not yet a runnable approval package: a genuinely justified baseline verifier, hosted binding of the manual worker and complete shared-budget coverage remain outstanding.

## Candidate targets

* Netlify project `scottish-new-radicals`, candidate private Deploy Preview #1, `https://deploy-preview-1--scottish-new-radicals.netlify.app/`. Its existing preview is an older application and production deploys from `main`. An exact integrated revision, branch-specific configuration, independent access-control check and non-production deploy procedure must be settled before approval.
* Supabase organisation `new-radicals`, project `declaration-staging`, reference `lwqqbguupootiwhxxtns`, database `postgres`, role `declaration_staging_runtime`. Existing synthetic-labelled rows and their provenance must be preserved; it is not a fresh database. Recheck isolation, current consumers, backups, guard state, schema and role grants before proposing any write.
* Existing R2 buckets `snr-synthetic-numbers` at `trials/snr-website-integration-v1/issued/` and `snr-synthetic-backups` at `trials/snr-website-integration-v1/withdrawn/`. Issued-number objects inherit an indefinite lock; withdrawal markers are not protected against later privileged deletion. No object deletion, lock change or lifecycle change is proposed. Existing object-read/write credentials are bucket-scoped, not prefix-scoped; expiry must be rechecked. Prefix restrictions are application controls, not credential restrictions.
* Resend sender `declarations@new-radicals.projectarbroath.scot`; sole trial recipient and alert destination `synthetic-controller@example.test`. Before any send, confirm verified domain, disabled click/open tracking, recipient allowlist, scoped credentials, available quota and the allowed number of sends.

## Candidate additive database changes

Preflight using read-only metadata: verify the precise project and database, record existing table definitions and grants, check backups and rollback implications, verify the independent-register baseline and recovery guard, check that all candidate object names are absent, and identify any consumers or pending work. Stop on a mismatch. Never apply a migration or permission change while provenance, guard state or safety of existing data is materially uncertain.

If those conditions are met and specifically approved, the candidate sequence is:

1. Apply `prototype/migrations/009_synthetic_withdrawal_tasks.up.sql` to add the number-only withdrawal-task table.
2. Apply `prototype/migrations/010_synthetic_task_leases.up.sql` to add lease and retry columns to that new table.
3. Apply `prototype/staging/shared-budget.sql` to create the trial counter and restricted, hard-limited consume function. Verify the function owner and privileges, and avoid running this on any existing object with the same name.
4. Apply `prototype/staging/trial-permissions-and-budget.sql` to initialise six budget rows once and grant the runtime role declaration DELETE, task SELECT/INSERT/UPDATE/DELETE, and EXECUTE on the counter function. Its duplicate-row failure prevents a silent reset. Do not grant the runtime role direct counter-table access.

Files 009 and 010 contain their own transactions; applying the sequence is not one atomic operation. Any failure requires stopping and preserving state for review. Migration 008 is not required by the integrated number-only task path; no existing table is dropped, truncated or reset. These candidate statements and their tests are not evidence that the live database is safe for them.

## Candidate configuration and operation boundaries

The staging runtime requires an explicit verifier, alert and shared-counter binding. `prototype/staging/bindings.cjs` composes the latter two for the fixed trial mailbox but deliberately requires a real verifier to be supplied. It is not wired into the hosted handler; the handler and old outbox endpoint remain unavailable. A configuration flag or known fabricated markers must not be accepted as proof of completeness. Keep a restored or materially uncertain database blocked; the previously accepted PostgreSQL-loss-before-export window remains documented.

Planning ceilings, counting attempts including failures: 120 API requests, 4 authenticated worker invocations, 6 R2 PUT, 8 R2 GET/HEAD, 2 R2 LIST and 8 Resend sends. Registration is locally restricted to the fixed labels `Synthetic Trial One` and `Synthetic Trial Two`, both using the single controlled mailbox; confirmation rechecks previously queued inputs. Counters are local preparation, not proof that every possible hosted path is guarded. Domain/status GET requests and provider-internal operations are not included in these ceilings. Enforcement, atomicity across all instances and hosted worker/alert coverage require integrated tests before this ceiling is offered for approval. Stop immediately on unexpected target, evidence, permissions, quota, response, alert or counter state. Disable access to the trial preview and stop manual processing; preserve database state and objects, with no automatic cleanup or retry.

No deployment, hosted SQL, provider write, email, credential change, schedule, new service, retention enforcement, commit or push is authorised by this document.

## Local verification and snapshot

The disposable local PostgreSQL and synthetic application suite passed 151 tests. Tests cover shared-counter concurrent consumption, denial of direct counter reset, duplicate initialisation, authenticated worker rejection and exhaustion, route-budget failure, queued confirmation identity checks, and alert-budget restrictions. These do not establish hosted coverage or provider behaviour.

The legacy source manifest predates the latest local controls. A local Git candidate, if created, identifies the snapshot by commit in the final report; it is not proof that the Netlify build can safely deploy or that the current verifier is complete.
