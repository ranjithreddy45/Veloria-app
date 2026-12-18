"use server";

import { unstable_cache } from "next/cache";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getPublicContact } from "@/lib/public/business-contact";
import { isCredibleSlotPrice } from "@/lib/pricing/credible-slot-price";
import type { YieldRuleInput } from "@/lib/pricing/yield-engine";
import { addDaysISO, FROM_PRICE_WINDOW_DAYS, hallFromPrice, istTodayISO, type HallDemandSignal, type HallPricingInputs } from "@/app/(guest)/app/venues/_lib/hall-pricing";
import { resolveHallAddress, safeHttpUrl, textOrNull, type ResolvedAddress } from "@/app/(guest)/app/venues/_lib/hall-info";
import { videoTarget, type VideoTarget } from "@/app/(guest)/app/venues/_lib/video";
import {
  HALL_CAP_BANDS,
  capacityInBand,
  hallMatchesSearch,
  parseHallSearch,
  topAmenities,
  type HallAvailability,
  type HallSearch,
} from "@/app/(guest)/app/venues/_lib/hall-search";
import { getPublicAvailabilityGrid } from "@/actions/public-hold.actions";

// ============================================================
// Guest app — PUBLIC reads (no session). Everything here is customer-safe by
// construction: only rows already marked public/approved/active, never
// internal pricing levers (prices leave as final figures only), never other
// customers' identities beyond a first name and initial. When there is
// nothing to show, these return empty — the screens render an honest empty
// state rather than fill the gap.
// ============================================================

export interface GuestPhoto {
  id: string;
  url: string;
  title: string | null;
  tags: string[];
  venueId: string | null;
}

/** Make a stored url loadable by a phone: data URLs are served by the photo route, everything else passes through. */
function servable(url: string | null | undefined, kind: "g" | "p", id: string): string | null {
  if (!url) return null;
  if (url.startsWith("data:image/")) return `/api/guest/photo/${kind}/${id}`;
  if (/^https?:\/\//.test(url) || url.startsWith("/")) return url;
  return null;
}

/** Venue ids from a caller: strings only, de-duplicated, capped. undefined → null, meaning every active hall. */
function cleanIds(ids: unknown): string[] | null {
  if (ids === undefined) return null;
  if (!Array.isArray(ids)) return [];
  return [...new Set(ids.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length <= 64))].slice(0, 50);
}

/**
 * Photos for the guest app, real ones only, in this order:
 *   1. GalleryItems marked public (optionally for one venue / tag)
 *   2. Property photos — PHOTO attachments on the acquisition deal of every
 *      property linked to a live venue. This is the same source the ERP's
 *      property page shows, so the halls carry the photos the team already has.
 * Returns [] when there is nothing; callers fall back to labelled illustrations.
 */
export async function getGuestPhotos(params?: { venueId?: string; limit?: number; tag?: string }): Promise<GuestPhoto[]> {
  const limit = Math.min(params?.limit ?? 24, 80);
  try {
    const [gallery, props] = await Promise.all([
      prisma.galleryItem.findMany({
        where: {
          isPublic: true,
          mediaType: "PHOTO",
          ...(params?.venueId ? { venueId: params.venueId } : {}),
          ...(params?.tag ? { tags: { has: params.tag } } : {}),
        },
        orderBy: [{ order: "asc" }, { createdAt: "desc" }],
        take: limit,
        select: { id: true, url: true, thumbnailUrl: true, title: true, tags: true, venueId: true },
      }),
      prisma.acqProperty.findMany({
        where: { deletedAt: null, venueId: params?.venueId ? params.venueId : { not: null } },
        select: {
          venueId: true, propertyName: true,
          // `take` matters: url holds a base64 data URL, so an unbounded read
          // pulled every property photo in the business — megabytes each — to
          // fill a list that is then sliced to `limit` anyway.
          deal: { select: { attachments: { where: { kind: "PHOTO" }, orderBy: { createdAt: "asc" }, take: limit, select: { id: true, url: true, label: true } } } },
        },
      }),
    ]);
    const venueIds = [...new Set(props.map((p) => p.venueId).filter((v): v is string => !!v))];
    const venues = venueIds.length ? await prisma.venue.findMany({ where: { id: { in: venueIds }, isActive: true }, select: { id: true, name: true } }) : [];
    const venueName = new Map(venues.map((v) => [v.id, v.name]));

    const out: GuestPhoto[] = [];
    for (const r of gallery) {
      const url = servable(r.thumbnailUrl || r.url, "g", r.id);
      if (url) out.push({ id: r.id, url, title: r.title, tags: r.tags, venueId: r.venueId });
    }
    for (const p of props) {
      if (!p.venueId || !venueName.has(p.venueId)) continue; // property not linked to a live hall
      const name = venueName.get(p.venueId)!;
      if (params?.tag && params.tag !== name) continue;
      for (const a of p.deal.attachments) {
        const url = servable(a.url, "p", a.id);
        if (url) out.push({ id: a.id, url, title: a.label || name, tags: [name], venueId: p.venueId });
      }
    }
    const seen = new Set<string>();
    return out.filter((x) => (seen.has(x.url) ? false : (seen.add(x.url), true))).slice(0, limit);
  } catch {
    return [];
  }
}

// ------------------------------------------------------------ hall photos, without the base64
//
// Uploads in this system are base64 data URLs stored in Postgres, and
// /api/guest/photo streams them by id. Nothing on a list screen needs the
// bytes — only whether the stored url IS a data image, which is its first
// eleven characters. So the two queries below split the rows by that prefix in
// SQL and read the heavy column ONLY from the rows that turn out to be
// ordinary links. Before this, one browse request read up to 80 gallery rows
// plus every property photo attachment in the business, base64 and all, to
// keep at most five pictures per hall.

