# Synthetic data protection work — NOT READY FOR DEPLOYMENT

This isolated branch is a local experiment. It is based on the existing uncommitted staging checkout; the other pre-existing changes in its diff are not part of this work. Never point its experimental backup script at hosted or genuine data.

## Implemented in this copy

A confirmed withdrawal deletes the declaration and cascaded card material, credentials, sessions, action tokens, and related outbox rows in one database transaction. Pending registrations linked to the declaration are deleted first. The generic audit event and the database-local number reservation remain. Email-address-derived rate-limit digests and possibly IP-derived counters can remain temporarily; provider records, logs, offline copies and backups are outside the transaction. This is not a complete erasure claim.

A successful QR lookup with no active credential shows Declaration not found. A transport or database failure shows Verification unavailable. The staging confirmation lifetime is now 30 minutes to match the existing email copy. None of these changes has been deployed.

## Incomplete safeguards — launch blockers

* Database-local reservations are not an independent register. Restore can allow reissue; registration must not be enabled for real data until independent durable reservation and fail-closed completeness checks exist and are tested.
* There is no independent withdrawal journal or reconciliation gate. Restoring an old backup can reactivate a withdrawn declaration. Never restore a snapshot into a public or live service without an independently verified complete reconciliation, or a procedure that discards all uncertain records.
* There is no hosted scheduler, remote encrypted backup storage, retention, inventory, health monitoring, alerts or production recovery runbook. The synthetic backup script is only an isolated pipeline experiment, not a backup system.
* Cleanup jobs, operational retention and provider-specific deletion remain to be implemented and verified. Email-derived rate-limit records require an explicit policy and implementation.
* A private synthetic R2 backup bucket and short-lived scoped test credential have since been created by the user; synthetic read/write tests passed. The backup scheduler is not connected to R2.

## Local test evidence

The synthetic Node/PostgreSQL suite passed 91 tests. A pg_dump piped directly into GnuPG using a temporary test key produced a 6,648-byte encrypted archive in 0.72 seconds on the local machine. The snapshot had zero declaration rows, so it does not predict real backup sizes, runtime, restoration success with actual data, or infrastructure costs. The archive decrypted and its schema restored into a separate local empty database. Missing encryption recipient, duplicate filename, and nonlocal target were rejected. These tests do not prove the system is safe after withdrawal or a disaster.

The daily/hourly policy, external immutability or deletion protection, encryption key custody, independent monitoring, and restore drills require implementation after storage and account choices have been authorised. Always reconcile against a trustworthy independent number register and withdrawal evidence before allowing a restored system to accept traffic. If the necessary evidence is absent or incomplete, fail closed rather than assuming no withdrawals occurred.

See [synthetic-backup-recovery-test.md](synthetic-backup-recovery-test.md) for the local scheduled-run prototype, fail-closed synthetic recovery experiment and outstanding launch blockers.
