---
name: marketplace-api
description: Design, implement or review membership, listings, photos and comments.
---

# Marketplace api

Read docs/architecture.md. Map method and path to active member, seller and owner requirements. Bind OIDC issuer and subject to members.identity_key when using OIDC. Verify cookie flags, origin and CSRF on writes and enforce ownership in parameterized SQL.

Test 401, 403, hidden resource 404 and field errors 422. For photos check actual format, dimensions, rate and size before conversion. Strip metadata, limit to three WebP outputs of at most 1048576 bytes each and authorize reads including archives. Report contract differences and denial evidence.
