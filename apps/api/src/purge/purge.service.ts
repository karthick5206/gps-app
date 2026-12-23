import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import type { PurgePreviewDto } from '@veetracer/shared';
import { AuthContext } from '../access/auth-context';
import { AuditService } from '../audit/audit.service';
import { deleteCompanyPhotoDir, deletePhotoFiles } from '../object-photos/object-photo-files';
import { HistoryArchiveService } from '../history-archive/history-archive.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisKeys } from '../redis/keys';
import { RedisService } from '../redis/redis.service';
import { adminBlockMessage, blockedAuditDetails, countFinancialRecords, FinancialRecordsException, financialTotal, selfBlockMessage } from './financial-guard';
import { Catalog, countSql, FkEdge, planPurge, PlanStep, PURGE_TABLE, PurgeKind, rootCondition, stepSql } from './purge-plan';

const CATALOG_TTL_MS = 10 * 60_000;
/** A whole company can be millions of rows: give the transaction time. */
const TX_TIMEOUT_MS = 30 * 60_000;
/** Lets this transaction delete ETMS append-only evidence rows (trigger "etms_evidence_guard", migration etms_people). */
export const PURGE_EVIDENCE_WRITE = `SET LOCAL veetrax.evidence_write = 'purge'`;

interface Target {
  label: string;
  /** What the Super Admin must type to confirm. */
  confirm: string;
  objectIds: string[];
  companyIds: string[];
}

