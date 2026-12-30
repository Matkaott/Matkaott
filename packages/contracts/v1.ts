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
    devices: z.array(z.strictObject({
      id: z.uuid(), label: z.string(), signedInAt: z.iso.datetime(), lastSeenAt: z.iso.datetime(), streaming: z.boolean(),
    })),
  }),
]);

const asset = { assetId: z.uuid() };
const current = { generation: z.uuid(), token: z.string().regex(/^[\w-]{43}$/) };
export const playbackCommand = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("sessions"), ...asset }),
  z.strictObject({ action: z.literal("transfer"), ...asset, generation: z.uuid(), confirmed: z.literal(true) }),
  z.strictObject({ action: z.literal("heartbeat"), ...current }),
  z.strictObject({ action: z.literal("media"), ...current, quality: z.union([z.literal(180), z.literal(360)]) }),
  z.strictObject({ action: z.literal("stream"), ...current }),
  z.strictObject({ action: z.literal("progress"), ...current, seconds: z.int().min(0).max(2147483647) }),
  z.strictObject({ action: z.literal("stop"), ...current }),
]);

// Where the current lease may stream from, and until when. A renewed lease needs a new link.
export const streamResponse = z.strictObject({ url: z.url(), expiresAt: z.iso.datetime() });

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
    eligibleFrom: z.iso.datetime().nullable().optional(),
  })),
  page: pageInfo,
});

export type PlansResponse = z.infer<typeof plansResponse>;

export const layouts = [
  "Hero carousel",
  "Portrait",
  "Landscape",
  "Top 10",
  "Featured",
  "Categories",
  "Cast",
  "Banner",
] as const;
export const sources = [
  "Manual",
  "New releases",
  "Trending now",
  "Top 10",
  "Continue watching",
  "Recently added episodes",
  "By genre",
  "By cast",
  "Coming soon",
  "Because you watched",
  "My list",
] as const;
const date = z.iso.datetime().nullable();
const section = z
  .strictObject({
    name: z.string().trim().min(1).max(80),
    layout: z.enum(layouts),
    source: z.enum(sources),
    limit: z.int().min(1).max(100),
    visible: z.boolean(),
    filter: z.string().trim().max(2000),
    startsAt: date.optional(),
    endsAt: date.optional(),
  })
  .refine((s) => !s.startsAt || !s.endsAt || Date.parse(s.startsAt) < Date.parse(s.endsAt));
