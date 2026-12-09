import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsBoolean,
  IsArray,
  IsEmail,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { API_PLANS, type ApiPlan, type ApiPlans, EXPENSE_CATEGORIES, EXPENSE_PAYMENT_MODES, type ExpenseCategory, GENERAL_GST_RATES, GENERAL_INVOICE_MAX_LINES, type GeneralGstRate, LICENCE_TYPES, type LicenceType, OFFLINE_PAYMENT_MODES, type OfflinePaymentMode, REFUND_MODES, type RefundMode, type SeatLicenceType } from '@veetracer/shared';

export class PurchaseItemDto {
  @IsIn(LICENCE_TYPES) type!: LicenceType;
  @Type(() => Number) @IsInt() @Min(0) @Max(1000) quantity!: number;
  @IsOptional() @IsIn(API_PLANS) plan?: ApiPlan;
}

export class PurchaseDto {
  @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => PurchaseItemDto) items!: PurchaseItemDto[];
  @IsArray() @ArrayMaxSize(1000) @IsUUID('all', { each: true }) renewSeatIds!: string[];
}

export class OfflinePaymentDto extends PurchaseDto {
  @IsIn(OFFLINE_PAYMENT_MODES) mode!: OfflinePaymentMode;
  @IsOptional() @IsString() @MaxLength(120) reference?: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) paidOn!: string;
  @Type(() => Number) @IsInt() @Min(1) amountPaise!: number;
  /** Super Admin only (refused elsewhere): discount on the whole invoice, GST inclusive. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) discountPaise?: number;
}

/** Super Admin quote with an optional discount (GST inclusive, paise). */
export class AdminQuoteDto extends PurchaseDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) discountPaise?: number;
}

/** "I've paid by UPI": the purchase plus the UTR from the customer's UPI app. */
export class UpiClaimBody extends PurchaseDto {
  /** UPI (default) or CASH. */
  @IsOptional() @IsIn(['UPI', 'CASH']) method?: 'UPI' | 'CASH';
  /** UPI: the UTR (required). Cash: receipt no., if any. */
  @IsOptional() @IsString() @MaxLength(30) utr?: string;
  /** Cash: e.g. "collect at my office on Monday" or "paid to Ravi". */
  @IsOptional() @IsString() @MaxLength(300) customerNote?: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) paidOn!: string;
}

export class UpiRejectBody {
  @IsOptional() @IsString() @MaxLength(300) reason?: string;
}

export class VerifyCheckoutDto {
  @IsString() @Length(1, 64) razorpayOrderId!: string;
  @IsString() @Length(1, 64) razorpayPaymentId!: string;
  @IsString() @Length(1, 256) razorpaySignature!: string;
}

export class BillingProfileBody {
  @IsString() @Length(1, 160) billingName!: string;
  @IsString() @Length(1, 500) address!: string;
  @IsString() @MaxLength(80) city!: string;
  @IsString() @Length(2, 2) stateCode!: string;
  @IsString() @MaxLength(10) pin!: string;
  @IsString() @MaxLength(15) gstin!: string;
  @IsEmail() @MaxLength(160) email!: string;
}

export class AllocateDto {
  @IsUUID() companyId!: string;
  @IsIn(LICENCE_TYPES) type!: LicenceType;
  @Type(() => Number) @IsInt() @Min(1) @Max(1000) quantity!: number;
}

/** Super Admin: change the start / end date of licences (YYYY-MM-DD, IST days); empty keeps each seat's date. */
export class SeatDatesDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(5000) @IsUUID('all', { each: true }) seatIds!: string[];
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) activatedAt?: string | null;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) expiresAt?: string | null;
  @IsString() @Length(3, 200) reason!: string;
}

export class GrantDto {
  @IsIn(LICENCE_TYPES) type!: LicenceType;
  @Type(() => Number) @IsInt() @Min(1) @Max(1000) quantity!: number;
  @Type(() => Number) @IsInt() @Min(1) @Max(3660) days!: number;
  @IsString() @Length(3, 200) reason!: string;
  /** API_ACCESS grants: the plan (default BASIC). */
  @IsOptional() @IsIn(API_PLANS) plan?: ApiPlan;
}

export class PricingDto {
  @IsObject() pricesPaise!: Record<SeatLicenceType, number>;
  /** Sanitised by readApiPlans (bounds per field). */
  @IsObject() apiPlans!: ApiPlans;
  @Type(() => Number) @IsNumber() @Min(0) @Max(40) gstRatePct!: number;
  @Type(() => Number) @IsInt() @Min(0) @Max(90) graceDays!: number;
  @Type(() => Number) @IsInt() @Min(1) @Max(365) overrideDays!: number;
}