/** Super Admin "Delete permanently": a device, vehicle/person, user or company with everything that belongs to it. */
@Injectable()
export class PurgeService {
  private readonly logger = new Logger(PurgeService.name);
  private catalog: { at: number; value: Catalog } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly audit: AuditService,
    @Optional() private readonly archive?: HistoryArchiveService,
  ) {}

  async preview(ctx: AuthContext, kind: PurgeKind, id: string): Promise<PurgePreviewDto> {
    const target = await this.target(ctx, kind, id);
    if (kind === 'company') {
      // Shown in the dialog before anything is typed (not audited: nothing was attempted yet).
      const fin = await countFinancialRecords(this.prisma, id);
      if (financialTotal(fin)) throw new FinancialRecordsException(adminBlockMessage(fin), fin);
    }
    const steps = await this.steps(kind, id);
    const counts = new Map<string, number>();
    for (const s of steps) {
      if (s.nullCol) continue;
      const [row] = await this.prisma.$queryRawUnsafe<{ n: bigint }[]>(countSql(s));
      const n = Number(row?.n ?? 0);
      if (n) counts.set(s.table, (counts.get(s.table) ?? 0) + n);
    }
    const rows = [...counts.entries()].map(([table, n]) => ({ table, rows: n })).sort((a, b) => b.rows - a.rows);
    return { kind, id, label: target.label, confirm: target.confirm, tables: rows, totalRows: rows.reduce((a, r) => a + r.rows, 0) };
  }

  async purge(ctx: AuthContext, kind: PurgeKind, id: string, confirm: string): Promise<{ ok: true; deletedRows: number }> {
    const target = await this.target(ctx, kind, id);
    const actor = { companyId: ctx.homeCompanyId, userId: ctx.userId, ip: ctx.ip };
    if (kind === 'company') await this.refuseIfFinancial(id, actor, 'admin', { label: target.label, by: 'Super Admin' });
    if (confirm.trim().toLowerCase() !== target.confirm.trim().toLowerCase()) throw new BadRequestException(`Type "${target.confirm}" to confirm`);
    const deletedRows = await this.execute(kind, id, target, actor, 'Super Admin');
    return { ok: true, deletedRows };
  }

  /**
   * "Delete my account" (app stores require it): the LAST user of a personal / family account deletes the whole account
   * with all its phones, trackers and history. Anyone else — a user of a company account, or one of several people in a
   * personal account — deletes only their own login (the account and its data stay for the others).
   * Confirmed by typing the account e-mail (or mobile).
   */
  async deleteOwnAccount(ctx: AuthContext, confirm: string): Promise<{ ok: true; scope: 'account' | 'user'; deletedRows: number }> {
    if (ctx.isSuperAdmin) throw new ForbiddenException('A Super Admin account is not deleted this way');
    const user = await this.prisma.user.findUnique({ where: { id: ctx.userId }, select: { email: true, mobile: true, name: true, companyId: true, company: { select: { accountType: true, name: true, isPlatform: true } } } });
    if (!user) throw new NotFoundException('Account not found');
    const expected = user.email ?? user.mobile ?? '';
    if (!expected || confirm.trim().toLowerCase() !== expected.toLowerCase()) throw new BadRequestException(`Type "${expected}" to confirm`);
    // Seen 7 Nov: an extra user of a personal account deleted "their" account and the owner's whole account went with it.
    const others = await this.prisma.user.count({ where: { companyId: user.companyId, id: { not: ctx.userId } } });
    const personal = user.company.accountType !== 'BUSINESS' && !user.company.isPlatform && others === 0;
    const kind: PurgeKind = personal ? 'company' : 'user';
    const id = personal ? user.companyId : ctx.userId;
    // R-36 stop-gap: a personal account with tax invoices or payments is not deleted at all; the user is told why.
    if (personal) await this.refuseIfFinancial(user.companyId, { companyId: user.companyId, userId: ctx.userId, ip: ctx.ip }, 'self', { label: user.company.name, by: `self (${expected})` });
    const objects = personal ? await this.prisma.trackedObject.findMany({ where: { companyId: id }, select: { id: true } }) : [];
    const target: Target = { label: personal ? user.company.name : `${user.name} · ${expected}`, confirm: expected, objectIds: objects.map((o) => o.id), companyIds: [user.companyId] };
    // The account is gone afterwards: the audit entry is kept without a company.
    const deletedRows = await this.execute(kind, id, target, { companyId: personal ? null : user.companyId, userId: null, ip: ctx.ip }, `self (${expected})`);
    return { ok: true, scope: personal ? 'account' : 'user', deletedRows };
  }

  /**
   * "Delete account" in the VeeTrax Tracker app (App Store 5.1.1(v)), authorised by the phone's own tracker token, so
   * no second OTP. Three cases:
   * - The phone owns a personal / family account (no other phone, no login other than its own number): the whole
   *   account goes, as on the web.
   * - A phone in a shared personal / family account: the phone, its person and their history go; the account stays.
   * - A phone of a business (or the platform): the phone and its location history go; the company keeps its own
   *   records of the employee (attendance, requests) and its vehicles.
   */
  async deleteTrackerPhone(deviceId: string, ip: string | null): Promise<{ ok: true; scope: 'account' | 'phone'; deletedRows: number }> {
    rootCondition(deviceId);
    const d = await this.prisma.device.findUnique({
      where: { id: deviceId },
      select: { uniqueId: true, companyId: true, company: { select: { name: true, accountType: true, isPlatform: true } }, assignments: { select: { objectId: true, object: { select: { type: true } } } } },
    });
    if (!d) throw new NotFoundException('This phone is not in VeeTrax any more');
    const phone = `+${d.uniqueId}`;
    const by = `tracker app (${phone})`;
    const actor = { companyId: d.companyId, userId: null, ip };
    const personal = !!d.company && d.company.accountType !== 'BUSINESS' && !d.company.isPlatform;
    if (personal && d.companyId) {
      const [otherPhones, users] = await Promise.all([
        this.prisma.device.count({ where: { companyId: d.companyId, id: { not: deviceId } } }),
        this.prisma.user.findMany({ where: { companyId: d.companyId }, select: { mobile: true, isSuperAdmin: true } }),
      ]);
      if (otherPhones === 0 && users.every((u) => u.mobile === phone && !u.isSuperAdmin)) {
        await this.refuseIfFinancial(d.companyId, actor, 'self', { label: d.company!.name, by });
        const objects = await this.prisma.trackedObject.findMany({ where: { companyId: d.companyId }, select: { id: true } });
        const target: Target = { label: d.company!.name, confirm: phone, objectIds: objects.map((o) => o.id), companyIds: [d.companyId] };
        const deletedRows = await this.execute('company', d.companyId, target, { ...actor, companyId: null }, by);
        return { ok: true, scope: 'account', deletedRows };
      }
    }
    const assigned = [...new Set(d.assignments.map((a) => a.objectId))];
    const companyIds = d.companyId ? [d.companyId] : [];
    let deletedRows = await this.execute('device', deviceId, { label: `${d.uniqueId} · tracker app`, confirm: phone, objectIds: assigned, companyIds }, actor, by);
    if (personal) {
      // Its person goes too, unless another phone or device has ever tracked them (then they are not only this phone's).
      const persons = d.assignments.filter((a) => a.object.type === 'PERSON').map((a) => a.objectId);
      for (const objectId of new Set(persons)) {
        if (await this.prisma.deviceAssignment.count({ where: { objectId } })) continue;
        deletedRows += await this.execute('object', objectId, { label: `person of ${phone}`, confirm: phone, objectIds: [objectId], companyIds }, actor, by);
      }
    }
    return { ok: true, scope: 'phone', deletedRows };
  }

  private async execute(kind: PurgeKind, id: string, target: Target, actor: { companyId: string | null; userId: string | null; ip: string | null }, by: string): Promise<number> {
    const steps = await this.steps(kind, id);
    const extra = await this.extraStatements(kind, id);
    // Personal files outside the database (person photos): listed now, deleted once the rows are gone.
    const photos = await this.photoFiles(kind, id);
    // History archive files (not financial): listed before the rows go, removed once the purge committed.
    const archive = await this.archiveTargets(kind, id, target);
    const started = Date.now();
    let deletedRows = 0;
    await this.prisma.$transaction(
      async (tx) => {
        // Backstop for a payment that lands between the check and the purge (the RESTRICT keys would also stop it).
        if (kind === 'company' && financialTotal(await countFinancialRecords(tx, id))) throw new ConflictException('This company now has financial records, so it cannot be deleted. Nothing was deleted.');
        // The controlled path through the ETMS evidence trigger (consent / consent-notice rows): this transaction only.
        await tx.$executeRawUnsafe(PURGE_EVIDENCE_WRITE);
        for (const sql of [...extra, ...steps.map(stepSql)]) deletedRows += await tx.$executeRawUnsafe(sql);
      },
      { timeout: TX_TIMEOUT_MS, maxWait: 10_000 },
    );
    await this.clearLive(target);
    await deletePhotoFiles(photos);
    if (kind === 'company') await deleteCompanyPhotoDir(id);
    const archiveFiles = archive ? await this.archive!.deleteFiles(archive.files, archive.dirs) : 0;
    // A purged device's points also leave the archive files of the vehicles it was fitted to (files rewritten).
    let archivePoints = 0;
    if (kind === 'device' && this.archive) {
      archivePoints = await this.archive.engine.removeDevicePoints(id, target.objectIds).catch((e: Error) => {
        this.logger.error(`PURGE device ${id}: removing its points from archive files failed: ${e.message} (re-run the purge or remove them by hand)`);
        return 0;
      });
    }
    await this.audit.recordSystem(actor, { action: 'DELETE', entity: kind, entityId: id, details: { permanent: true, label: target.label, by, deletedRows, ...(archiveFiles ? { archiveFiles } : {}), ...(archivePoints ? { archivePoints } : {}), ms: Date.now() - started } });
    this.logger.warn(`PURGE ${kind} ${id} (${target.label}) by ${by}: ${deletedRows} rows in ${Date.now() - started} ms`);
    return deletedRows;
  }

  // ───────────── helpers ─────────────

  /** Archive files and directories of a purged company / vehicle (ArchivedDay rows go with the plan: logical keys). */
  private async archiveTargets(kind: PurgeKind, id: string, target: Target): Promise<{ files: string[]; dirs: string[] } | null> {
    if (!this.archive || (kind !== 'company' && kind !== 'object')) return null;
    if (kind === 'company') return { files: await this.archive.filesOf({ companyId: id }), dirs: [id] };
    const files = await this.archive.filesOf({ objectIds: [id] });
    return { files, dirs: target.companyIds.map((c) => `${c}/${id}`) };
  }

  /**
   * Photo files of the objects a purge removes (registered here because the catalogue walk sees rows, not files): the
   * object itself, or every object of the company. A device or user purge removes no object.
   */
  private async photoFiles(kind: PurgeKind, id: string): Promise<{ photoPath: string | null; photoThumbPath: string | null }[]> {
    if (kind !== 'object' && kind !== 'company') return [];
    return this.prisma.trackedObject.findMany({
      where: { ...(kind === 'object' ? { id } : { companyId: id }), OR: [{ photoPath: { not: null } }, { photoThumbPath: { not: null } }] },
      select: { photoPath: true, photoThumbPath: true },
    });
  }

  /**
   * R-36 stop-gap (D-107): refuse to delete a company that has GST invoices, credit notes or payment records, and audit
   * the refused attempt (counts and reason only).
   */
  private async refuseIfFinancial(companyId: string, actor: { companyId: string | null; userId: string | null; ip: string | null }, audience: 'admin' | 'self', extra: { label: string; by: string }): Promise<void> {
    const fin = await countFinancialRecords(this.prisma, companyId);
    if (!financialTotal(fin)) return;
    await this.audit.recordSystem(actor, { action: 'DELETE', entity: 'company', entityId: companyId, details: blockedAuditDetails(fin, { ...extra, path: audience === 'admin' ? 'purge' : 'delete-account' }) });
    this.logger.warn(`PURGE company ${companyId} (${extra.label}) by ${extra.by} REFUSED: ${fin.invoices} invoices, ${fin.creditNotes} credit notes, ${fin.payments + fin.upiClaims} payments`);
    throw new FinancialRecordsException(audience === 'admin' ? adminBlockMessage(fin) : selfBlockMessage(fin), fin);
  }

  private async steps(kind: PurgeKind, id: string): Promise<PlanStep[]> {
    return planPurge(await this.loadCatalog(), PURGE_TABLE[kind], rootCondition(id));
  }

  /** Links the catalogue can't see: raw packets by IMEI, data-forwarding targets listing the device ids. */
  private async extraStatements(kind: PurgeKind, id: string): Promise<string[]> {
    const devices =
      kind === 'device'
        ? `SELECT "id", "uniqueId" FROM "Device" WHERE ${rootCondition(id)}`
        : kind === 'company'
          ? `SELECT "id", "uniqueId" FROM "Device" WHERE "companyId" IN (SELECT "id" FROM "Company" WHERE ${rootCondition(id)})`
          : null;
    if (!devices) return [];
    return [
      `DELETE FROM "RawPacket" WHERE "uniqueId" IN (SELECT "uniqueId" FROM (${devices}) d)`,
      `UPDATE "RelayTarget" SET "deviceIds" = ARRAY(SELECT x FROM unnest("deviceIds") x WHERE x NOT IN (SELECT "id" FROM (${devices}) d)) WHERE "deviceIds" && ARRAY(SELECT "id" FROM (${devices}) d)`,
    ];
  }

  private async target(ctx: AuthContext, kind: PurgeKind, id: string): Promise<Target> {
    if (!ctx.isSuperAdmin) throw new ForbiddenException('Only Super Admin can delete permanently');
    rootCondition(id);
    switch (kind) {
      case 'device': {
        const d = await this.prisma.device.findUnique({ where: { id }, select: { uniqueId: true, companyId: true, model: { select: { brand: true, model: true } }, assignments: { select: { objectId: true } } } });
        if (!d) throw new NotFoundException('Device not found');
        return { label: `${d.uniqueId} · ${d.model.brand} ${d.model.model}`, confirm: d.uniqueId, objectIds: [...new Set(d.assignments.map((a) => a.objectId))], companyIds: d.companyId ? [d.companyId] : [] };
      }
      case 'object': {
        const o = await this.prisma.trackedObject.findUnique({ where: { id }, select: { name: true, plateNumber: true, companyId: true } });
        if (!o) throw new NotFoundException('Vehicle / object not found');
        return { label: o.plateNumber ? `${o.name} (${o.plateNumber})` : o.name, confirm: o.name, objectIds: [id], companyIds: [o.companyId] };
      }
      case 'user': {
        const u = await this.prisma.user.findUnique({ where: { id }, select: { name: true, email: true, mobile: true, isSuperAdmin: true } });
        if (!u) throw new NotFoundException('User not found');
        if (id === ctx.userId) throw new ForbiddenException("You can't delete your own account");
        if (u.isSuperAdmin) throw new ForbiddenException("A Super Admin account can't be deleted here");
        return { label: `${u.name} · ${u.email ?? u.mobile ?? ''}`, confirm: u.email ?? u.mobile ?? u.name, objectIds: [], companyIds: [] };
      }
      case 'company': {
        const c = await this.prisma.company.findUnique({ where: { id }, select: { name: true } });
        if (!c) throw new NotFoundException('Company not found');
        if (id === ctx.homeCompanyId) throw new ForbiddenException("The platform company can't be deleted");
        if (await this.prisma.user.count({ where: { companyId: id, isSuperAdmin: true } })) throw new ForbiddenException('This company has a Super Admin account');
        const objects = await this.prisma.trackedObject.findMany({ where: { companyId: id }, select: { id: true } });
        return { label: c.name, confirm: c.name, objectIds: objects.map((o) => o.id), companyIds: [id] };
      }
    }
  }

  /** Live map / processor state of removed objects, and the caches that list devices, objects and users. */
  private async clearLive(target: Target): Promise<void> {
    try {
      const pipeline = this.redis.client.pipeline();
      for (const objectId of target.objectIds) {
        pipeline.del(RedisKeys.live(objectId), RedisKeys.track(objectId));
        for (const companyId of target.companyIds) pipeline.srem(RedisKeys.liveCompany(companyId), objectId);
      }
      await pipeline.exec();
      for (const reason of ['device', 'object', 'user', 'company']) await this.redis.invalidateCache(reason);
    } catch (e) {
      this.logger.warn(`Purge: live state cleanup failed: ${(e as Error).message}`);
    }
  }

  private async loadCatalog(): Promise<Catalog> {
    if (this.catalog && Date.now() - this.catalog.at < CATALOG_TTL_MS) return this.catalog.value;
    const fks = await this.prisma.$queryRawUnsafe<FkEdge[]>(`
      SELECT c.relname AS child, a.attname AS col, p.relname AS parent, pa.attname AS "refCol", con.confdeltype::text AS del
      FROM pg_constraint con
      JOIN pg_class c ON c.oid = con.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_class p ON p.oid = con.confrelid
      JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = con.conkey[1]
      JOIN pg_attribute pa ON pa.attrelid = con.confrelid AND pa.attnum = con.confkey[1]
      WHERE con.contype = 'f' AND n.nspname = 'public'`);
    const cols = await this.prisma.$queryRawUnsafe<{ table: string; column: string }[]>(`
      SELECT c.table_name AS "table", c.column_name AS "column" FROM information_schema.columns c
      JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
      WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE' AND c.table_name <> '_prisma_migrations'`);
    const columns = new Map<string, Set<string>>();
    for (const { table, column } of cols) (columns.get(table) ?? columns.set(table, new Set()).get(table)!).add(column);
    this.catalog = { at: Date.now(), value: { fks, columns } };
    return this.catalog.value;
  }
}