export type Section = z.infer<typeof section>;
export const publishHomeRequest = z.strictObject({ revision: z.int().positive() });
export const scheduleHomeResponse = publishHomeRequest.extend({ scheduledAt: z.iso.datetime() });
export const restoreHomeRequest = publishHomeRequest.extend({ sourceRevision: z.int().positive() });
export const homeLayout = publishHomeRequest.extend({ sections: z.array(section).min(1).max(50) });
export const titleFormats = ["Series", "Film", "Short film"] as const;
export type TitleFormat = (typeof titleFormats)[number];
// The crops made from each artwork upload, as used in image paths.
export const artworkKinds = ["poster", "landscape", "hero_mobile", "square"] as const;
export type ArtworkKind = (typeof artworkKinds)[number];
export const titleCard = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  format: z.enum(titleFormats),
  genre: z.string(),
  cast: z.array(z.string()),
  story: z.string(),
  artwork: z.strictObject({ id: z.uuid(), alt: z.string() }).nullable(),
});
export type TitleCard = z.infer<typeof titleCard>;
// How far through something is. 100 means finished. null while the running time is unknown.
const percent = z.int().min(0).max(100).nullable();
// Something the viewer can start: a film's main feature or one episode.
const playable = z.strictObject({
  assetId: z.uuid(),
  minutes: z.int().positive().nullable(),
  // Where this viewer stopped last time, or 0.
  seconds: z.int().min(0),
  percent,
});
export const titleDetail = titleCard.extend({
  genres: z.array(z.string()),
  rating: z.string(),
  advice: z.string().nullable(),
  descriptors: z.array(z.string()),
  languages: z.array(z.string()),
  // Films and short films only. Series play by episode.
  feature: playable.nullable(),
  seasons: z.array(
    z.strictObject({
      number: z.int().positive(),
      name: z.string().nullable(),
      // In episode order. media is null until the episode can be watched.
      episodes: z.array(
        z.strictObject({
          number: z.int().positive(),
          name: z.string().nullable(),
          synopsis: z.string().nullable(),
          media: playable.nullable(),
        }),
      ),
    }),
  ),
  // An approved trailer can be played from /api/v1/titles/{id}/trailer.
  trailer: z.boolean(),
  // The viewer has paid access and has declared their age, so playback is allowed.
  canPlay: z.boolean(),
});
export type TitleDetail = z.infer<typeof titleDetail>;
export const continueWatchingItem = z.strictObject({
  titleId: z.uuid(),
  // The episode to watch next. null for films and short films.
  episode: z
    .strictObject({ season: z.int().positive(), number: z.int().positive(), name: z.string().nullable() })
    .nullable(),
  percent,
});
export type ContinueWatchingItem = z.infer<typeof continueWatchingItem>;
export const continueWatchingResponse = z.strictObject({ items: z.array(continueWatchingItem) });
export const hideContinueWatching = z.strictObject({ titleId: z.uuid() });
export const watchlistResponse = z.strictObject({
  items: z.array(z.strictObject({ titleId: z.uuid(), addedAt: z.iso.datetime() })),
});
// The trailer offered above the plans, with its classification to show before playback.
export const featuredTrailerResponse = z.strictObject({
  trailer: z
    .strictObject({
      titleId: z.uuid(),
      name: z.string(),
      rating: z.string(),
      advice: z.string().nullable(),
      descriptors: z.array(z.string()),
    })
    .nullable(),
});
export type FeaturedTrailer = NonNullable<z.infer<typeof featuredTrailerResponse>["trailer"]>;
export const searchLimit = 100;
const text = z.string().trim().max(searchLimit).optional();
// q matches part of a title, genre or cast name. genre and cast match one whole name.
export const titlesQuery = pageQuery.extend({
  q: text,
  genre: text,
  cast: text,
  format: z.enum(titleFormats).optional(),
});
export type TitlesQuery = z.infer<typeof titlesQuery>;
export const titlesResponse = z.strictObject({ items: z.array(titleCard), page: pageInfo });
export type TitlesResponse = z.infer<typeof titlesResponse>;
// Closest first. Empty when nothing is alike enough.
export const similarResponse = z.strictObject({ items: z.array(titleCard) });
// The server lists item IDs for rows it fills from the catalogue. Coming soon titles
// cannot be watched yet, so they stay apart from the available titles.
export const homeResponse = homeLayout.extend({
  sections: z.array(section.safeExtend({ items: z.array(z.uuid()).optional() })).max(50),
  titles: z.array(titleCard),
  upcoming: z.array(titleCard),
});
export type HomeSection = HomeResponse["sections"][number];
export const homeDraft = homeLayout.extend({ scheduledAt: date });
export const saveHomeRequest = homeDraft.extend({ note: z.string().trim().max(240).optional() });
export type SaveHomeRequest = z.infer<typeof saveHomeRequest>;
export const homePreviewTime = z.iso.datetime();
export const editorHomeResponse = homeDraft.extend({
  editor: z.string(),
  history: z.array(z.strictObject({ revision: z.int().positive(), editor: z.string(), note: z.string() })),
  scheduled: z.boolean(),
  titles: homeResponse.shape.titles,
});
export type EditorHomeResponse = z.infer<typeof editorHomeResponse>;
export const publishHomeResponse = homeDraft.extend({ publishedRevision: z.int().positive() });
export type HomeResponse = z.infer<typeof homeResponse>;
export type HomeDraft = z.infer<typeof homeDraft>;
export type PublishHomeResponse = z.infer<typeof publishHomeResponse>;

export const readinessItems = ["MEDIA", "RIGHTS", "RATING", "DESCRIPTORS", "INDIA_AVAILABILITY"] as const;
export type ReadinessItem = (typeof readinessItems)[number];
export const titleActions = ["submit", "approve", "publish", "return", "schedule", "withdraw"] as const;
export type TitleAction = (typeof titleActions)[number];
export const titleActionRequest = z.strictObject({
  revision: z.int().positive(),
  note: z.string().trim().max(240).optional(),
});
export const scheduleTitleRequest = titleActionRequest.extend({ publishAt: z.iso.datetime({ offset: true }) });

export const uploadRequest = z.strictObject({ assetId: z.uuid() });
// Permission to send one video's file to the provider. expires is in Unix seconds.
export const uploadResponse = z.strictObject({
  endpoint: z.url(),
  libraryId: z.string(),
  videoId: z.uuid(),
  expires: z.int().positive(),
  signature: z.string(),
});
export type UploadGrant = z.infer<typeof uploadResponse>;

export const errorResponse = z.strictObject({
  error: z.union([
    z.strictObject({ code: z.enum(["INVALID_REQUEST", "FORBIDDEN", "NOT_FOUND", "INTERNAL_ERROR", "LEASE_EXPIRED", "STALE_REVISION"]) }),
    z.strictObject({
      code: z.enum(["RATE_LIMITED", "UNAVAILABLE"]),
      retryAfterSeconds: z.int().positive(),
    }),
    z.strictObject({ code: z.literal("NOT_READY"), missing: z.array(z.enum(readinessItems)).min(1) }),
  ]),
});

export type ApiError = z.infer<typeof errorResponse>["error"];
