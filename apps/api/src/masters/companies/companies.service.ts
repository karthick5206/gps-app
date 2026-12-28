import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CompanyDto, historyArchiveOf } from '@veetracer/shared';
import { AuthContext } from '../../access/auth-context';
import { ensureSystemRoles } from '../../access/system-roles';
import { AuditService } from '../../audit/audit.service';
import { BulkActionDto, runBulk } from '../../common/bulk';
import { companyFeatures, withFeatures } from '../../common/company-features';
import { setCompanySetting } from '../../common/company-settings';
import { mergePhotoFeatures, PHOTO_FEATURES_SETTING, writePhotoFeatures } from '../../photo-features/photo-features';
import { PHOTO_FEATURES_OFF } from '@veetracer/shared';
import { ensureEtmsRoleTemplates } from '../../etms/etms-role-templates';
import { ensurePricingRoleTemplates } from '../../pricing/pricing-role-templates';
import { ensureExpenseClaimsGrants, ensureFieldJobsGrants } from '../../field-jobs/field-jobs-grants';
import { toCompanySummary } from '../../common/company-summary';
import { iso } from '../../common/dto';
import { CsvSpec, ListSpec, listResult, planList } from '../../common/list-query';
import { hashPassword } from '../../common/secrets';
import { PrismaService } from '../../prisma/prisma.service';
import { adminBlockMessage, blockedAuditDetails, countFinancialRecords, FinancialRecordsException, financialTotal } from '../../purge/financial-guard';
import { RedisService } from '../../redis/redis.service';
import { CompanyListQuery, CreateCompanyDto, UpdateCompanyDto } from './companies.dto';

const ENTITY = 'company';
export const DEFAULT_PARTNER_SLUG = 'veetracer';
const INCLUDE = {
  _count: { select: { branches: true, users: true, objects: true, devices: true } },
} satisfies Prisma.CompanyInclude;
type Row = Prisma.CompanyGetPayload<{ include: typeof INCLUDE }>;

const LIST: ListSpec = {
  search: ['name'],
  sort: { name: 'name', status: 'status', accountType: 'accountType', createdAt: 'createdAt', updatedAt: 'updatedAt' },
  defaultSort: 'name',
  status: (active) => ({ status: active ? 'ACTIVE' : 'SUSPENDED' }),
};

const CSV: CsvSpec<CompanyDto> = {
  name: 'companies',
  columns: [
    { header: 'Name', value: (c) => c.name },
    { header: 'Account type', value: (c) => c.accountType },
    { header: 'Status', value: (c) => c.status },
    { header: 'Timezone', value: (c) => c.timezone },
    { header: 'History kept (days)', value: (c) => c.retentionDays },
    { header: 'Branches', value: (c) => c.branchCount },
    { header: 'Users', value: (c) => c.userCount },
    { header: 'Objects', value: (c) => c.objectCount },
    { header: 'Devices', value: (c) => c.deviceCount },
    { header: 'Created', value: (c) => c.createdAt },
  ],
};

function toDto(c: Row): CompanyDto {
  return {
    ...toCompanySummary(c),
    branchCount: c._count.branches,
    userCount: c._count.users,
    objectCount: c._count.objects,
    deviceCount: c._count.devices,
    retentionDays: c.retentionDays,
    historyArchive: historyArchiveOf(c.settings),
    createdAt: iso(c.createdAt),
    updatedAt: iso(c.updatedAt),
  };
}

