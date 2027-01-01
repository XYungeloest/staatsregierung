import { readMapData } from '../../../lib/kreisreform/read-map.ts';
import type { GeoJsonFeatureCollection, NeuerBezirkProperties, NeuerKreisProperties } from '../../../lib/kreisreform/types.ts';

export function GET() {
  const kreise = readMapData<GeoJsonFeatureCollection<NeuerKreisProperties>>('neue-kreise.geojson');
  const bezirke = readMapData<GeoJsonFeatureCollection<NeuerBezirkProperties>>('neue-bezirke.geojson');
  return Response.json({
    kreise: kreise.features.map(({ properties }) => properties),
    bezirke: bezirke.features.map(({ properties }) => properties),
  });
}
