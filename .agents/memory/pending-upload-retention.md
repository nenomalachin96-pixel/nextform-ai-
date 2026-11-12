---
name: Pending upload retention
description: User's policy for automatic cleanup and recovery of incomplete document uploads.
---

Automatic cleanup of incomplete document uploads must remain opt-in. The existing 24-hour threshold is implementation history, not an approved retention policy; do not enable it or choose another period without an explicit decision. While cleanup is off, expired pending uploads remain visible and recoverable by their owner, and a failed verification must not implicitly delete their file or row. The existing user-confirmed manual deletion remains available.

**Why:** the user required reversible protection because an age-based cleanup can permanently delete private files and metadata.

**How to apply:** keep every scheduled, list-triggered, and retry-triggered age cleanup behind an explicit opt-in; preserve owner-scoped recovery when disabled and document any unresolved retention decision.
