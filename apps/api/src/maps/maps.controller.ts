import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { MapsConfigDto, NearbyPlaceDto, NearbyRoadDto } from '@veetracer/shared';
import { AuthContext } from '../access/auth-context';
import { Auth, RequirePermission } from '../access/decorators';
import { NearbyPlacesQuery, NearbyRoadBody } from './nearby.dto';
import { NearbyService } from './nearby.service';

/**
 * Optional basemaps for the map type switcher. Satellite: Esri World Imagery (ArcGIS Location Platform, env
 * ESRI_BASEMAP_KEY, a key scoped to basemaps only). The key ends up in tile URLs on the client, which is how Esri
 * basemap keys are meant to be used; null when not configured (the apps then hide Satellite).
 */
@Controller('maps')
export class MapsController {
  private readonly esriKey = process.env.ESRI_BASEMAP_KEY?.trim() ?? '';

  constructor(private readonly nearby: NearbyService) {}

  /** Live map → vehicle → Nearby: fuel, hospitals, police, mechanics… from the OpenStreetMap data of our own map tiles. */
  @Get('nearby-places') @RequirePermission('live_map', 'view')
  nearbyPlaces(@Query() q: NearbyPlacesQuery): Promise<NearbyPlaceDto[]> {
    return this.nearby.places(q.lat, q.lng, q.radiusM, q.categories);
  }

  /** Road distance / drive time from the nearest vehicles (only those on the caller's live map) to a point. */
  @Post('nearby-road') @HttpCode(200) @RequirePermission('live_map', 'view')
  nearbyRoad(@Auth() ctx: AuthContext, @Body() body: NearbyRoadBody): Promise<NearbyRoadDto[]> {
    return this.nearby.road(ctx, body.lat, body.lng, body.objectIds);
  }

  @Get('config')
  config(): MapsConfigDto {
    return {
      satellite: this.esriKey
        ? {
            tiles: [`https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?token=${encodeURIComponent(this.esriKey)}`],
            attribution: 'Powered by Esri · Esri, Maxar, Earthstar Geographics, and the GIS User Community',
            maxZoom: 19,
          }
        : null,
    };
  }
}
