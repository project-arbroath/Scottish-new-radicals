# Three-layer withdrawal: local synthetic review

This work is experimental and synthetic-only. It is not production-ready or yet ready for a controlled hosted-staging trial. Existing worktrees and earlier synthetic adapters remain separate; no migration, deployment, schedule, R2 lock or retention setting has been applied remotely.

## Implemented locally

- Migration 009 and `syntheticThreeLayerTasks` opt-in add a number-only pending task in the same transaction as live declaration deletion. The opt-in refuses to start without an injected independent number-register interface. Existing modes and the prior 008 experiment remain separate.
- `synthetic-three-layer-tasks.cjs` supplies a local orchestration interface for create-once marker/readback, an injected controller notification and a generic alert. It tracks marker and mail acceptance independently, retries incomplete work and removes a completed task. Provider acceptance is not proof of delivery. Tasks retain pseudonymous numbers until completion or investigation.
- `synthetic-number-recovery.cjs` reconciles supplied known withdrawal numbers and issued numbers in an isolated synthetic database with a blocking sentinel. It reports `blocked` even when supplied inventories are available: no supplied boolean or controller review proves completeness.
- `synthetic-retention-policy.cjs` plans seven-day backup and fourteen-day withdrawal/notification retention. It retains evidence while a potentially relevant recoverable backup remains, including exceptional copies and expired objects not yet confirmed deleted, keeps all issued numbers, retains a last known recoverable backup, and blocks on uncertain inventory or incidents. **Dry run only**: no scheduler, cloud deletion, lifecycle rule, mailbox deletion or alert service is connected.
- The existing verification client already implements the agreed successful-lookup not-found wording and unavailable error wording; no separate UI rewrite was needed for this local clone.

## Manual recovery review — proposed checklist

1. Keep the restored database, all registration, sessions and QR verification disconnected and blocked. Check who is authorised and record the incident.
2. Inventory every recoverable encrypted backup and manual/exception copy; verify the selected archive and key access. Restore only into an isolated synthetic or separately approved recovery environment.
3. Review pending or failed withdrawal tasks, marker export/notification alerts and controller-mail records from the relevant time. Check independent withdrawal and permanent number stores are accessible and their inventories reconciled. An absent alert or email is not evidence of completeness.
4. Reconcile known withdrawal numbers and associated records; merge all independently reserved numbers, including post-backup allocations. Check non-reuse and produce a report containing counts, periods covered, unresolved gaps, owners and next actions without unnecessary personal data.
5. Keep the block if any relevant withdrawal or issuance history is materially uncertain. Controller/deputy review is not proof of absence of unknown missing events. Escalate and decide how to investigate, including potentially contacting affected people; do not silently reopen.
6. Apply approved retention only after checking all remaining recoverable backups, exceptional copies, incident holds and provider delays. Never delete a marker merely because fourteen days elapsed. Verify deletion and alert on failures. Maintain permanent issued-number markers.

## Boundaries before a hosted synthetic trial

The local marker transport and controller-mail functions are injected test doubles; an authenticated, scoped R2 adapter, create-once semantics and readback, delivery configuration, controller mailbox, durable retry scheduler and independent alert route are not wired or tested. Email acceptance is not delivery, and provider idempotency and retention need review. Calls currently hold a database transaction while injected external services execute; bounded timeouts, concurrency, lease/crash handling and safe retry must be designed and tested before hosted use. If PostgreSQL is lost before task export, the task and unknown withdrawal may be lost; a supplied completeness flag does not fix that gap.

No automated R2 retention, provider mail deletion, backup inventory, lock-management or production number-register completeness authority is active. A dry-run retention candidate list is not permission to delete. R2 lifecycle expiry can lag and locks override it; controller messages may persist with providers beyond 14 days. The local issued-number adapter's verifier is an injected assumption, not independent evidence of completeness. Scope, credentials, privacy notice, controller/deputy, seven-/fourteen-day implementation, service continuity, legal review and cloud costs require separate review and approval.

Before any hosted synthetic trial, compare this clone with the newer remote staging branch and preserve both; provision only specifically approved synthetic resources and credentials; add migrations safely; test realistic concurrent withdrawals, ambiguous acknowledgements, delivery failures and retries; verify the restore block cannot be bypassed by every exposed path; verify retention with exceptional and missing backups; independently test alert delivery; and rehearse restoration with controller/deputy. Keep all genuine data out.
