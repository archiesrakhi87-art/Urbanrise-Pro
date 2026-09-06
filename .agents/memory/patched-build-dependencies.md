---
name: Patched transitive build dependencies
description: Why security-patched transitive packages are also declared directly at workspace root.
---

When security overrides replace Orval, Ajv, Vite, or Express transitive packages, keep matching direct workspace declarations for the overridden build/runtime dependencies.

**Why:** With this pnpm workspace and the current upstream package metadata, overrides alone can leave patched packages unlinked. That caused codegen or builds to fail with missing `js-yaml`, `fast-uri`, `postcss`, or `qs`, even though the parent package referenced them.

**How to apply:** After changing a security override, run API codegen plus both API and frontend production builds. If an overridden transitive package is unresolved, declare that exact safe version directly at workspace root rather than removing the security fix.