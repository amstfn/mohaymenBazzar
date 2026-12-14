---
name: marketplace-qa
description: Plan or automate marketplace acceptance and regression tests.
---

# Marketplace qa

Capture npm test baseline on Node 24. Use synthetic guest, inactive, viewer, seller A and seller B. Create as A, read and comment as viewer, reject viewer creation and B edits, archive as A and verify photo visibility. Check rejected requests leave storage unchanged.

Restart on the same temporary file and verify persisted content. Run focused cases then npm test. Report expected, actual, environment, SHA and skipped reasons. Preview-only checks cannot establish connected acceptance.
