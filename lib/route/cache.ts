import { z } from 'zod';
import type { PrismaClient } from '@/generated/prisma/client';
import { normalize } from '@/lib/validation/match';
import type { Coord, PlaceRef } from './provider-types';

// Geocode and route caches (FR-R-01, FR-R-02). A provider error is never stored (Pitfall 8,
// T-02-19): only real answers and real empty geocodes reach these functions.

const DAY_MS = 86_400_000;
export const GEO_FOUND_TTL_MS = 30 * DAY_MS;
export const GEO_EMPTY_TTL_MS = 1 * DAY_MS;
export const ROUTE_TTL_MS = 7 * DAY_MS;

export type GeoEntry = {
  found: boolean;
  lat: number | null;
  lon: number | null;
  confidence: number | null;
  layer: string | null;
  quality: string | null;
  label: string | null;
};

export type RouteEntry = {
  distanceKm: number;
  durationH: number;
  ferry: boolean;
  ferryKm: number;
  /** Simplified [lon, lat] pairs. */
  geometry: [number, number][];
  provider: string;
};

export interface RouteStore {
  getGeo(key: string): Promise<GeoEntry | null>;
  putGeo(key: string, entry: GeoEntry): Promise<void>;
  getRoute(key: string): Promise<RouteEntry | null>;
  putRoute(key: string, entry: RouteEntry): Promise<void>;
}

export function geoKey(place: PlaceRef): string {
  return [place.address, place.postcode, place.city, place.countryIso2].map((p) => normalize(p)).join('|');
}

const r4 = (n: number) => n.toFixed(4);

export function routeKey(from: Coord, to: Coord): string {
  return `${r4(from.lat)},${r4(from.lon)}>${r4(to.lat)},${r4(to.lon)}`;
}

const geometrySchema = z.array(z.tuple([z.number(), z.number()]));

function geoTtl(entry: GeoEntry): number {
  return entry.found ? GEO_FOUND_TTL_MS : GEO_EMPTY_TTL_MS;
}

export function memoryRouteStore(now: () => number = Date.now): RouteStore {
  const geo = new Map<string, { entry: GeoEntry; expiresAt: number }>();
  const routes = new Map<string, { entry: RouteEntry; expiresAt: number }>();
  return {
    async getGeo(key) {
      const hit = geo.get(key);
      return hit && hit.expiresAt > now() ? hit.entry : null;
    },
    async putGeo(key, entry) {
      geo.set(key, { entry, expiresAt: now() + geoTtl(entry) });
    },
    async getRoute(key) {
      const hit = routes.get(key);
      return hit && hit.expiresAt > now() ? hit.entry : null;
    },
    async putRoute(key, entry) {
      routes.set(key, { entry, expiresAt: now() + ROUTE_TTL_MS });
    },
  };
}

export function prismaRouteStore(db: PrismaClient): RouteStore {
  return {
    async getGeo(key) {
      const row = await db.geoCache.findUnique({ where: { key } });
      if (!row || row.expiresAt.getTime() <= Date.now()) return null;
      return {
        found: row.found,
        lat: row.lat,
        lon: row.lon,
        confidence: row.confidence,
        layer: row.layer,
        quality: row.quality,
        label: row.label,
      };
    },
    async putGeo(key, entry) {
      const data = { ...entry, expiresAt: new Date(Date.now() + geoTtl(entry)) };
      await db.geoCache.upsert({
        where: { key },
        create: { key, ...data },
        update: { ...data, createdAt: new Date() },
      });
    },
    async getRoute(key) {
      const row = await db.routeCache.findUnique({ where: { key } });
      if (!row || row.expiresAt.getTime() <= Date.now()) return null;
      const geometry = geometrySchema.safeParse(row.geometry);
      if (!geometry.success) return null;
      return {
        distanceKm: row.distanceKm,
        durationH: row.durationH,
        ferry: row.ferry,
        ferryKm: row.ferryKm,
        geometry: geometry.data,
        provider: row.provider,
      };
    },
    async putRoute(key, entry) {
      const data = { ...entry, expiresAt: new Date(Date.now() + ROUTE_TTL_MS) };
      await db.routeCache.upsert({
        where: { key },
        create: { key, ...data },
        update: { ...data, createdAt: new Date() },
      });
    },
  };
}