const DATA_IMAGE_PREFIX = "data:image/";
/**
 * A generous scan cap. The feed keeps five pictures per hall; this is only a
 * ceiling on how many rows are examined, and it is ten times what the feed
 * used to read. Beyond it a hall falls back to its property photos and then to
 * a labelled illustration — never to another hall's photo.
 */
const FEED_PHOTO_SCAN = 800;

/** The url forms servable() turns into an ordinary link (everything else is a data url, or unservable). */
const LINK_PREFIXES = ["http://", "https://", "/"] as const;

/**
 * Rows whose SERVABLE url (thumbnailUrl when it has one, else url) starts with
 * one of these. Deliberately positive: `NOT (col LIKE …)` is unknown rather
 * than true when the column is NULL, so a negated form would quietly drop
 * every photo with no thumbnail.
 */
function galleryEffectiveStartsWith(prefixes: readonly string[]): Prisma.GalleryItemWhereInput {
  return {
    OR: prefixes.flatMap((p) => [
      { thumbnailUrl: { startsWith: p } },
      { AND: [{ OR: [{ thumbnailUrl: null }, { thumbnailUrl: "" }] }, { url: { startsWith: p } }] },
    ]),
  };
}

interface FeedPhotoRow {
  venueId: string;
  url: string;
  title: string | null;
  /** GalleryItem.order; property photos sort after every gallery photo. */
  order: number;
  /** createdAt, so the merged list sorts exactly as one query would have. */
  at: number;
}

const byFeedPhotoOrder = (a: FeedPhotoRow, b: FeedPhotoRow) => a.order - b.order || b.at - a.at;

/** Public gallery photos of the given halls — two queries, neither reading a base64 column it does not need. */
async function loadGalleryFeedPhotos(hallIds: readonly string[]): Promise<FeedPhotoRow[]> {
  const base: Prisma.GalleryItemWhereInput = { isPublic: true, mediaType: "PHOTO", venueId: { in: [...hallIds] } };
  const [stored, linked] = await Promise.all([
    prisma.galleryItem.findMany({
      // Base64 images: the route serves them by id, so the column stays unread.
      where: { ...base, ...galleryEffectiveStartsWith([DATA_IMAGE_PREFIX]) },
      orderBy: [{ order: "asc" }, { createdAt: "desc" }],
      take: FEED_PHOTO_SCAN,
      select: { id: true, venueId: true, title: true, order: true, createdAt: true },
    }),
    prisma.galleryItem.findMany({
      // Ordinary links — short, so reading them costs nothing. A row matching
      // neither query is one servable() would have dropped anyway.
      where: { ...base, ...galleryEffectiveStartsWith(LINK_PREFIXES) },
      orderBy: [{ order: "asc" }, { createdAt: "desc" }],
      take: FEED_PHOTO_SCAN,
      select: { id: true, venueId: true, title: true, order: true, createdAt: true, url: true, thumbnailUrl: true },
    }),
  ]);

  const out: FeedPhotoRow[] = [];
  for (const r of stored) {
    if (!r.venueId) continue;
    out.push({ venueId: r.venueId, url: `/api/guest/photo/g/${r.id}`, title: r.title, order: r.order, at: r.createdAt.getTime() });
  }
  for (const r of linked) {
    const url = servable(r.thumbnailUrl || r.url, "g", r.id);
    if (url && r.venueId) out.push({ venueId: r.venueId, url, title: r.title, order: r.order, at: r.createdAt.getTime() });
  }
  return out.sort(byFeedPhotoOrder);
}

/** Property photos (PHOTO attachments on a live hall's acquisition deal) — the fallback for halls with no gallery photo. */
async function loadPropertyFeedPhotos(hallIds: readonly string[]): Promise<FeedPhotoRow[]> {
  if (hallIds.length === 0) return [];
  const base: Prisma.AcqAttachmentWhereInput = {
    kind: "PHOTO",
    deal: { property: { deletedAt: null, venueId: { in: [...hallIds] } } },
  };
  const [stored, linked] = await Promise.all([
    prisma.acqAttachment.findMany({
      where: { ...base, url: { startsWith: DATA_IMAGE_PREFIX } },
      orderBy: { createdAt: "asc" },
      take: FEED_PHOTO_SCAN,
      select: { id: true, label: true, createdAt: true, deal: { select: { property: { select: { venueId: true } } } } },
    }),
    prisma.acqAttachment.findMany({
      where: { ...base, OR: LINK_PREFIXES.map((p) => ({ url: { startsWith: p } })) },
      orderBy: { createdAt: "asc" },
      take: FEED_PHOTO_SCAN,
      select: { id: true, label: true, createdAt: true, url: true, deal: { select: { property: { select: { venueId: true } } } } },
    }),
  ]);

  const out: FeedPhotoRow[] = [];
  const push = (venueId: string | null | undefined, url: string | null, label: string | null, at: Date) => {
    if (!venueId || !url) return;
    // Property photos sort after every gallery photo of the same hall.
    out.push({ venueId, url, title: textOrNull(label), order: Number.MAX_SAFE_INTEGER, at: -at.getTime() });
  };
  for (const a of stored) push(a.deal.property?.venueId, `/api/guest/photo/p/${a.id}`, a.label, a.createdAt);
  for (const a of linked) push(a.deal.property?.venueId, servable(a.url, "p", a.id), a.label, a.createdAt);
  return out.sort(byFeedPhotoOrder);
}

