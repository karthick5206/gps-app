import { Module } from '@nestjs/common';
import { LiveModule } from '../live/live.module';
import { RoutingModule } from '../routing/routing.module';
import { MapsController } from './maps.controller';
import { NearbyService } from './nearby.service';

@Module({ imports: [LiveModule, RoutingModule], controllers: [MapsController], providers: [NearbyService] })
export class MapsModule {}
