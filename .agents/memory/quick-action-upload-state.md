---
name: Quick-action upload state
description: Preserving in-memory upload retries while the quick-action dialog changes or closes.
---

The quick-action document uploader must remain mounted while its parent dialog or active action changes. Pending document IDs, selected files, and metadata live in component state and are lost if the uploader is conditionally unmounted.

**Why:** A verification failure can leave an uploaded object awaiting retry or cancellation. Unmounting the uploader either loses the retry path or leaves an incomplete server record with no visible cleanup control.

**How to apply:** Keep the uploader mounted at the quick-action center level, derive its visibility from the active action, and report only active transfer/verification/cleanup work as busy. On reentry, focus the enabled retry or cleanup action when a pending ID disables the file field. Test switching actions and closing/reopening after a settled failure.
