# Synthetic completeness and recovery: local review

**Investigation closed by the project decision.** The documented loss window is accepted as a limitation of the agreed three-layer design; it is not a finding that recovery is proven safe. Continue to block recovered databases whenever evidence is materially uncertain. No further completeness experiment is planned without a concrete implementation issue.

## Changes

- Both synthetic reconciliation paths now require the recovery guard to exist and contain exactly one true blocked row. They lock it against concurrent modification during reconciliation. Missing, empty or contradictory guards prevent all reconciliation changes.
- Both paths reject a supplied issued-number list that omits a reservation already present in the restored backup. The number-based path also rejects a known withdrawn number missing from the supplied issued list. These checks detect known contradictions; they do not certify an inventory as complete.
- The local synthetic discard-on-uncertainty restore creates a blocked guard row before loading the archive. It still discards restored declarations, leaves the database blocked and never authorises reuse.
- The existing application guard continues to block all exposed service operations when the sentinel exists. No mechanism to unblock a restored database has been added.

## Tested locally

The full local suite passed 136 tests, including a new synthetic test that backs up a declaration, withdraws it locally, loses the pending withdrawal task before export, restores the old backup and supplies an apparently available but incomplete evidence list. The declaration is present in the restored database because its withdrawal is unknown there; the result remains blocked and both registration and QR verification fail closed. Existing tests cover restoration from an encrypted older synthetic archive, post-backup number reservations, incomplete known inventories, interrupted writes, provider failures, rollback and concurrent behaviour. The R2 restore wrapper's mocked invalid-name and failed-download test also passed.

No external service or hosted database was contacted. These tests use fabricated data and disposable local databases. This is not a successful recovery of a declaration through a loss of unexported withdrawal evidence.

## Remaining blocker

The current three-layer design commits the live deletion and pending task in the same database transaction, then asynchronously exports the marker and controller notice. If that database and task are lost before either external sink records the event, an old backup and apparently healthy external stores cannot reveal the missing withdrawal. Similarly, a list of known reservation markers cannot alone prove no issued number is absent. Guard checks, counts, reviewed inventories, create-once writes, email acceptance and boolean readiness signals do not establish completeness.

A safe recovery release requires independently trustworthy evidence covering the relevant interval and a failure protocol that cannot silently lose accepted withdrawal/issuance events. The design and operational assumptions for such evidence are not yet implemented or proven; introduce no new external service or architecture without identifying and reviewing the genuine blocker. Until that work is reviewed and demonstrated, restored databases stay isolated and blocked, including for registration and verification. A fresh synthetic hosted trial and its exact restrictions still require separate design/approval; the hosted runtime remains disabled.

The guard is a synthetic application control, not protection against an administrator deliberately dropping or bypassing it. The tests do not establish production safety, account/provider lock behaviour, legal compliance, real-world evidence completeness, nor recovery availability after infrastructure loss.
