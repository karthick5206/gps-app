import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsLatitude, IsLongitude, IsUUID, Max, Min } from 'class-validator';
import { NEARBY_CATEGORIES, NEARBY_MAX_RADIUS_M, NEARBY_ROAD_MAX, type NearbyCategory } from '@veetracer/shared';

/** GET /maps/nearby-places?lat=&lng=&radiusM=&categories=FUEL,HOSPITAL */
export class NearbyPlacesQuery {
  @Type(() => Number) @IsLatitude() lat!: number;
  @Type(() => Number) @IsLongitude() lng!: number;
  @Type(() => Number) @IsInt() @Min(100) @Max(NEARBY_MAX_RADIUS_M) radiusM!: number;
  @Transform(({ value }) => (Array.isArray(value) ? value : String(value ?? '').split(',')).map((v: string) => v.trim()).filter(Boolean))
  @IsArray()
  @ArrayMaxSize(NEARBY_CATEGORIES.length)
  @IsIn(NEARBY_CATEGORIES, { each: true })
  categories!: NearbyCategory[];
}

/** POST /maps/nearby-road */
export class NearbyRoadBody {
  @IsLatitude() lat!: number;
  @IsLongitude() lng!: number;
  @IsArray() @ArrayMaxSize(NEARBY_ROAD_MAX) @IsUUID('all', { each: true }) objectIds!: string[];
}