/**
 * Up to `perHall` pictures for each hall, in the order the guest app has
 * always used: the hall's own public GalleryItems first, then its property
 * photos. A hall with none is simply absent — the card then shows a labelled
 * illustration. Two queries, plus two more only when some hall has no gallery
 * photo at all.
 */
async function loadFeedPhotos(hallIds: readonly string[], perHall: number): Promise<Map<string, { url: string; title: string | null }[]>> {
  const byHall = new Map<string, { url: string; title: string | null }[]>();
  if (hallIds.length === 0) return byHall;
  const seen = new Set<string>();
  const add = (rows: readonly FeedPhotoRow[]) => {
    for (const r of rows) {
      const list = byHall.get(r.venueId) ?? [];
      if (list.length >= perHall || seen.has(r.url)) continue;
      seen.add(r.url);
      list.push({ url: r.url, title: r.title });
      byHall.set(r.venueId, list);
    }
  };

  add(await loadGalleryFeedPhotos(hallIds));
  // Property photos top up any hall the gallery did not fill, exactly as the
  // old getGuestPhotos ordering did — gallery first, then the property's.
  const short = hallIds.filter((id) => (byHall.get(id)?.length ?? 0) < perHall);
  if (short.length > 0) add(await loadPropertyFeedPhotos(short));
  return byHall;
}

/**
 * The first real photo of each hall, in the guest app's order (the hall's
 * public GalleryItems first, then its property photos), for hall cards and
 * heroes. Halls without a real photo are absent from the result.
 */
export async function getGuestHallCovers(venueIds?: string[]): Promise<Record<string, string>> {
  try {
    const ids = cleanIds(venueIds);
    if (ids && ids.length === 0) return {};
    const venues = await prisma.venue.findMany({ where: { isActive: true, ...(ids ? { id: { in: ids } } : {}) }, select: { id: true } });
    const photos = await loadFeedPhotos(venues.map((v) => v.id), 1);
    const out: Record<string, string> = {};
    for (const [venueId, list] of photos) if (list[0]) out[venueId] = list[0].url;
    return out;
  } catch {
    return {};
  }
}

