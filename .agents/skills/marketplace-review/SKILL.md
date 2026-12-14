---
name: marketplace-review
description: Review a patch or independently verify a marketplace candidate.
---

# Marketplace review

Pin base and candidate. Inspect git diff BASE...HEAD and map changed paths to acceptance criteria. Review affected callers and rejection paths. For independent review use a fresh reviewer uninvolved in implementation with a clean copy of the exact candidate. Reproduce key tests before consulting prior verdicts.

List evidence by severity, file and line. Mark pass, blocked or incomplete with remaining risks. Missing execution is incomplete. Recheck fixes on the new SHA. Never approve your own implementation.
