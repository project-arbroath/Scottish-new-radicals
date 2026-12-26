# R2 setup proposal — review only

No account subscription, bucket, key, schedule or deployment has been created. This is a proposed synthetic-first design, not working infrastructure or an approval to activate a chargeable service.

## Proposed private buckets

| Purpose | Proposed configuration | Important limitation |
| --- | --- | --- |
| Encrypted backups | Standard storage; private; separate credentials. 24 hourly and 7 daily recovery points after successful verification, plus a short recovery margin. Apply narrowly scoped retention/lock rules only once deletion and restore testing are designed. | No public endpoints. Encrypt before upload. Backups can include withdrawn data until expiry. Locks must not conflict with the approved retention policy. |
| Allocated numbers | Standard storage; private; one create-once object per 12-digit number, with atomic `If-None-Match: *`; protect against deletion and overwrite with a bucket lock. No names, emails or declaration status. | Treat identifiers and provider metadata as potentially pseudonymous. Normal writer must not administer locks. Cloudflare administrators can remove lock rules, so controls and an independent recovery copy are needed. |
| Withdrawal reconciliation | Standard storage; private; minimum opaque record linking to a backup-restorable record, separately access-controlled. Retain only while relevant restore points can exist, plus the agreed margin. | Design and completeness protocol are not implemented. An available bucket or journal is not proof that all withdrawals were captured. Restoration must remain isolated and fail closed whenever completeness is uncertain. |

All three buckets reside in one provider and account. They are independent from Supabase, but not independent of each other. Account compromise, billing problems or provider outage are shared failure modes. An additional offline protected copy and independently held encryption key are proposed; the copy's completeness and update procedure need design and tests.

## Operational rules to implement

* Reserve the number independently and confirm the conditional write before it can be issued. Ambiguous timeouts are never grounds to reuse it. Fail issuance closed if the reservation store or completeness evidence is unavailable.
* Withdrawal remains unconditional and deletes the live record even if external storage is unavailable. Since a withdrawal may occur while the journal is unavailable, an older backup may be activated only when reconciliation completeness is independently established. If it cannot be established, block recovery of potentially withdrawn records; sacrificing uncertain active records requires an approved recovery procedure.
* The backup writer has the encryption public key, not the decryption key. Keep the recovery private key separately offline, with a separately stored recovery copy and access by two named responsible people. Test key recovery without sending keys through chat or storing them beside backups.
* Restrict credentials to the relevant bucket and purpose. R2's documented object read/write role includes object-level write access, and its exact delete permissions must be tested; do not assume append-only from its label. Give the restoration operator read-only access where possible. No runtime credential may change bucket policies. Protect administrator accounts with 2FA and separate roles.
* Use a scheduler with independent missed-run monitoring. GitHub Actions scheduled runs can be delayed and do not alone prove that backups or alerts ran; its cost, limits and default-branch constraints must be assessed. Verify encrypted upload and perform regular isolated recovery drills.
* Keep synthetic and eventual production data, keys, buckets and tokens separate. Test operational failures, partial writes, concurrent reservations, service outages, withdrawals during outages, loss of the latest backup, and incomplete evidence before any production deployment.

## Illustrative costs, not measured production usage

Cloudflare R2 Standard includes 10 GB-month, 1 million Class A and 10 million Class B requests each month. Backups alone involve roughly 720 hourly uploads in a 30-day month plus about 30 daily copies/uploads, listings and checks. If each of 31 retained encrypted recovery points were 10 MB, snapshot storage would be roughly 310 MB, excluding metadata, locked objects and the two registers. These are assumptions, not measurements. Initial R2 usage should fit in the free allowance under that example, not a cost guarantee; retries, abuse, historical numbers and other account usage add to it. Verify actual object charges, request counts and billing before launch.

A Cloudflare account and an R2 subscription checkout are required. Usage beyond the allowance is billed; email alerts are not a proven hard cap. Confirm payment-method requirements and actual displayed terms in the dashboard before seeking explicit approval. Do not select Infrequent Access, which is outside the Standard free allowance. No chargeable service may be activated without approval.

## Decisions for review before provisioning

1. Choose project account ownership and appoint a second administrator; both use 2FA and retain recovery codes securely.
2. Agree an acceptable data location and review Cloudflare's processing terms. An EU jurisdiction is available, but is not a UK-specific residency guarantee; location cannot be changed after bucket creation.
3. Agree backup key custody, recovery margin and an independent copy of the number register.
4. Review the concrete journal completeness protocol and the outage/restore fail-closed procedure before implementation or real data.
5. Approve subscription/checkout separately only after confirming displayed billing and potential charges. Later approve creation of synthetic-only buckets and tokens; do not share credentials in chat.

References: https://developers.cloudflare.com/r2/pricing/ ; https://developers.cloudflare.com/r2/get-started/ ; https://developers.cloudflare.com/r2/reference/consistency/ ; https://developers.cloudflare.com/r2/buckets/bucket-locks/ ; https://developers.cloudflare.com/r2/api/tokens/ ; https://developers.cloudflare.com/r2/reference/data-location/ ; https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows
