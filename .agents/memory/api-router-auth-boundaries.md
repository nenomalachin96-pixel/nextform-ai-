---
name: API router auth boundaries
description: Keep API-key authentication separate from session-protected routes in the composed Express router.
---

Mount API-key routers before session-protected routers whose router-level middleware rejects unmatched requests. Otherwise a valid Bearer request can be rejected by an earlier session guard before reaching its own API-key scope check.

**Why:** End-to-end QA showed the isolated handler returned the expected 403 for an insufficient scope, while the composed app returned 401 because an earlier session middleware intercepted the route.

**How to apply:** When adding routers to the shared API router, inspect earlier router-level middleware and verify no-key, invalid-key, insufficient-scope, and authorized requests over HTTP against the composed app.
