---
name: Conditional route tests
description: Load test-only Express routes only after their environment is ready.
---

When an Express route conditionally registers test endpoints at module load, establish its test environment before dynamically importing that route in a standalone test.

**Why:** Static imports run before test setup code, so later environment assignments cannot enable conditional route registration.

**How to apply:** For standalone server-route tests, set test mode and temporary-storage configuration before dynamically importing the route; keep the actual storage directory temporary and isolated.