/** Customer companies (Super Admin). The platform company itself is never listed or editable here. */
@Injectable()
export class CompaniesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly redis: RedisService,
  ) {}

  async list(query: CompanyListQuery) {
    const plan = planList<Prisma.CompanyWhereInput, Prisma.CompanyOrderByWithRelationInput>(query, LIST);
    const filters: Prisma.CompanyWhereInput[] = [{ isPlatform: false }, plan.where];
    if (query.accountType) filters.push({ accountType: query.accountType });
    const where: Prisma.CompanyWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.company.findMany({ where, orderBy: plan.orderBy, skip: plan.skip, take: plan.take, include: INCLUDE }),
      this.prisma.company.count({ where }),
    ]);
    return listResult(plan, rows.map(toDto), total, CSV);
  }

  async get(id: string): Promise<CompanyDto> {
    return toDto(await this.find(id));
  }

  /** Company + system roles + "Head Office" branch + first Admin user, atomically. */
  async create(ctx: AuthContext, dto: CreateCompanyDto): Promise<CompanyDto> {
    const email = dto.admin.email?.trim().toLowerCase();
    if (!email && !dto.admin.mobile) throw new BadRequestException('Admin email or mobile is required');
    const passwordHash = await hashPassword(dto.admin.password);
    const row = await this.prisma.$transaction(async (tx) => {
      const partner = await tx.partner.findUnique({ where: { slug: DEFAULT_PARTNER_SLUG } });
      if (!partner) throw new BadRequestException('Default partner missing — run the seed');
      const company = await tx.company.create({
        data: { partnerId: partner.id, name: dto.name.trim(), accountType: dto.accountType, timezone: dto.timezone, retentionDays: dto.retentionDays, ...(dto.features || dto.photoFeatures ? { settings: { ...(dto.features ? withFeatures({}, dto.features) : {}), ...(dto.photoFeatures ? { [PHOTO_FEATURES_SETTING]: mergePhotoFeatures(PHOTO_FEATURES_OFF, dto.photoFeatures) } : {}) } as Prisma.InputJsonValue } : {}) },
      });
      if (dto.historyArchive) await setCompanySetting(tx, company.id, 'historyArchive', { enabled: dto.historyArchive.enabled, afterDays: dto.historyArchive.afterDays });
      const roles = await ensureSystemRoles(tx, company.id);
      if (dto.features?.includes('etms')) await ensureEtmsRoleTemplates(tx, company.id);
      if (dto.features?.includes('pricing')) await ensurePricingRoleTemplates(tx, company.id);
      if (dto.features?.includes('fieldJobs')) await ensureFieldJobsGrants(tx, company.id);
      if (dto.features?.includes('expenseClaims')) await ensureExpenseClaimsGrants(tx, company.id);
      const branch = await tx.branch.create({ data: { companyId: company.id, name: 'Head Office' } });
      await tx.user.create({
        data: {
          companyId: company.id,
          name: dto.admin.name.trim(),
          email,
          mobile: dto.admin.mobile,
          passwordHash,
          roles: { create: [{ roleId: roles.get('Admin')! }] },
          branches: { create: [{ branchId: branch.id }] },
        },
      });
      return tx.company.findUniqueOrThrow({ where: { id: company.id }, include: INCLUDE });
    });
    await this.audit.record(ctx, {
      action: 'CREATE',
      entity: ENTITY,
      entityId: row.id,
      after: { ...row, adminEmail: email ?? null, adminMobile: dto.admin.mobile ?? null },
    });
    return toDto(row);
  }

  async update(ctx: AuthContext, id: string, dto: UpdateCompanyDto): Promise<CompanyDto> {
    const before = await this.find(id);
    const { features, photoFeatures, historyArchive, ...fields } = dto;
    // ETMS module switch (P6): turning the add-on on seeds the transport role templates once; turning it off keeps them
    // (menus are hidden and refused while off, nothing is deleted).
    const etmsOn = !!features?.includes('etms') && !companyFeatures(before).includes('etms');
    // Doc 19: the pricing add-on seeds the billing role templates the same way (once, nothing removed when off).
    const pricingOn = !!features?.includes('pricing') && !companyFeatures(before).includes('pricing');
    const { row, templates } = await this.prisma.$transaction(async (tx) => {
      // F9: the add-on list is written as its own key (atomic jsonb_set), so a concurrent settings save by the company
      // can't undo the switch (e.g. turn ETMS back on after a rollback), and this can't undo theirs.
      if (features) {
        const next = withFeatures({}, features);
        await setCompanySetting(tx, id, 'features', next.features);
        await setCompanySetting(tx, id, 'featuresOff', next.featuresOff);
      }
      // Photo switches: their own key too (a company admin may switch them at the same time from Settings → Features).
      if (photoFeatures) await writePhotoFeatures(tx, id, before.settings, photoFeatures);
      // History archiving switch: its own key, so a company admin's settings save can't undo it.
      if (historyArchive) await setCompanySetting(tx, id, 'historyArchive', { enabled: historyArchive.enabled, afterDays: historyArchive.afterDays });
      const updated = await tx.company.update({
        where: { id },
        data: { ...fields, name: dto.name?.trim() },
        include: INCLUDE,
      });
      const templates = etmsOn ? await ensureEtmsRoleTemplates(tx, id) : [];
      if (pricingOn) templates.push(...(await ensurePricingRoleTemplates(tx, id)));
      if (!!features?.includes('fieldJobs') && !companyFeatures(before).includes('fieldJobs')) await ensureFieldJobsGrants(tx, id);
      if (!!features?.includes('expenseClaims') && !companyFeatures(before).includes('expenseClaims')) await ensureExpenseClaimsGrants(tx, id);
      return { row: updated, templates };
    });
    await this.audit.record(ctx, { action: 'UPDATE', entity: ENTITY, entityId: id, before, after: row });
    if (templates.length) await this.audit.record(ctx, { action: 'CREATE', entity: 'role', entityId: null, details: { reason: pricingOn && !etmsOn ? 'pricing module enabled' : 'etms module enabled', companyId: id, roles: templates } });
    if ((dto.status && dto.status !== before.status) || features || photoFeatures) await this.redis.invalidateCache('company');
    if (photoFeatures) await this.redis.invalidateCache('object').catch(() => undefined);
    return toDto(row);
  }

  async remove(ctx: AuthContext, id: string): Promise<void> {
    const before = await this.find(id);
    // R-36 stop-gap (D-107): the RESTRICT keys already stop this delete; say why instead of a generic "in use".
    const fin = await countFinancialRecords(this.prisma, id);
    if (financialTotal(fin)) {
      await this.audit.record(ctx, { action: 'DELETE', entity: ENTITY, entityId: id, details: blockedAuditDetails(fin, { label: before.name, path: 'company-delete' }) });
      throw new FinancialRecordsException(adminBlockMessage(fin), fin);
    }
    await this.prisma.company.delete({ where: { id } });
    await this.audit.record(ctx, { action: 'DELETE', entity: ENTITY, entityId: id, before });
  }

  bulk(ctx: AuthContext, dto: BulkActionDto) {
    return runBulk(ctx, 'sa_companies', dto, {
      setActive: (id, active) => this.update(ctx, id, { status: active ? 'ACTIVE' : 'SUSPENDED' }),
      remove: (id) => this.remove(ctx, id),
    });
  }

  async history(id: string) {
    await this.find(id);
    return this.audit.platformHistory(ENTITY, id);
  }

  private async find(id: string): Promise<Row> {
    const row = await this.prisma.company.findFirst({ where: { id, isPlatform: false }, include: INCLUDE });
    if (!row) throw new NotFoundException('Company not found');
    return row;
  }
}
