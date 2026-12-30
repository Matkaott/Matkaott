# Backup and recovery

How to back up the Matka database, encrypt it, and bring it back. This was rehearsed on one PC
with test data (#135). It has not been run against a hosted database. See
[what production still needs](#what-production-still-needs).

## What you need

- The PostgreSQL 18 client programs (`pg_dump`, `pg_restore`, `psql`) on the `PATH`. They must not
  be older than the server.
- `pnpm install` and `pnpm exec turbo build --filter=@matka/database` run in this repository.
- `MIGRATION_DATABASE_URL` for the `matka_migrate` role. It can read every table, so treat the
  shell that holds it as sensitive.
- `MATKA_BACKUP_KEY`, 64 hex characters. Make one with `openssl rand -hex 32`.

Keep the key in a password manager or secret store, away from the backups, with a second copy that
another person can reach. **Without the key a backup cannot be read by anyone.** Keep an old key
for as long as any backup made with it. Keys, passwords and backups never go in git.

## Make a backup

```sh
node packages/database/backup.mjs backup /private/folder/matka-2027-01-01T0600Z.matkabackup
```

The app can keep running. The backup holds the database as it was when the command started.
Count it only when the command prints `backup finished` and exits with 0. It never replaces an
existing file, and a failed run removes its own. If the computer stops part way, delete the
leftover file; restoring it would be refused.

The file is encrypted with AES-256-GCM as it is written, so readable data never reaches the disk.
It contains every table, the migration history, and the permissions of `matka_app`. It does not
contain the database roles or their passwords, videos, or the app's own settings and secrets.

## Restore

Restore into a new, empty database and switch the app to it. Never restore over the old one, which
may still hold newer payments.

1. **Stop the web app and the worker**, or keep them pointed away from the new database until the
   last step. Write down the time.
2. **Create the database.** On a new server, create it and run `packages/database/provision.sql` as
   in [PostgreSQL and Prisma](../README.md#postgresql-and-prisma). On a server that already has both
   roles, run this instead as an administrator:

   ```sh
   createdb --template=template0 matka_restored
   psql -X -d matka_restored -v ON_ERROR_STOP=1 -c \
     'GRANT USAGE, CREATE ON SCHEMA public TO matka_migrate; GRANT USAGE ON SCHEMA public TO matka_app'
   ```

3. **Restore**, with `MIGRATION_DATABASE_URL` naming the new database:

   ```sh
   node packages/database/backup.mjs restore /private/folder/matka-2027-01-01T0600Z.matkabackup
   ```

   The whole file is checked before any of it is used. The data then goes in completely or not at
   all. At the end every viewer and staff member is signed out, because a sign-in ended after the
   backup would otherwise work again.

   Go on only after `restore finished`. If it stops after the data is in, drop the database and
   start again, because old sign-ins may still work in it.
4. **Bring it up to date:** `pnpm --filter @matka/database migrate`. Run it twice. The second run
   must say there are no pending migrations. Use the app version you will reopen with.
5. **Reconcile** what happened after the backup. See the next section.
6. **Check** the permissions and the main numbers before opening:

   ```sql
   -- Paid orders without access, and access without its paid order. Expect 0 and 0.
   SELECT count(*) FROM "Order" o LEFT JOIN "AccessGrant" g ON g."orderId" = o.id
     WHERE o.status = 'PAID' AND g.id IS NULL;
   SELECT count(*) FROM "AccessGrant" g LEFT JOIN "Order" o ON o.id = g."orderId"
     WHERE g.reason = 'PURCHASE' AND o.status IS DISTINCT FROM 'PAID';
   -- Everyone is signed out. Expect 0 and 0.
   SELECT count(*) FROM "DeviceSession" WHERE "revokedAt" IS NULL;
   SELECT count(*) FROM "StaffSession" WHERE "revokedAt" IS NULL;
   ```

   The second number can include refunded orders once refunds exist. Look at each one.
7. **Reopen.** Point `DATABASE_URL` at the new database, start the worker and the web app, sign in
   as a viewer and as staff, and play a title. Write down the time. Keep the old database, closed to
   the app, until the payments are reconciled.

## Reconcile what the backup missed

| Changed after the backup | What to do |
| --- | --- |
| A payment confirmed for an order that is in the backup | Send the provider's confirmation again. Access is added once, however often it is sent. The paid period starts when it is replayed. |
| An order made after the backup | The confirmation is refused, because the order is gone. Match the provider's payment list with `Order`, then grant the access or refund. |
| A new account | The viewer signs in again and gets a new account. Reconnect any payment as above. |
| A viewer's deletion or cleared history | Apply it again **before reopening**. |
| Staff access removed or an account suspended | Apply it again **before reopening**. Compare staff, roles and suspensions with your own record of changes. |
| Plans, titles and homepage edits | Staff make them again. Titles whose rights ended are withdrawn by the worker. |

## Rehearsal results, 29 December 2026

One Windows laptop, PostgreSQL 18, source and replacement servers both local.

| Test database | Size | Backup | File | Restore, sign-out and migration check |
| --- | --- | --- | --- | --- |
| Test suite data | 12 MB | 0.6 s | 0.2 MB | 1 s (restore and sign-out only) |
| 200,000 accounts, orders and access periods | 548 MB | 11 s | 119 MB | 59 s |

- A restore onto a separate, newly provisioned server matched in tables, checks, triggers, functions
  and permissions. Every row matched except the sign-ins that were ended.
- `matka_app` could still do its work, and could not change an order's amount, delete access, read
  the migration history or create a table.
- A backup from eight migrations earlier restored, migrated forward and ended with the same
  structure as a current database.
- A wrong key, a changed byte anywhere, a cut-off file, a database that is not empty and a restore
  that fails part way were all refused, with no tables left behind.
- The database, worker, API and browser test suites passed on restored databases.
- A payment confirmed again after the restore added access once. Sending it twice changed nothing.

Repeat the main checks with `pnpm --filter @matka/database test:restore`. It needs the client
programs, a disposable `MIGRATION_DATABASE_URL`, and `PGHOST`, `PGPORT`, `PGUSER` and `PGPASSWORD`
for an administrator of that server. It is not part of CI yet.

## What production still needs

The [plan](04-delivery-costs-launch.md) aims to lose at most 15 minutes of data and to be back within
four hours. The restore itself fits easily at this size. The rest is open:

- **15 minutes of data.** These backups only go back to when they were made. Meeting the target needs
  the host's continuous backup with point-in-time recovery. Keep encrypted files as a second copy,
  outside the host's account.
- **Schedule, storage and alerts.** Nothing runs backups automatically yet, and nobody is told when
  one fails.
- **Artwork files.** Once [artwork storage](../README.md#artwork-storage) is on, posters are no longer in
  these backups. The storage zone needs its own copy, such as Bunny's replication or a second zone.
- **Key holders.** Name who holds the key and where its second copy is.
- **How long to keep backups.** They hold phone numbers and payments, so this belongs with the
  privacy decisions in #18.
- **A list of deletions kept outside the database.** It is needed once viewers can delete their data
  or history, so that a restore can apply them again.
- **The provider's payment list,** to find orders made after the backup. This waits for the gateway.
- **A timed rehearsal on the real host,** including moving the app to the restored database.
