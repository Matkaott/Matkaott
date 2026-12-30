# Staff access implementation

Staff identities are separate from viewer accounts. A staff identity stores a
lower-case email, a scrypt password digest and an individual TOTP secret. Login
first verifies the password, then requires a short-lived MFA challenge verified
with `otplib`. A successful challenge creates an opaque, HTTP-only
`__Host-matka-staff` cookie. The database stores only its SHA-256 digest.
Send email and password as JSON to `POST /api/v1/admin/login`, then send
the returned challengeId and authenticator code to `POST /api/v1/admin/mfa`.
Challenges expire after five minutes or five failed attempts. Ten wrong passwords,
or ten wrong codes across all of a person's challenges, refuse that person's sign-in
until fewer than ten fall within the last 15 minutes. The reply does not say so. Each TOTP
time step can be used once per staff member. The session expires after
eight hours. `POST /api/v1/admin/logout` revokes it and clears the cookie.

Starter roles are `content`, `publisher`, `support`, `finance` and
`super_admin`. Permissions are explicit role-to-permission or per-staff grants;
subscriber access does not imply individual viewing analytics. Changes to a
role or either grant table revoke affected sessions in the database trigger.
Requests also compare the session authorization version before returning a
principal.

`/admin` requires `audit.read`. `POST /api/v1/admin/uploads` requires
`media.upload`, records the actor and reason, and returns `503` until a video
library is configured. It then signs an upload for one asset's video for an hour
and never returns the provider key. Every staff
action audit record stores an actor where known, a bounded reason, an outcome,
and no request payload. Passwords, tokens, MFA codes, contact identifiers
and title values are excluded.

Provision staff identities and their TOTP secrets with the migration/fixture
database role. Runtime routes do not create or edit staff identities, roles or
grants.
