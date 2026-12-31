import { TrackerPushService } from './tracker-push.service';

function make(rows: { device: { id: string; pushToken: string | null } }[]) {
  const updates: unknown[] = [];
  const prisma = {
    deviceAssignment: { findMany: jest.fn().mockResolvedValue(rows) },
    device: { updateMany: jest.fn((a: unknown) => (updates.push(a), Promise.resolve({ count: 1 }))), update: jest.fn((a: unknown) => (updates.push(a), Promise.resolve({}))) },
  };
  const s = new TrackerPushService(prisma as never);
  const sent: { tokens: string[]; title: string; data: unknown }[] = [];
  (s as unknown as { provider: unknown }).provider = {
    enabled: true,
    send: (tokens: string[], m: { title: string; data: unknown }) => (sent.push({ tokens, title: m.title, data: m.data }), Promise.resolve({ sent: tokens.length - 1, invalidTokens: tokens.slice(1), error: null })),
  };
  return { s, prisma, sent, updates };
}

describe('TrackerPushService', () => {
  it('sends once per token to the people’s current phones and clears dead tokens', async () => {
    const { s, sent, prisma } = make([{ device: { id: 'd1', pushToken: 'ExponentPushToken[aaaaaaaaaaaa]' } }, { device: { id: 'd2', pushToken: 'ExponentPushToken[bbbbbbbbbbbb]' } }]);
    const n = await s.toPeople(['p1', 'p2', 'p1'], 'New job: AC service', 'Today 10:00', { screen: 'job', id: 'j1' });
    expect(n).toBe(1);
    expect(sent[0].tokens).toHaveLength(2);
    expect(sent[0].data).toEqual({ tracker: true, screen: 'job', id: 'j1' });
    expect(prisma.device.updateMany).toHaveBeenCalledWith({ where: { pushToken: { in: ['ExponentPushToken[bbbbbbbbbbbb]'] } }, data: { pushToken: null, pushTokenAt: null } });
  });

  it('sends nothing when nobody has a phone with push', async () => {
    const { s, sent } = make([]);
    expect(await s.toPeople(['p1'], 'x', 'y', { screen: 'home' })).toBe(0);
    expect(sent).toHaveLength(0);
  });

  it('keeps only real Expo tokens and moves a token to the new device', async () => {
    const { s, prisma } = make([]);
    await s.saveToken('d9', 'not-a-token');
    expect(prisma.device.update).toHaveBeenLastCalledWith({ where: { id: 'd9' }, data: { pushToken: null, pushTokenAt: null } });
    await s.saveToken('d9', 'ExponentPushToken[cccccccccccc]');
    expect(prisma.device.updateMany).toHaveBeenCalledWith({ where: { pushToken: 'ExponentPushToken[cccccccccccc]', id: { not: 'd9' } }, data: { pushToken: null, pushTokenAt: null } });
  });
});
