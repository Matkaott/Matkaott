import { NextResponse } from "next/server";
import { cookieDigest, replacementCookie, sessionCookie } from "../viewer";
import { apiError } from "../errors";

export async function POST(request: Request) {
  const tokenDigest = cookieDigest(request, sessionCookie);
  const replacementDigest = cookieDigest(request, replacementCookie);
  if (tokenDigest || replacementDigest) {
    try {
      const { db } = await import("@matka/database");
      if (tokenDigest)
        await db.deviceSession.updateMany({
          where: { tokenDigest, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      if (replacementDigest)
        await db.loginChallenge.updateMany({
          where: { replacementDigest },
          data: { replacementDigest: null },
        });
    } catch {
      return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 30 });
    }
  }
  const response = NextResponse.json({ signedOut: true });
  for (const name of [sessionCookie, replacementCookie]) {
    response.cookies.set(name, "", {
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "strict",
      maxAge: 0,
    });
  }
  return response;
}
