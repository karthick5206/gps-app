// Live map → vehicle → Nearby: places from the OpenStreetMap data in our own map tiles (OpenMapTiles "poi" layer), and
// the other vehicles the user may see (own + shared), nearest first. No paid or outside service.

/** Place groups offered in the Nearby panel, with the OpenMapTiles poi class / subclass they take. */
export const NEARBY_CATEGORIES = ['FUEL', 'EV_CHARGING', 'HOSPITAL', 'PHARMACY', 'POLICE', 'MECHANIC', 'ATM', 'FOOD', 'HOTEL', 'PARKING', 'TOILETS'] as const;
export type NearbyCategory = (typeof NEARBY_CATEGORIES)[number];

export const NEARBY_CATEGORY_LABELS: Record<NearbyCategory, string> = {
  FUEL: 'Fuel',
  EV_CHARGING: 'EV charging',
  HOSPITAL: 'Hospitals',
  PHARMACY: 'Pharmacies',
  POLICE: 'Police & fire',
  MECHANIC: 'Mechanics & tyres',
  ATM: 'ATMs & banks',
  FOOD: 'Food',
  HOTEL: 'Hotels',
  PARKING: 'Parking',
  TOILETS: 'Toilets',
};

/** Marker colours per group (map pins and list dots). */
export const NEARBY_CATEGORY_COLORS: Record<NearbyCategory, string> = {
  FUEL: '#ea580c',
  EV_CHARGING: '#16a34a',
  HOSPITAL: '#dc2626',
  PHARMACY: '#db2777',
  POLICE: '#1d4ed8',
  MECHANIC: '#57534e',
  ATM: '#0d9488',
  FOOD: '#ca8a04',
  HOTEL: '#7c3aed',
  PARKING: '#2563eb',
  TOILETS: '#0891b2',
};

/** Groups selected when the panel opens: what a driver on the road needs most. */
export const NEARBY_DEFAULT_CATEGORIES: NearbyCategory[] = ['FUEL', 'HOSPITAL', 'POLICE', 'MECHANIC'];

/** Search radius choices (metres); the server refuses more than the largest. */
export const NEARBY_RADII = [1000, 2000, 5000] as const;
export const NEARBY_MAX_RADIUS_M = 5000;
/** At most this many places per group in one answer (nearest first). */
export const NEARBY_PER_CATEGORY = 25;

const MECHANIC_SUBCLASSES = new Set(['car_repair', 'car', 'car_parts', 'tyres', 'motorcycle', 'motorcycle_repair']);

/** Group of an OpenMapTiles poi (class, subclass), or null when it is not offered. */
export function nearbyCategoryOf(cls: string, subclass: string): NearbyCategory | null {
  switch (cls) {
    case 'fuel':
      return subclass === 'charging_station' ? 'EV_CHARGING' : 'FUEL';
    case 'hospital':
      return 'HOSPITAL';
    case 'pharmacy':
      return 'PHARMACY';
    case 'police':
    case 'fire_station':
      return 'POLICE';
    case 'car':
    case 'motorcycle':
      return MECHANIC_SUBCLASSES.has(subclass) ? 'MECHANIC' : null;
    case 'shop':
      return subclass === 'motorcycle' || subclass === 'tyres' || subclass === 'car_repair' ? 'MECHANIC' : null;
    case 'atm':
    case 'bank':
      return 'ATM';
    case 'restaurant':
    case 'fast_food':
    case 'cafe':
      return 'FOOD';
    case 'lodging':
      return 'HOTEL';
    case 'parking':
    case 'motorcycle_parking':
      return 'PARKING';
    case 'toilets':
      return 'TOILETS';
    default:
      return null;
  }
}

/** Great-circle distance in metres. */
export function haversineM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6_371_000;
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface NearbyPlaceDto {
  /** Stable within an answer (tile + feature), for list keys and map selection. */
  id: string;
  name: string;
  category: NearbyCategory;
  /** OpenMapTiles subclass, e.g. "clinic", "car_repair" (shown under the name). */
  subclass: string;
  lat: number;
  lng: number;
  /** Straight-line distance from the search point (metres). */
  distanceM: number;
}

/** Road distance and drive time from a vehicle to the search point (self-hosted routing engine). */
export interface NearbyRoadDto {
  objectId: string;
  distanceM: number;
  durationS: number;
}

/** POST /maps/nearby-road: road distance / time from these vehicles (at most NEARBY_ROAD_MAX) to a point. */
export interface NearbyRoadRequest {
  lat: number;
  lng: number;
  objectIds: string[];
}
export const NEARBY_ROAD_MAX = 5;
/** Nearby → Vehicles lists at most this many (nearest first); a normal fleet is shown whole. */
export const NEARBY_VEHICLES_MAX = 50;

/** "350 m", "1.4 km", "12 km". */
export function formatDistanceM(m: number): string {
  if (m < 1000) return `${Math.round(m / 10) * 10} m`;
  return m < 10_000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 1000)} km`;
}
