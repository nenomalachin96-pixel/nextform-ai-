---
name: Controlled confirmations
description: Keyboard focus restoration for application-controlled destructive dialogs.
---

When a confirmation dialog is opened through external state rather than its dialog trigger primitive, retain the invoking element and restore focus to it after cancel or Escape, provided it remains connected to the document.

**Why:** An authenticated browser keyboard test showed that the controlled confirmation closed but did not return focus to its initiating action.

**How to apply:** For controlled destructive dialogs, verify focus after cancel/Escape and avoid focusing a trigger that was removed by a successful deletion.