/** Distinct public tags, for the gallery filter chips. */
export async function getGuestPhotoTags(): Promise<string[]> {
  try {
    const [rows, props] = await Promise.all([
      prisma.galleryItem.findMany({ where: { isPublic: true }, select: { tags: true }, take: 500 }),
      prisma.acqProperty.findMany({
        where: { deletedAt: null, venueId: { not: null }, deal: { attachments: { some: { kind: "PHOTO" } } } },
        select: { venueId: true },
      }),
    ]);
    const counts = new Map<string, number>();
    for (const r of rows) for (const t of r.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
    const ids = [...new Set(props.map((p) => p.venueId).filter((v): v is string => !!v))];
    const venues = ids.length ? await prisma.venue.findMany({ where: { id: { in: ids }, isActive: true }, select: { name: true } }) : [];
    const names = venues.map((v) => v.name);
    return [...names, ...[...counts.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t)].filter((t, i, arr) => arr.indexOf(t) === i).slice(0, 10);
  } catch {
    return [];
  }
}

// ------------------------------------------------------------ hall prices

export interface GuestHallPrice {
  venueId: string;
  /** Lowest slot price the team's pricing engine gives this hall over the next twelve months; null = no usable price. */
  fromSlotPrice: number | null;
  /** Per-guest rate from the default rate plan the engine adds (0 = none). */
  perGuestRate: number;
}

/** Rule types that read a VenueDemandSignal's occupancy / demand score. */
const SIGNAL_RULE_TYPES = new Set(["OCCUPANCY", "DEMAND"]);

/**
 * A slot price fit to print. Two live halls carry a placeholder
 * Venue.pricePerSlot (1 and 2), which printed as "from ₹1" under a
 * 2,000-guest resort. A figure below the floor is treated as MISSING — every
 * screen already words that as "Price on request" — and is never corrected,
 * rounded or invented here. The team's record is untouched; their own venue
 * list flags the placeholder where they can fix it.
 */
function customerSlotPrice(price: number | null | undefined): number | null {
  return isCredibleSlotPrice(price) ? (price as number) : null;
}

/** Venue.pricePerSlot and the hall's name — the part of pricing that is not date-dependent. */
interface HallPricingBase {
  id: string;
  name: string;
  basePrice: number;
}

/** One query: the halls a price is wanted for. */
async function loadPricingBases(venueIds?: string[]): Promise<HallPricingBase[]> {
  const ids = cleanIds(venueIds);
  if (ids && ids.length === 0) return [];
  const venues = await prisma.venue.findMany({
    where: { isActive: true, ...(ids ? { id: { in: ids } } : {}) },
    select: { id: true, name: true, pricePerSlot: true },
  });
  return venues.map((v) => ({ id: v.id, name: v.name, basePrice: Number(v.pricePerSlot) }));
}

/**
 * The rows the team's price simulator (calculateYieldPrice) prices a hall
 * from: the hall's active PricingRules, the VenueDemandSignals inside the
 * window, and the default RatePlan. Handed to hallFromPrice, so every
 * customer-facing price — the "from" figure and a searched date's figure —
 * comes out of the one engine with one set of rows.
 *
 * THREE queries however many halls there are: the rate-plan lookup used to run
 * once per hall (eleven halls, eleven round trips), and the signal window used
 * to be a fixed twelve months even when only one day was being priced.
 */
async function loadPricingRows(
  bases: readonly HallPricingBase[],
  window: { startISO: string; days: number }
): Promise<HallPricingInputs[]> {
  if (bases.length === 0) return [];
  const hallIds = bases.map((b) => b.id);
  const endISO = addDaysISO(window.startISO, Math.max(1, window.days));

  const [rules, plans] = await Promise.all([
    prisma.pricingRule.findMany({
      where: { venueId: { in: hallIds }, isActive: true },
      orderBy: { priority: "asc" },
      select: { id: true, name: true, ruleType: true, multiplier: true, conditions: true, startDate: true, endDate: true, dayOfWeek: true, minDaysAhead: true, venueId: true },
    }),
    // Every hall's default plan in ONE query. The where and the orderBy are
    // calculateYieldPrice's own, so the DATABASE still decides the precedence
    // between a hall's default plan and the global one; taking the first row
    // that matches a hall preserves that order per hall exactly as findFirst
    // did, and customer prices cannot drift from the staff simulator.
    prisma.ratePlan.findMany({
      where: { isDefault: true, isActive: true, OR: [{ venueId: { in: hallIds } }, { venueId: null }] },
      orderBy: { venueId: "desc" },
      select: { venueId: true, name: true, perGuestRate: true },
    }),
  ]);

  // A signal only changes a price through its manual override, or through an OCCUPANCY / DEMAND rule.
  const readsSignals = [...new Set(rules.filter((r) => SIGNAL_RULE_TYPES.has(r.ruleType)).map((r) => r.venueId))];
  const signals = await prisma.venueDemandSignal.findMany({
    where: {
      venueId: { in: hallIds },
      date: { gte: new Date(`${window.startISO}T00:00:00.000Z`), lt: new Date(`${endISO}T00:00:00.000Z`) },
      OR: [{ manualMultiplier: { not: null } }, ...(readsSignals.length > 0 ? [{ venueId: { in: readsSignals } }] : [])],
    },
    select: { venueId: true, date: true, timeSlot: true, occupancyPct: true, demandScore: true, manualMultiplier: true, source: true },
  });

  const rulesByHall = new Map<string, YieldRuleInput[]>();
  for (const r of rules) {
    const list = rulesByHall.get(r.venueId) ?? [];
    list.push({
      id: r.id,
      name: r.name,
      ruleType: r.ruleType,
      multiplier: Number(r.multiplier),
      conditions: r.conditions,
      startDate: r.startDate,
      endDate: r.endDate,
      dayOfWeek: r.dayOfWeek,
      minDaysAhead: r.minDaysAhead,
    });
    rulesByHall.set(r.venueId, list);
  }
  const signalsByHall = new Map<string, HallDemandSignal[]>();
  for (const s of signals) {
    const list = signalsByHall.get(s.venueId) ?? [];
    list.push({
      dateISO: s.date.toISOString().slice(0, 10),
      timeSlot: s.timeSlot,
      occupancyPct: Number(s.occupancyPct),
      demandScore: Number(s.demandScore),
      manualMultiplier: s.manualMultiplier !== null ? Number(s.manualMultiplier) : null,
      source: s.source,
    });
    signalsByHall.set(s.venueId, list);
  }

  return bases.map((b) => {
    const plan = plans.find((p) => p.venueId === null || p.venueId === b.id) ?? null;
    return {
      venueId: b.id,
      venueName: b.name,
      basePrice: b.basePrice,
      rules: rulesByHall.get(b.id) ?? [],
      signals: signalsByHall.get(b.id) ?? [],
      ratePlan: plan ? { name: plan.name, perGuestRate: Number(plan.perGuestRate) } : null,
    };
  });
}

/** Bases + rows for the twelve-month window, the shape most callers want. */
async function loadHallPricingInputs(venueIds?: string[]): Promise<HallPricingInputs[]> {
  const bases = await loadPricingBases(venueIds);
  return loadPricingRows(bases, { startISO: istTodayISO(), days: FROM_PRICE_WINDOW_DAYS });
}

/**
 * "From" prices for halls, from the same engine and the same rows as the
 * team's price simulator (calculateYieldPrice), run through computeYieldPrice
 * for every date and slot a customer can book. Only the resulting figures are
 * returned — never the rules or multipliers — and a figure too low to be a
 * real banquet price is returned as null rather than shown.
 */
export async function getGuestHallPrices(venueIds?: string[]): Promise<Record<string, GuestHallPrice>> {
  try {
    const inputs = await loadHallPricingInputs(venueIds);
    const startISO = istTodayISO();
    const out: Record<string, GuestHallPrice> = {};
    for (const input of inputs) {
      const price = hallFromPrice(input, { startISO });
      out[input.venueId] = {
        venueId: input.venueId,
        fromSlotPrice: customerSlotPrice(price.fromSlotPrice),
        // The per-guest rate is a separate figure from a rate plan and is left exactly as the engine gives it.
        perGuestRate: price.perGuestRate,
      };
    }
    return out;
  } catch {
    return {};
  }
}

// ------------------------------------------------------------ hall practical info

export interface GuestHallInfo {
  venueId: string;
  /** The hall's own address (source HALL), else the venue-wide address (source VENUE), else null. */
  address: ResolvedAddress | null;
  parkingInfo: string | null;
  directionsNote: string | null;
  /** YouTube/Vimeo embed, or a plain link for any other web address. */
  video: VideoTarget | null;
  virtualTourHref: string | null;
  /** Venue.inHouseCateringRequired — the flag the quote builder warns reps with. */
  inHouseCateringRequired: boolean;
  inHouseCateringNote: string | null;
}

type HallInfoRow = {
  id: string;
  publicAddress: string | null;
  mapUrl: string | null;
  parkingInfo: string | null;
  directionsNote: string | null;
  videoUrl: string | null;
  virtualTourUrl: string | null;
  inHouseCateringRequired: boolean;
  inHouseCateringNote: string | null;
};

/**
 * Practical information for halls, straight from the Venue record the team
 * edits (plus Settings → Business contact for the venue-wide address). URLs
 * are re-checked so only plain web links reach the page. Empty values stay
 * null so the screen hides the section.
 */
export async function getGuestHallInfo(venueIds: string[]): Promise<Record<string, GuestHallInfo>> {
  const ids = cleanIds(venueIds) ?? [];
  if (ids.length === 0) return {};
  let rows: HallInfoRow[];
  try {
    rows = await prisma.venue.findMany({
      where: { id: { in: ids }, isActive: true },
      select: { id: true, publicAddress: true, mapUrl: true, parkingInfo: true, directionsNote: true, videoUrl: true, virtualTourUrl: true, inHouseCateringRequired: true, inHouseCateringNote: true },
    });
  } catch {
    // The practical-information columns may not be in this database yet — keep the catering facts.
    try {
      const legacy = await prisma.venue.findMany({
        where: { id: { in: ids }, isActive: true },
        select: { id: true, inHouseCateringRequired: true, inHouseCateringNote: true },
      });
      rows = legacy.map((v) => ({ ...v, publicAddress: null, mapUrl: null, parkingInfo: null, directionsNote: null, videoUrl: null, virtualTourUrl: null }));
    } catch {
      return {};
    }
  }
  const contact = await getPublicContact().catch(() => null);
  return Object.fromEntries(
    rows.map((v): [string, GuestHallInfo] => [
      v.id,
      {
        venueId: v.id,
        address: resolveHallAddress(v, contact),
        parkingInfo: textOrNull(v.parkingInfo),
        directionsNote: textOrNull(v.directionsNote),
        video: videoTarget(v.videoUrl),
        virtualTourHref: safeHttpUrl(v.virtualTourUrl),
        inHouseCateringRequired: v.inHouseCateringRequired,
        inHouseCateringNote: v.inHouseCateringRequired ? textOrNull(v.inHouseCateringNote) : null,
      },
    ])
  );
}

// ------------------------------------------------------------ reviews

export interface GuestReview {
  rating: number;
  text: string;
  who: string;
  when: string;
}
export interface GuestVenueSocial {
  /** null until there is at least one approved public review — never a placeholder. */
  rating: number | null;
  count: number;
  reviews: GuestReview[];
}

/** The reviews customers may see for a hall: approved by the team at /reviews AND left public by the reviewer. */
function publicReviewWhere(venueId: string): Prisma.ReviewWhereInput {
  return { isPublic: true, isApproved: true, booking: { venueId } };
}

function averageRating(avg: number | null, count: number): number | null {
  return count > 0 && avg != null ? Math.round(avg * 10) / 10 : null;
}

type ReviewRow = { rating: number; content: string; contact: { firstName: string; lastName: string | null }; booking: { eventType: string; date: Date } };

function shapeReview(r: ReviewRow): GuestReview {
  return {
    rating: r.rating,
    text: r.content,
    who: `${r.contact.firstName}${r.contact.lastName ? ` ${r.contact.lastName[0]}.` : ""}`,
    // Booking.date is a @db.Date (UTC midnight): format on the Indian calendar.
    when: `${r.booking.eventType} · ${r.booking.date.toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "Asia/Kolkata" })}`,
  };
}

const REVIEW_SELECT = {
  rating: true,
  content: true,
  contact: { select: { firstName: true, lastName: true } },
  booking: { select: { eventType: true, date: true } },
} as const;

export async function getGuestVenueSocial(venueId: string): Promise<GuestVenueSocial> {
  try {
    const where = publicReviewWhere(venueId);
    const [agg, rows] = await Promise.all([
      prisma.review.aggregate({ where, _avg: { rating: true }, _count: true }),
      prisma.review.findMany({ where, orderBy: { createdAt: "desc" }, take: 6, select: REVIEW_SELECT }),
    ]);
    return { rating: averageRating(agg._avg.rating, agg._count), count: agg._count, reviews: rows.map(shapeReview) };
  } catch {
    return { rating: null, count: 0, reviews: [] };
  }
}

export interface GuestReviewItem extends GuestReview {
  id: string;
  title: string | null;
}
export interface GuestReviewPage {
  /** Average of the approved public reviews (one decimal); null when there are none. */
  rating: number | null;
  count: number;
  /** Real review counts per star rating, 5 → 1. */
  distribution: { stars: number; count: number }[];
  reviews: GuestReviewItem[];
  page: number;
  pageCount: number;
}

const REVIEWS_PAGE_SIZE = 20;
const STAR_VALUES = [5, 4, 3, 2, 1];

/** Every approved public review of a hall, newest first, a page at a time — the rows the team moderates at /reviews. */
export async function getGuestVenueReviews(venueId: string, page = 1): Promise<GuestReviewPage> {
  const empty: GuestReviewPage = { rating: null, count: 0, distribution: STAR_VALUES.map((stars) => ({ stars, count: 0 })), reviews: [], page: 1, pageCount: 1 };
  if (typeof venueId !== "string" || !venueId) return empty;
  try {
    const where = publicReviewWhere(venueId);
    const [agg, groups] = await Promise.all([
      prisma.review.aggregate({ where, _avg: { rating: true }, _count: true }),
      prisma.review.groupBy({ by: ["rating"], where, _count: { _all: true } }),
    ]);
    const count = agg._count;
    if (count === 0) return empty;
    const pageCount = Math.max(1, Math.ceil(count / REVIEWS_PAGE_SIZE));
    const current = Math.min(Math.max(1, Math.floor(Number(page)) || 1), pageCount);
    const rows = await prisma.review.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (current - 1) * REVIEWS_PAGE_SIZE,
      take: REVIEWS_PAGE_SIZE,
      select: { id: true, title: true, ...REVIEW_SELECT },
    });
    return {
      rating: averageRating(agg._avg.rating, count),
      count,
      distribution: STAR_VALUES.map((stars) => ({ stars, count: groups.find((g) => g.rating === stars)?._count._all ?? 0 })),
      reviews: rows.map((r) => ({ ...shapeReview(r), id: r.id, title: textOrNull(r.title) })),
      page: current,
      pageCount,
    };
  } catch {
    return empty;
  }
}

