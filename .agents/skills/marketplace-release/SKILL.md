---
name: marketplace-release
description: Prepare internal pilot deployment and recovery.
---

# Marketplace release

Read docs/delivery.md. Confirm internal target, group, support owner, HTTPS, Node 24.13.1 and persistent disk. Verify Checks for the candidate and a tested backup including photos. Record prior build and compatible database recovery point.

On authorized deployment migrate before serving, verify /healthz, member login, guest denial and persistence across restart. On failure suspend writes, coordinate recovery with database owner, restore compatible pair and repeat checks. Report go/no-go and owner.
