import { Prisma, PrismaClient } from '@prisma/client';

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * When the Super Admin switches the field jobs add-on on: the company's built-in Admin role gets every action of the
 * "jobs" menu and Manager view / create / edit / export / approve. Rows that already exist are left as they are (a
 * company admin may have changed them); nothing is removed when the add-on goes off (the menu is hidden then).
 */
/** Same for the Expense claims add-on: Admin and Manager get view / export / approve on "expense_claims". */
export async function ensureExpenseClaimsGrants(db: Db, companyId: string): Promise<void> {
  const roles = await db.role.findMany({ where: { companyId, isSystem: true, name: { in: ['Admin', 'Manager'] } }, select: { id: true } });
  for (const r of roles) await db.rolePermission.upsert({ where: { roleId_menu: { roleId: r.id, menu: 'expense_claims' } }, create: { roleId: r.id, menu: 'expense_claims', actions: ['view', 'export', 'approve'] }, update: {} });
}

export async function ensureFieldJobsGrants(db: Db, companyId: string): Promise<void> {
  const roles = await db.role.findMany({ where: { companyId, isSystem: true, name: { in: ['Admin', 'Manager'] } }, select: { id: true, name: true } });
  for (const r of roles) {
    const actions = r.name === 'Admin' ? ['view', 'create', 'edit', 'delete', 'export', 'approve'] : ['view', 'create', 'edit', 'export', 'approve'];
    await db.rolePermission.upsert({ where: { roleId_menu: { roleId: r.id, menu: 'jobs' } }, create: { roleId: r.id, menu: 'jobs', actions }, update: {} });
  }
}