/** Ratings for every venue at once (halls list, compare). */
export async function getGuestVenueRatings(): Promise<Record<string, { rating: number; count: number }>> {
  try {
    const rows = await prisma.review.findMany({
      where: { isPublic: true, isApproved: true },
      select: { rating: true, booking: { select: { venueId: true } } },
    });
    const acc: Record<string, { sum: number; n: number }> = {};
    for (const r of rows) {
      const k = r.booking.venueId;
      acc[k] = { sum: (acc[k]?.sum ?? 0) + r.rating, n: (acc[k]?.n ?? 0) + 1 };
    }
    return Object.fromEntries(Object.entries(acc).map(([k, v]) => [k, { rating: Math.round((v.sum / v.n) * 10) / 10, count: v.n }]));
  } catch {
    return {};
  }
}

/** Which venue has genuinely hosted the most events — drives the single "Most booked" badge. */
export async function getGuestMostBookedVenueId(): Promise<string | null> {
  try {
    const rows = await prisma.booking.groupBy({
      by: ["venueId"],
      where: { status: { in: ["CONFIRMED", "IN_PROGRESS", "COMPLETED"] } },
      _count: true,
      orderBy: { _count: { venueId: "desc" } },
      take: 1,
    });
    return rows[0]?.venueId ?? null;
  } catch {
    return null;
  }
}

