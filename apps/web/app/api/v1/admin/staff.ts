import "server-only";
import { scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { verify } from "otplib";
import type { Prisma } from "@matka/database";
import { cookieDigest, newToken } from "../viewer";
import { apiError } from "../errors";

const cookie = "__Host-matka-staff";
const sessionSeconds = 8 * 3600;
// Wrong passwords, and separately wrong codes, that one person may enter in a window. The
// answer stays the same once they run out, so it does not reveal which accounts exist.
const maxGuesses = 10;
const windowStart = () => new Date(Date.now() - 15 * 60_000);
const denied = () => apiError({ code: "FORBIDDEN" });
const getDb = async () => (await import("@matka/database")).db;

export function sessionCookie(value: string) {
  return `${cookie}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${value ? sessionSeconds : 0}`;
}

// Only server-defined action names and reasons belong in the audit log.
function audit(tx: Prisma.TransactionClient, actorStaffId: string | null, action: string,
  outcome: "SUCCESS" | "DENIED" | "FAILURE", reason: string) {
  return tx.staffAuditRecord.create({ data: {
    actorStaffId, resourceType: "staff", action, outcome, reason,
  } });
}

export async function startStaffLogin(email: string, password: string) {
  const db = await getDb();
  const staff = await db.staffIdentity.findUnique({ where: { email } });
  const [, salt, hex] = /^scrypt\$16384\$8\$1\$([^$]+)\$([0-9a-f]{64})$/.exec(staff?.passwordDigest ?? "") ?? [];
  const candidate = await promisify(scrypt)(password, salt ?? "unknown-identity", 32) as Buffer;
  // Only guesses made before the limit count, so guessing on does not lock the owner out for longer.
  const guesses = staff && await db.staffAuditRecord.count({ where: {
    actorStaffId: staff.id, action: "staff.login", reason: "Invalid credentials", createdAt: { gt: windowStart() },
  } });
  if (guesses && guesses >= maxGuesses) {
    await audit(db, staff.id, "staff.login", "DENIED", "Too many attempts");
    return denied();
  }
  if (!staff || staff.disabledAt || !staff.mfaEnabled || !staff.mfaSecret || !hex ||
      !timingSafeEqual(candidate, Buffer.from(hex, "hex"))) {
    await audit(db, staff?.id ?? null, "staff.login", "DENIED", "Invalid credentials");
    return denied();
  }
  const challenge = await db.staffMfaChallenge.create({ data: {
    staffId: staff.id, authzVersion: staff.authzVersion, expiresAt: new Date(Date.now() + 300000),
  } });
  return Response.json({ mfaRequired: true, challengeId: challenge.id },
    { status: 202, headers: { "Cache-Control": "no-store" } });
}

export async function completeStaffMfa(id: string, code: string) {
  const db = await getDb();
  const owner = await db.staffMfaChallenge.findUnique({ where: { id }, select: { staffId: true } });
  if (!owner) return denied();
  return db.$transaction(async tx => {
    // One lock per person, because their challenges share a limit.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${owner.staffId}, 1))`;
    const row = await tx.staffMfaChallenge.findUnique({ where: { id }, include: { staff: true } });
    if (!row || row.consumedAt || row.attempts >= 5 || row.expiresAt <= new Date() ||
      row.staff.disabledAt || !row.staff.mfaEnabled || !row.staff.mfaSecret ||
      row.authzVersion !== row.staff.authzVersion) return denied();
    // A new challenge must not bring new guesses.
    const { _sum: { attempts } } = await tx.staffMfaChallenge.aggregate({
      where: { staffId: row.staffId, createdAt: { gt: windowStart() } }, _sum: { attempts: true },
    });
    if ((attempts ?? 0) >= maxGuesses) {
      await audit(tx, row.staffId, "staff.mfa", "DENIED", "Too many attempts");
      return denied();
    }
    const result = await verify({ token: code, secret: row.staff.mfaSecret });
    if (!result.valid || !("timeStep" in result)) {
      await tx.staffMfaChallenge.update({ where: { id }, data: { attempts: { increment: 1 } } });
      await audit(tx, row.staffId, "staff.mfa", "DENIED", "Invalid second factor");
      return denied();
    }
    // A unique staff/time-step pair also blocks replay through another challenge.
    await tx.staffMfaChallenge.update({ where: { id }, data: { consumedAt: new Date(), usedStep: result.timeStep } });
    const token = newToken();
    await tx.staffSession.create({ data: {
      staffId: row.staffId, tokenDigest: token.digest, authzVersion: row.authzVersion,
      expiresAt: new Date(Date.now() + sessionSeconds * 1000),
    } });
    await audit(tx, row.staffId, "staff.mfa", "SUCCESS", "Second factor verified");
    return Response.json({ authenticated: true }, {
      headers: { "Cache-Control": "no-store", "Set-Cookie": sessionCookie(token.value) },
    });
  });
}

export async function authorize(request: Request, permission: string | null, action: string) {
  if (request.headers.get("sec-fetch-site") === "cross-site") return denied();
  const tokenDigest = cookieDigest(request, cookie);
  if (!tokenDigest) return denied();
  try {
    const db = await getDb();
    const session = await db.staffSession.findUnique({
      where: { tokenDigest, revokedAt: null, expiresAt: { gt: new Date() } },
      include: { staff: { select: {
        disabledAt: true, authzVersion: true, displayName: true, theme: true,
        permissionGrants: { select: { permission: { select: { key: true } } } },
        roleGrants: { select: { role: { select: { key: true, permissions: {
          select: { permission: { select: { key: true } } },
        } } } } },
      } } },
    });
    if (!session || session.staff.disabledAt || session.authzVersion !== session.staff.authzVersion) return denied();
    const { roleGrants, permissionGrants } = session.staff;
    const permissions = new Set([...permissionGrants, ...roleGrants.flatMap(g => g.role.permissions)].map(p => p.permission.key));
    if (!roleGrants.some(g => g.role.key === "super_admin")) permissions.delete("staff.roles.manage");
    if (permission && !permissions.has(permission)) {
      await audit(db, session.staffId, action, "DENIED", "Permission missing");
      return denied();
    }
    return { db, staffId: session.staffId, permissions, displayName: session.staff.displayName, theme: session.staff.theme };
  } catch {
    return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 60 });
  }
}

export async function staffAction(request: Request, permission: string, action: string, providerDisabled = false) {
  const auth = await authorize(request, permission, action);
  if (auth instanceof Response) return auth;
  try {
    await audit(auth.db, auth.staffId, action, providerDisabled ? "FAILURE" : "SUCCESS",
      providerDisabled ? "Upload provider disabled" : "Permission granted");
  } catch {
    return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 60 });
  }
  if (providerDisabled) return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 60 });
  return new Response("Matka OTT staff workspace", { headers: { "Cache-Control": "no-store" } });
}

export async function revokeCurrentStaffSession(request: Request) {
  const tokenDigest = cookieDigest(request, cookie);
  if (!tokenDigest) return;
  const db = await getDb();
  await db.$transaction(async tx => {
    const session = await tx.staffSession.findUnique({ where: { tokenDigest, revokedAt: null } });
    if (!session) return;
    await tx.staffSession.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
    await audit(tx, session.staffId, "staff.logout", "SUCCESS", "Signed out");
  });
}
