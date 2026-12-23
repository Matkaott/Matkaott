import { z } from "zod";
import { parsePhoneNumberFromString } from "libphonenumber-js/max";

export const phoneNumber = z.string().trim().max(40).transform((input, ctx) => {
  const phone = parsePhoneNumberFromString(input, { defaultCountry: "IN", extract: false });
  if (!phone?.isValid() || phone.ext || !/^\+[1-9]\d{1,14}$/.test(phone.number)) {
    ctx.addIssue({ code: "custom", message: "Invalid phone number" });
    return z.NEVER;
  }
  return phone.number;
});

export const challengeRequest = z.strictObject({ phone: phoneNumber });
export const challengeResponse = z.strictObject({
  challengeId: z.uuid(),
  retryAfterSeconds: z.int().positive(),
});

export const verifyRequest = z.strictObject({
  challengeId: z.uuid(),
  code: z.string().regex(/^\d{6}$/),
});
export const replaceRequest = z.strictObject({ deviceId: z.uuid() });
export const admissionResponse = z.union([
  z.strictObject({ next: z.enum(["plans", "home"]) }),
  z.strictObject({
    next: z.literal("replace"),
    devices: z.array(z.strictObject({ id: z.uuid(), label: z.string(), signedInAt: z.iso.datetime() })),
  }),
]);

const asset = { assetId: z.uuid() };
const current = { generation: z.uuid(), token: z.string().regex(/^[\w-]{43}$/) };
export const playbackCommand = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("sessions"), ...asset }),
  z.strictObject({ action: z.literal("transfer"), ...asset, generation: z.uuid(), confirmed: z.literal(true) }),
  z.strictObject({ action: z.literal("heartbeat"), ...current }),
  z.strictObject({ action: z.literal("media"), ...current, quality: z.union([z.literal(180), z.literal(360)]) }),
  z.strictObject({ action: z.literal("progress"), ...current, seconds: z.int().min(0).max(2147483647) }),
  z.strictObject({ action: z.literal("stop"), ...current }),
]);

const decimal = z.string().regex(/^(0|[1-9][0-9]*)$/).transform(Number);

const limit = z.int().min(1).max(100);
const offset = z.int().nonnegative();

export const pageQuery = z.strictObject({
  limit: decimal.pipe(limit).default(20),
  offset: decimal.pipe(offset).default(0),
});

export const pageInfo = z.strictObject({ limit, offset, nextOffset: offset.nullable() });

export const plansResponse = z.strictObject({
  items: z.array(z.strictObject({
    offerVersion: z.string().min(1),
    planId: z.uuid().optional(),
    name: z.string().min(1).optional(),
    durationDays: z.int().positive().optional(),
    amountMinor: z.int().nonnegative(),
    originalMinor: z.int().nonnegative().optional(),
    savingsMinor: z.int().nonnegative().optional(),
    discountPercent: z.number().nonnegative().max(99.99).optional(),
    currency: z.string().regex(/^[A-Z]{3}$/),
    billingMethod: z.enum(["PREPAID", "RECURRING"]).optional(),
    estimatedPaidThrough: z.iso.datetime().nullable().optional(),
    nextChargeAt: z.iso.datetime().nullable().optional(),
    hot: z.boolean().optional(),
    eligible: z.boolean(),
  })),
  page: pageInfo,
});

export type PlansResponse = z.infer<typeof plansResponse>;

export const errorResponse = z.strictObject({
  error: z.union([
    z.strictObject({ code: z.enum(["INVALID_REQUEST", "FORBIDDEN", "INTERNAL_ERROR", "LEASE_EXPIRED"]) }),
    z.strictObject({
      code: z.enum(["RATE_LIMITED", "UNAVAILABLE"]),
      retryAfterSeconds: z.int().positive(),
    }),
  ]),
});

export type ApiError = z.infer<typeof errorResponse>["error"];