export interface GuestPeakDate {
  dateISO: string;
  label: string;
  type: string;
}

/**
 * Active peak/auspicious dates in a window — labels only. The premium
 * percentage is a pricing lever and stays internal.
 * PeakDate.date is a @db.Date (UTC midnight), so the window is built in UTC.
 */
export async function getGuestPeakDates(fromISO: string, toISO: string, venueId?: string): Promise<GuestPeakDate[]> {
  try {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fromISO) || !/^\d{4}-\d{2}-\d{2}$/.test(toISO)) return [];
    const rows = await prisma.peakDate.findMany({
      where: {
        isActive: true,
        // Every screen that reads this calls the dates "muhurtham dates". A
        // festival or a staff-only pricing date is not one, so those stay out
        // of what customers are told.
        type: "MUHURTHAM",
        date: { gte: new Date(`${fromISO}T00:00:00Z`), lte: new Date(`${toISO}T23:59:59Z`) },
        OR: [{ venueId: null }, ...(venueId ? [{ venueId }] : [])],
      },
      select: { date: true, label: true, type: true },
      orderBy: { date: "asc" },
    });
    return rows.map((r) => ({ dateISO: r.date.toISOString().slice(0, 10), label: r.label, type: r.type }));
  } catch {
    return [];
  }
}

// ------------------------------------------------------------ the halls feed
//
// Everything the discovery screen (/app/venues) shows about every hall, in one
// read, from the records the team already keeps: the published halls, their
// own photos, the team's pricing engine, approved public reviews, and — when a
// date is searched — the SAME availability the customer booking flow enforces
// (lapsed unpaid holds free their date; blackouts block). Nothing is invented:
// a hall with no photo, no price, no address or no review simply carries null,
// and the screen says so.

/** A hall's own photos that ride along in the card's carousel. */
const FEED_PHOTOS_PER_HALL = 5;
/** How many amenity chips the feed offers, taken from what the halls really list. */
const FEED_AMENITY_CHIPS = 6;
/** The part-day slots a customer can book; FULL_DAY is free only when all three are. */
const PART_DAY_SLOTS = ["MORNING", "AFTERNOON", "EVENING"] as const;

export interface GuestHallFeedItem {
  id: string;
  name: string;
  description: string | null;
  capacity: number;
  amenities: string[];
  /** Venue.publicAddress when the team has filled it in — never guessed from the hall's name. */
  locality: string | null;
  /** This hall's OWN published photos; empty when it has none (the card then shows a labelled illustration). */
  photos: { url: string; title: string | null }[];
  /** Lowest slot price the team's engine gives over the next twelve months; null = no usable price. */
  priceFrom: number | null;
  /** Per-guest rate the default rate plan adds (0 = none). */
  perGuestRate: number;
  /** Lowest slot price on the searched date; null when no date was searched, or there is no usable price. */
  priceForDate: number | null;
  /** Only ever set when a date was searched, and only from the booking rules. */
  availability: HallAvailability | null;
  /** Part-day slots still open on the searched date. */
  freeSlots: string[];
  /** Average of approved public reviews; null when the hall has none. */
  rating: { rating: number; count: number } | null;
}

