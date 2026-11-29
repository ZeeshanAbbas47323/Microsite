import { geoGraticule10, geoMercator, geoPath } from 'd3-geo';
import type { Feature, FeatureCollection, Geometry } from 'geojson';
import { feature } from 'topojson-client';
import world from 'world-atlas/countries-50m.json';
import { cityLonLat } from './cities';

/**
 * The Live Room map: Pakistan from Natural Earth country borders (1:50m), its neighbours for
 * context, projected with Mercator to fit the box.
 */
const W = 600;
const H = 520;
export const VIEWBOX = `0 0 ${W} ${H}`;

type Topology = Parameters<typeof feature>[0];
type TopoObject = Parameters<typeof feature>[1];
const topology = world as unknown as Topology & { objects: { countries: TopoObject } };
const countries = feature(topology, topology.objects.countries) as unknown as FeatureCollection<
  Geometry,
  { name: string }
>;
const byId = (id: string) =>
  countries.features.find((f) => String(f.id) === id) as Feature<Geometry, { name: string }>;

const pakistan = byId('586');
const projection = geoMercator().fitExtent(
  [
    [24, 24],
    [W - 24, H - 24],
  ],
  pakistan,
);
const path = geoPath(projection);

export const PAKISTAN_PATH = path(pakistan) ?? '';

/** Neighbours drawn faintly around Pakistan, with a label where it reads well. */
export const NEIGHBOURS = (
  [
    ['004', 'AFGHANISTAN', [66.5, 33.5]],
    ['364', 'IRAN', [60.4, 27.6]],
    ['356', 'INDIA', [75.8, 27.0]],
    ['156', 'CHINA', [78.5, 36.4]],
    ['762', '', null],
    ['512', '', null],
  ] as const
).map(([id, label, at]) => ({
  id,
  d: path(byId(id)) ?? '',
  label,
  at: at ? projection(at as [number, number]) : null,
}));

export const SEA_LABEL = projection([64.2, 23.6]);
export const GRATICULE = path(geoGraticule10()) ?? '';

/** Where a city typed by a customer sits on the map, or null when we do not know it. */
export function cityPoint(city: string): [number, number] | null {
  const lonLat = cityLonLat(city);
  return lonLat ? projection(lonLat) : null;
}
