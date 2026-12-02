# Architecture rules
- Keep appointment reschedule/repeat controls in a focused child of BookingEditDialog; share pure scheduling rules with tests to preserve existing editing behaviour.
- Sync clients on future booking inserts through a fail-open database trigger so every booking entry path uses the same matching rules.
- Check appointment clashes with an authenticated, business-scoped RPC so restricted calendar views do not hide scheduling conflicts.
- Keep appointment digests isolated from client messaging: use London-local calendar boundaries, direct Brevo sending, and conditional send-history claims to prevent concurrent duplicate sends.