export interface GuestHallFeed {
  /** The halls that match, free ones first when a date was searched. */
  halls: GuestHallFeedItem[];
  /** Every published hall, before any filter — the denominator in "3 of 11 spaces". */
  totalPublished: number;
  /** Amenity values the halls really list, most widely shared first. */
  amenityOptions: string[];
  /** Capacity-band keys at least one published hall falls into — so no chip leads nowhere. */
  capacityOptions: string[];
  /** The search actually applied: anything unreal in the request was dropped. */
  applied: HallSearch;
}

/** Trimmed, de-duplicated amenity labels in the team's own spelling. */
function cleanAmenities(list: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of list) {
    if (typeof raw !== "string") continue;
    const text = raw.trim().replace(/\s+/g, " ");
    if (!text || seen.has(text.toLowerCase())) continue;
    seen.add(text.toLowerCase());
    out.push(text);
  }
  return out;
}

/**
 * The published halls, with everything about a hall that does not depend on a
 * date — in ONE query. This replaced four separate reads of the same table
 * (the storefront list, the pricing base prices, the cover lookup and the
 * locality lookup).
 *
 * `locality` is each hall's own publicAddress, deliberately NOT
 * getGuestHallInfo's resolved address: that falls back to the venue-wide
 * address, which would print the same line under every hall and read as eleven
 * localities.
 */
interface FeedHallRow {
  id: string;
  name: string;
  description: string | null;
  capacity: number;
  amenities: string[];
  basePrice: number;
  locality: string | null;
}

const FEED_HALL_WHERE = { isActive: true, parentVenueId: null } as const;

async function loadFeedHalls(): Promise<FeedHallRow[]> {
  const shape = (v: { id: string; name: string; description: string | null; capacity: number; amenities: string[]; pricePerSlot: Prisma.Decimal; publicAddress?: string | null }): FeedHallRow => ({
    id: v.id,
    name: v.name,
    description: textOrNull(v.description),
    capacity: v.capacity,
    amenities: cleanAmenities(v.amenities),
    basePrice: Number(v.pricePerSlot),
    locality: textOrNull(v.publicAddress)?.replace(/\s+/g, " ") ?? null,
  });
  try {
    const rows = await prisma.venue.findMany({
      where: FEED_HALL_WHERE,
      orderBy: { capacity: "asc" },
      select: { id: true, name: true, description: true, capacity: true, amenities: true, pricePerSlot: true, publicAddress: true },
    });
    return rows.map(shape);
  } catch {
    // publicAddress may not be in this database yet — a hall then shows no location line, rather than the feed emptying.
    const rows = await prisma.venue.findMany({
      where: FEED_HALL_WHERE,
      orderBy: { capacity: "asc" },
      select: { id: true, name: true, description: true, capacity: true, amenities: true, pricePerSlot: true },
    });
    return rows.map(shape);
  }
}

/**
 * FREE / PARTIAL / TAKEN per hall for one date, from getPublicAvailabilityGrid
 * — the same public availability the hold flow re-checks inside its
 * Serializable transaction, so the feed can never promise a date the booking
 * screen refuses. When a slot is searched, the verdict is about that slot.
 */
async function loadHallAvailability(
  dateISO: string,
  slot: string | null
): Promise<Record<string, { availability: HallAvailability; freeSlots: string[] }>> {
  try {
    const grid = await getPublicAvailabilityGrid(dateISO);
    if (!grid.success) return {};
    const out: Record<string, { availability: HallAvailability; freeSlots: string[] }> = {};
    for (const row of grid.data) {
      const free = new Set(row.slots.filter((s) => s.status === "FREE").map((s) => String(s.slot)));
      const freeSlots = PART_DAY_SLOTS.filter((s) => free.has(s));
      const availability: HallAvailability = slot
        ? free.has(slot)
          ? "FREE"
          : "TAKEN"
        : freeSlots.length === PART_DAY_SLOTS.length
          ? "FREE"
          : freeSlots.length > 0
            ? "PARTIAL"
            : "TAKEN";
      out[row.venueId] = { availability, freeSlots: [...freeSlots] };
    }
    return out;
  } catch {
    // Availability could not be read — say nothing rather than guess.
    return {};
  }
}

/**
 * The lowest slot price each hall's engine gives ON one searched date, read
 * LIVE every time. Deliberately never cached: a date's price moves with that
 * date's VenueDemandSignals — occupancy that changed when someone booked an
 * hour ago, or a multiplier the team set this morning — so a cached figure
 * would be quoting a date at a price that has already moved.
 */
async function loadDatePrices(dateISO: string): Promise<Record<string, number | null>> {
  try {
    const bases = await loadPricingBases();
    const inputs = await loadPricingRows(bases, { startISO: dateISO, days: 1 });
    const out: Record<string, number | null> = {};
    for (const input of inputs) {
      out[input.venueId] = customerSlotPrice(hallFromPrice(input, { startISO: dateISO, days: 1 }).fromSlotPrice);
    }
    return out;
  } catch {
    // A pricing failure must not empty the feed: those halls read "Price on request".
    return {};
  }
}

// ------------------------------------------------------------ the cached spine
//
// Everything about the published halls that does NOT depend on the date being
// searched: the list itself, amenities, localities, their own photos, the
// approved-review averages and the twelve-month "from" price. All of it
// changes only when the team edits a venue, publishes a photo, approves a
// review or edits a pricing rule — so it is cached for a minute, which is what
// takes a warm browse request down to the live reads alone.
//
// NOT in here, and never cached:
//   * availability for a searched date — read per request from the same rules
//     the hold flow re-checks inside its Serializable transaction;
//   * a searched date's price — see loadDatePrices.

