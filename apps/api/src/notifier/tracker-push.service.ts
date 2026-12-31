import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { createPushProvider, type PushProvider } from './push';

/** What a Tracker push opens when tapped. */
export type TrackerPushTarget = { screen: 'job'; id: string } | { screen: 'notice'; id: string } | { screen: 'requests' } | { screen: 'home' };

/**
 * Push notifications to staff Tracker phones (new job, notice, request answered). The phone registers its Expo push
 * token on its Device (POST tracker/v1/push-token). Best effort: a failure never stops the action that caused it, and
 * phones without a token still get everything the old way, on their next upload.
 */
@Injectable()
export class TrackerPushService {
  private readonly logger = new Logger(TrackerPushService.name);
  private readonly provider: PushProvider = createPushProvider();

  constructor(private readonly prisma: PrismaService) {}

  /** Sends to the current phone of each person (tracked object). Returns how many phones were reached. */
  async toPeople(objectIds: string[], title: string, body: string, target: TrackerPushTarget): Promise<number> {
    const ids = [...new Set(objectIds.filter(Boolean))];
    if (!ids.length || !this.provider.enabled) return 0;
    try {
      const rows = await this.prisma.deviceAssignment.findMany({
        where: { objectId: { in: ids }, toTime: null, device: { pushToken: { not: null } } },
        select: { device: { select: { id: true, pushToken: true } } },
      });
      const tokens = [...new Set(rows.map((r) => r.device.pushToken!).filter(Boolean))];
      if (!tokens.length) return 0;
      const r = await this.provider.send(tokens, { title: title.slice(0, 120), body: body.slice(0, 240), data: { tracker: true, ...target }, channelId: 'staff', sound: 'default' });
      if (r.invalidTokens.length) await this.prisma.device.updateMany({ where: { pushToken: { in: r.invalidTokens } }, data: { pushToken: null, pushTokenAt: null } });
      if (r.error) this.logger.warn(`Tracker push: ${r.error}`);
      return r.sent;
    } catch (e) {
      this.logger.warn(`Tracker push failed: ${(e as Error).message}`);
      return 0;
    }
  }

  /** Saves (or clears) the phone's push token; the same token on another device is cleared (phone re-activated). */
  async saveToken(deviceId: string, token: string | null): Promise<void> {
    const t = token && /^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,200}\]$/.test(token) ? token : null;
    if (t) await this.prisma.device.updateMany({ where: { pushToken: t, id: { not: deviceId } }, data: { pushToken: null, pushTokenAt: null } });
    await this.prisma.device.update({ where: { id: deviceId }, data: { pushToken: t, pushTokenAt: t ? new Date() : null } });
  }
}
