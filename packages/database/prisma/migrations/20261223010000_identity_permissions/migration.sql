BEGIN;
REVOKE INSERT, UPDATE, DELETE ON "LoginChallenge", "DeviceSession" FROM matka_app;

GRANT INSERT ("id", "phone", "codeDigest", "attempts", "createdAt", "retryAt", "expiresAt"),
    UPDATE ("consumedAt") ON "LoginChallenge" TO matka_app;
GRANT INSERT ("id", "accountId", "tokenDigest", "deviceLabel", "createdAt", "expiresAt"),
    UPDATE ("revokedAt") ON "DeviceSession" TO matka_app;
COMMIT;
