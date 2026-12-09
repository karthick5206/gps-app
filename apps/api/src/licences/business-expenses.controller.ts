import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { EXPENSE_BILL_MAX_BYTES } from '@veetracer/shared';
import { AuthContext } from '../access/auth-context';
import { Auth, RequirePermission } from '../access/decorators';
import { BusinessExpensesService, UploadedBill } from './business-expenses.service';
import { BusinessExpenseBody, ExpenseListQuery } from './licences.dto';

/** Super Admin: auditor pack documents (invoice and credit note PDFs, expense bills) for a period. */
@Controller('licences/admin/reports')
export class AccountsReportsController {
  constructor(private readonly expenses: BusinessExpensesService) {}

  @Get('documents') @RequirePermission('sa_licences', 'export')
  async documents(@Query() q: ExpenseListQuery): Promise<StreamableFile> {
    const { file, name } = await this.expenses.documentsZip(q.from ?? '', q.to ?? '');
    return new StreamableFile(file, { type: 'application/zip', disposition: `attachment; filename="${name}"` });
  }
}

/** Super Admin: business expenses with their bills (Licences & Invoices → Expenses). */
@Controller('licences/admin/expenses')
export class BusinessExpensesController {
  constructor(private readonly expenses: BusinessExpensesService) {}

  @Get() @RequirePermission('sa_licences', 'view')
  list(@Query() q: ExpenseListQuery) {
    return this.expenses.list(q);
  }

  @Post() @RequirePermission('sa_licences', 'create')
  create(@Auth() ctx: AuthContext, @Body() dto: BusinessExpenseBody) {
    return this.expenses.create(ctx, dto);
  }

  @Put(':id') @RequirePermission('sa_licences', 'edit')
  update(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: BusinessExpenseBody) {
    return this.expenses.update(ctx, id, dto);
  }

  @Delete(':id') @RequirePermission('sa_licences', 'delete')
  async remove(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.expenses.remove(ctx, id);
    return { ok: true };
  }

  /** Attach (or replace) the vendor bill: multipart `file`, PDF or image, at most 10 MB. */
  @Post(':id/bill') @HttpCode(200) @RequirePermission('sa_licences', 'edit')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: EXPENSE_BILL_MAX_BYTES, files: 1 } }))
  attach(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file?: UploadedBill) {
    return this.expenses.attach(ctx, id, file);
  }

  @Get(':id/bill') @RequirePermission('sa_licences', 'view')
  bill(@Param('id', ParseUUIDPipe) id: string): Promise<StreamableFile> {
    return this.expenses.bill(id);
  }

  @Delete(':id/bill') @RequirePermission('sa_licences', 'edit')
  detach(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.expenses.detach(ctx, id);
  }
}
