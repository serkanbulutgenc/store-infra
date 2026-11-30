# Restore drill log

Procedure: runbook, "Backups and restore drill" (`scripts/restore.sh AGE_IDENTITY_FILE [--date YYYY-MM-DD]`). Delete the private key from the server afterwards.

At least one successful drill is required before go-live.

## Template (copy per drill)

- Date:
- Run by:
- Backup date restored:
- Command:
- Result (pass / fail):
- Checks seen: database restored, media present, HTTP check on the scratch stack
- Time taken:
- Private key removed from server: yes / no
- Problems and follow-ups:

## Drills

### 2026-11-30

- Date: 2026-11-30
- Run by: Owner (Serkan)
- Backup date restored: 2026-11-30 (database `db-2026-11-30`; media full 2026-11-29 and incremental 2026-11-30)
- Command: `scripts/restore.sh /dev/shm/store-backup.key --keep`
- Result (pass / fail): pass
- Checks seen: api `/health` 200 and storefront 200 on the scratch stack; 276 migrations applied; row counts of 163 tables compared with the live store, all equal except `messaging_message` (live 52, restored 50; the live store had kept running since the backup); media files 174 restored, 174 live
- Time taken: 1 min 37 s for the restore script
- Private key removed from server: yes
- Problems and follow-ups: the private key was hard to find, and the file had extra lines before the key that made `age` reject it (removed from the server copy). Resolved the same day (reported by the Owner): the stored key file was cleaned and checked, saved in the password manager and printed. The scratch stack was removed afterwards (`down -v`). No visual check of the pages is recorded.