/** How long the published-hall spine may lag a team edit. */
const FEED_CACHE_SECONDS = 60;
/** Invalidate the spine early with revalidateTag(GUEST_FEED_CACHE_TAG) after a venue/gallery edit. */
const GUEST_FEED_CACHE_TAG = "guest-hall-feed";

type GuestHallSpineItem = Omit<GuestHallFeedItem, "priceForDate" | "availability" | "freeSlots">;

interface GuestHallSpine {
  halls: GuestHallSpineItem[];
  amenityOptions: string[];
  capacityOptions: string[];
}

const EMPTY_SPINE: GuestHallSpine = { halls: [], amenityOptions: [], capacityOptions: [] };

async function loadHallSpine(): Promise<GuestHallSpine> {
  const halls = await loadFeedHalls();
  if (halls.length === 0) return EMPTY_SPINE;
  const ids = halls.map((h) => h.id);

  const [photos, ratings, pricing] = await Promise.all([
    loadFeedPhotos(ids, FEED_PHOTOS_PER_HALL).catch(() => new Map<string, { url: string; title: string | null }[]>()),
    getGuestVenueRatings(),
    // A pricing failure must not empty the feed: those halls read "Price on request".
    loadPricingRows(halls, { startISO: istTodayISO(), days: FROM_PRICE_WINDOW_DAYS }).catch(() => [] as HallPricingInputs[]),
  ]);

  const startISO = istTodayISO();
  const pricingByHall = new Map(pricing.map((p) => [p.venueId, p]));
  const items: GuestHallSpineItem[] = halls.map((v) => {
    const inputs = pricingByHall.get(v.id) ?? null;
    const from = inputs ? hallFromPrice(inputs, { startISO }) : null;
    const rating = ratings[v.id];
    return {
      id: v.id,
      name: v.name,
      description: v.description,
      capacity: v.capacity,
      amenities: v.amenities,
      locality: v.locality,
      photos: photos.get(v.id) ?? [],
      priceFrom: customerSlotPrice(from?.fromSlotPrice),
      perGuestRate: from?.perGuestRate ?? 0,
      rating: rating && rating.count > 0 ? rating : null,
    };
  });

  return {
    halls: items,
    amenityOptions: topAmenities(items, FEED_AMENITY_CHIPS),
    capacityOptions: HALL_CAP_BANDS.filter((b) => items.some((i) => capacityInBand(i.capacity, b.key))).map((b) => b.key),
  };
}

const cachedHallSpine = unstable_cache(loadHallSpine, ["guest-hall-feed-spine"], {
  revalidate: FEED_CACHE_SECONDS,
  tags: [GUEST_FEED_CACHE_TAG],
});

/**
 * The halls feed. `search` is untrusted (this is a public action), so it is
 * re-validated here and the search actually applied comes back with the
 * results. Halls are never hidden because they are busy: a searched date sorts
 * the free ones first and labels the rest.
 *
 * The cached spine and the two live reads start together: which amenities
 * exist cannot change which date was asked for, so the date's availability and
 * price do not wait on the hall list.
 */
export async function getGuestHallFeed(search?: HallSearch | null): Promise<GuestHallFeed> {
  const raw = (search ?? {}) as Partial<Record<keyof HallSearch, unknown>>;
  const params = { date: raw.dateISO, slot: raw.slot, guests: raw.guests, amenity: raw.amenity, cap: raw.cap };
  const requested = parseHallSearch(params);
  try {
    const [spine, availability, datePrices] = await Promise.all([
      // A failure in the cache layer must cost speed, not the hall list: fall
      // back to reading the spine live before giving up on it.
      cachedHallSpine().catch(() => loadHallSpine().catch(() => EMPTY_SPINE)),
      requested.dateISO
        ? loadHallAvailability(requested.dateISO, requested.slot)
        : Promise.resolve<Record<string, { availability: HallAvailability; freeSlots: string[] }>>({}),
      requested.dateISO ? loadDatePrices(requested.dateISO) : Promise.resolve<Record<string, number | null>>({}),
    ]);

    // Re-read the amenity against what the halls really list, so an unknown one is dropped rather than filtering everything away.
    const applied = parseHallSearch(params, { knownAmenities: [...new Set(spine.halls.flatMap((v) => v.amenities))] });

    const items: GuestHallFeedItem[] = spine.halls.map((v) => {
      const slots = availability[v.id] ?? null;
      return {
        ...v,
        priceForDate: datePrices[v.id] ?? null,
        availability: slots?.availability ?? null,
        freeSlots: slots?.freeSlots ?? [],
      };
    });

    // Free first on a searched date; otherwise the order the team lists halls in (smallest first).
    const rank = (i: GuestHallFeedItem) => (i.availability === "PARTIAL" ? 1 : i.availability === "TAKEN" ? 2 : 0);
    const halls = items
      .filter((i) => hallMatchesSearch(i, applied))
      .sort((a, b) => rank(a) - rank(b) || a.capacity - b.capacity || a.name.localeCompare(b.name));

    return { halls, totalPublished: items.length, amenityOptions: spine.amenityOptions, capacityOptions: spine.capacityOptions, applied };
  } catch {
    return { halls: [], totalPublished: 0, amenityOptions: [], capacityOptions: [], applied: requested };
  }
}