export class InvoicingDto {
  @IsString() @MaxLength(200) legalName!: string;
  @IsArray() @ArrayMaxSize(6) @IsString({ each: true }) @MaxLength(200, { each: true }) addressLines!: string[];
  @IsString() @MaxLength(80) city!: string;
  @IsString() @Length(2, 2) stateCode!: string;
  @IsString() @MaxLength(10) pin!: string;
  @IsString() @MaxLength(15) gstin!: string;
  @IsString() @MaxLength(10) pan!: string;
  @IsString() @MaxLength(40) phone!: string;
  @IsString() @MaxLength(160) email!: string;
  @IsString() @MaxLength(160) website!: string;
  /** One or more addresses (comma separated); each gets a copy of every invoice and credit note e-mail. */
  @IsString() @MaxLength(400) @Matches(/^[\s,;]*([^\s@,;]+@[^\s@,;]+\.[^\s@,;]+[\s,;]*)*$/, { message: 'Accounts e-mail: one or more e-mail addresses separated by commas' }) accountsEmail!: string;
  @IsString() @Matches(/^\d{4,8}$/, { message: 'SAC code must be 4–8 digits' }) sacCode!: string;
  @IsString() @MaxLength(16) invoicePrefix!: string;
  @IsString() @Length(1, 20) creditNotePrefix!: string;
  @IsString() @MaxLength(120) bankName!: string;
  @IsString() @MaxLength(160) bankAccountName!: string;
  @IsString() @MaxLength(40) bankAccountNo!: string;
  @IsString() @MaxLength(20) bankIfsc!: string;
  @IsString() @MaxLength(120) bankBranch!: string;
  @IsString() @MaxLength(80) upiId!: string;
  @IsString() @MaxLength(4000) terms!: string;
  @IsString() @MaxLength(1000) footerNote!: string;
}

export class PartnerCreateDto {
  @IsString() @Length(1, 120) name!: string;
  @IsOptional() @IsUUID() homeCompanyId?: string | null;
}

export class PartnerUpdateDto {
  @IsOptional() @IsString() @Length(1, 120) name?: string;
  @IsOptional() @IsUUID() homeCompanyId?: string | null;
  @IsOptional() @IsObject() pricesPaise?: Partial<Record<SeatLicenceType, number | null>>;
  @IsOptional() @IsObject() apiPlanPricesPaise?: Partial<Record<ApiPlan, number | null>>;
}

export class CompanyPartnerDto {
  @IsUUID() partnerId!: string;
}

export class InvoiceQuery {
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) from?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) to?: string;
  @IsOptional() @IsUUID() companyId?: string;
  @IsOptional() @IsUUID() partnerId?: string;
}

export class MonthQuery {
  @Matches(/^\d{4}-\d{2}$/) month!: string;
}

export class CreditNoteLineDto {
  @Type(() => Number) @IsInt() @Min(0) @Max(1000) lineIndex!: number;
  @Type(() => Number) @IsInt() @Min(0) @Max(1000) quantity!: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) amountPaise?: number;
}

export class CreditNoteBody {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(1000) @ValidateNested({ each: true }) @Type(() => CreditNoteLineDto) lines!: CreditNoteLineDto[];
  @IsString() @Length(3, 500) reason!: string;
  @IsIn(REFUND_MODES) refundMode!: RefundMode;
  @IsOptional() @IsString() @MaxLength(120) refundReference?: string;
  @IsBoolean() keepSeatsActive!: boolean;
}

// ───────────── General (free-form) invoices ─────────────

export class GeneralInvoiceBuyerDto {
  @IsString() @MaxLength(200) name!: string;
  @IsString() @MaxLength(600) address!: string;
  @IsString() @MaxLength(80) city!: string;
  @IsString() @Length(2, 2) stateCode!: string;
  @IsString() @MaxLength(6) pin!: string;
  @IsString() @MaxLength(15) gstin!: string;
  @IsString() @MaxLength(200) email!: string;
}

export class GeneralInvoiceLineDto {
  @IsString() @MaxLength(300) description!: string;
  @IsString() @MaxLength(8) hsnSac!: string;
  @Type(() => Number) @IsNumber() @Min(0) @Max(1_000_000) quantity!: number;
  @IsString() @MaxLength(12) unit!: string;
  @Type(() => Number) @IsInt() @Min(0) ratePaise!: number;
}

