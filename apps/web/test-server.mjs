import { createServer } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import next from "next";
import { fixtureDb } from "../../packages/database/fixtures.mjs";

export async function staffServer(t, roleKey = "super_admin") {
  return { base: await webServer(t), ...await staffSession(roleKey) };
}

export async function staffSession(roleKey) {
  const token = randomBytes(32).toString("base64url");
  const staff = await fixtureDb.staffIdentity.create({
    data: {
      email: `${randomUUID()}@example.test`,
      displayName: "Test editor",
      passwordDigest: "disabled",
      roleGrants: { create: { role: { connect: { key: roleKey } } } },
    },
  });
  const { authzVersion } = await fixtureDb.staffIdentity.findUniqueOrThrow({ where: { id: staff.id } });
  await fixtureDb.staffSession.create({
    data: {
      staffId: staff.id,
      authzVersion,
      tokenDigest: createHash("sha256").update(token).digest("hex"),
      expiresAt: new Date(Date.now() + 3600000),
    },
  });
  return { cookie: `__Host-matka-staff=${token}`, staffId: staff.id };
}

export async function webServer(t) {
  const app = next({ dev: false });
  await app.prepare();
  const server = createServer(app.getRequestHandler());
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    server.close();
    await app.close();
    await fixtureDb.$disconnect();
  });
  return `http://127.0.0.1:${server.address().port}`;
}
