import { PayrollRunStatus } from '@prisma/client';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

export class CreatePayrollRunDto {
  @IsString()
  companyId: string;

  @IsInt()
  @Min(1)
  @Max(12)
  month: number;

  @IsInt()
  @Min(2000)
  year: number;

  /** REGULAR (default), OFF_CYCLE (bonus / arrears / corrections) or FNF (full & final) */
  @IsOptional()
  @IsIn(['REGULAR', 'OFF_CYCLE', 'FNF'])
  runType?: 'REGULAR' | 'OFF_CYCLE' | 'FNF';

  @IsOptional()
  @IsString()
  @MaxLength(191)
  title?: string;
}

export class UpdatePayrollRunDto {
  @IsString()
  @MaxLength(191)
  title: string;
}

export class UpdatePayrollRunStatusDto {
  @IsEnum(PayrollRunStatus)
  status: PayrollRunStatus;

  /** Required when reverting a run to an earlier status */
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}

export class ReleaseHoldDto {
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}

/**
 * Partial update of one employee's inputs for a payroll run.
 * Send null for an override to go back to the value derived from attendance / overtime.
 */
export class UpsertPayrollRunInputDto {
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsNumber()
  @Min(0)
  @Max(31)
  lopDaysOverride?: number | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsNumber()
  @Min(0)
  overtimeAmountOverride?: number | null;

  @IsOptional() @IsNumber() @Min(0) performanceBonus?: number;
  @IsOptional() @IsNumber() @Min(0) salesIncentive?: number;
  @IsOptional() @IsNumber() @Min(0) revisionArrears?: number;
  @IsOptional() @IsNumber() @Min(0) oneTimeEarnings?: number;
  @IsOptional() @IsNumber() @Min(0) oneTimeDeductions?: number;
  @IsOptional() @IsNumber() @Min(0) loanEmiDeduction?: number;

  @IsOptional()
  @IsBoolean()
  isHeld?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(191)
  holdReason?: string | null;
}