export class GeneralInvoiceBody {
  @IsOptional() @IsUUID() companyId!: string | null;
  @ValidateNested() @Type(() => GeneralInvoiceBuyerDto) buyer!: GeneralInvoiceBuyerDto;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(GENERAL_INVOICE_MAX_LINES) @ValidateNested({ each: true }) @Type(() => GeneralInvoiceLineDto) lines!: GeneralInvoiceLineDto[];
  @Type(() => Number) @IsIn(GENERAL_GST_RATES) gstRatePct!: GeneralGstRate;
  @IsBoolean() ratesIncludeGst!: boolean;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) issuedOn!: string;
  @IsIn([...OFFLINE_PAYMENT_MODES, 'DUE']) paymentMode!: OfflinePaymentMode | 'DUE';
  @IsString() @MaxLength(120) paymentReference!: string;
  @IsString() @MaxLength(10) paidOn!: string;
  @IsString() @MaxLength(10) dueOn!: string;
  @IsString() @MaxLength(1000) notes!: string;
  @IsBoolean() sendEmail!: boolean;
}

export class GeneralProformaBody {
  @IsOptional() @IsUUID() companyId!: string | null;
  @ValidateNested() @Type(() => GeneralInvoiceBuyerDto) buyer!: GeneralInvoiceBuyerDto;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(GENERAL_INVOICE_MAX_LINES) @ValidateNested({ each: true }) @Type(() => GeneralInvoiceLineDto) lines!: GeneralInvoiceLineDto[];
  @Type(() => Number) @IsIn(GENERAL_GST_RATES) gstRatePct!: GeneralGstRate;
  @IsBoolean() ratesIncludeGst!: boolean;
  @IsString() @MaxLength(1000) notes!: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(365) validDays!: number;
}

export class InvoicePaymentBody {
  @IsIn(OFFLINE_PAYMENT_MODES) paymentMode!: OfflinePaymentMode;
  @IsString() @MaxLength(120) paymentReference!: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) paidOn!: string;
}

export class RecurringTemplateDto {
  @IsOptional() @IsUUID() companyId!: string | null;
  @ValidateNested() @Type(() => GeneralInvoiceBuyerDto) buyer!: GeneralInvoiceBuyerDto;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(GENERAL_INVOICE_MAX_LINES) @ValidateNested({ each: true }) @Type(() => GeneralInvoiceLineDto) lines!: GeneralInvoiceLineDto[];
  @Type(() => Number) @IsIn(GENERAL_GST_RATES) gstRatePct!: GeneralGstRate;
  @IsBoolean() ratesIncludeGst!: boolean;
  @IsString() @MaxLength(1000) notes!: string;
  @IsBoolean() sendEmail!: boolean;
}

export class RecurringInvoiceBody {
  @IsString() @MaxLength(120) name!: string;
  @ValidateNested() @Type(() => RecurringTemplateDto) template!: RecurringTemplateDto;
  @IsIn(['MONTHLY', 'YEARLY']) frequency!: 'MONTHLY' | 'YEARLY';
  @Matches(/^\d{4}-\d{2}-\d{2}$/) startOn!: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) endOn!: string;
  @Type(() => Number) @IsInt() @Min(0) @Max(365) dueDays!: number;
}

export class RecurringStatusBody {
  @IsIn(['ACTIVE', 'PAUSED', 'ENDED']) status!: 'ACTIVE' | 'PAUSED' | 'ENDED';
}

export class InvoiceCancelBody {
  @IsString() @Length(3, 300) reason!: string;
}

export class BusinessExpenseBody {
  @Matches(/^\d{4}-\d{2}-\d{2}$/) spentOn!: string;
  @IsIn(EXPENSE_CATEGORIES) category!: ExpenseCategory;
  @IsString() @MaxLength(300) description!: string;
  @IsString() @MaxLength(200) vendorName!: string;
  @IsString() @MaxLength(15) vendorGstin!: string;
  @IsString() @MaxLength(2) vendorStateCode!: string;
  @IsString() @MaxLength(60) billNumber!: string;
  @Type(() => Number) @IsInt() @Min(1) amountPaise!: number;
  @Type(() => Number) @IsIn(GENERAL_GST_RATES) gstRatePct!: GeneralGstRate;
  @IsBoolean() amountIncludesGst!: boolean;
  @IsIn(EXPENSE_PAYMENT_MODES) paymentMode!: (typeof EXPENSE_PAYMENT_MODES)[number];
  @IsString() @MaxLength(120) paymentReference!: string;
  @IsString() @MaxLength(1000) notes!: string;
}

export class ExpenseListQuery {
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) from?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) to?: string;
  @IsOptional() @IsIn(EXPENSE_CATEGORIES) category?: ExpenseCategory;
}
