---
name: marketplace-data
description: Change SQLite schema, transactions or backup and restore.
---

# Marketplace data

Inspect db/001-initial.sql and user_version. Use a disposable file outside public. Enable foreign keys and busy timeout per connection. Test fresh creation, upgrade from previous version and repeat startup without reapplying migrations.

Run node --test db/schema.test.mjs. Force a failed photo replacement and compare previous rows. Use a SQLite-aware backup, restore separately, run integrity_check and foreign_key_check and compare counts and photo hashes. Report version, recovery point and discrepancies.
