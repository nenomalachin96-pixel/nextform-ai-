---
name: Controlled confirmations
description: Keyboard focus restoration for application-controlled destructive dialogs.
---

When a confirmation dialog is opened through external state rather than its dialog trigger primitive, retain the invoking element and restore focus to it after cancel or Escape, provided it remains connected to the document.

**Why:** Authenticated browser tests found that controlled confirmations did not restore focus, and a centered confirmation could overflow a narrow mobile viewport.

**How to apply:** For controlled confirmations, isolate Escape from the parent dialog, restore focus after cancel/Escape only if the trigger remains connected, constrain width to viewport gutters, and test bounds on mobile.

Before asserting mobile viewport bounds in a browser test, wait for the dialog's entry animation to settle.

**Why:** A bounding-box read during the entrance animation can report transient overflow even when the final dialog fits.

**How to apply:** Wait until the dialog is visible and its entrance motion has finished before reading its bounds.
