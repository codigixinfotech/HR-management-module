import { IsIn, IsNumber, IsOptional, Matches, Min, ValidateIf } from 'class-validator';

export class UpsertTaxDeclarationDto {
  @Matches(/^\d{4}-\d{4}$/, { message: 'financialYear must look like 2026-2027' })
  financialYear: string;

  /** NEW | OLD, or null to follow the company default */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsIn(['NEW', 'OLD'])
  regime?: 'NEW' | 'OLD' | null;

  @IsOptional() @IsNumber() @Min(0) sec80C?: number;
  @IsOptional() @IsNumber() @Min(0) sec80D?: number;
  @IsOptional() @IsNumber() @Min(0) hraExemption?: number;
  @IsOptional() @IsNumber() @Min(0) homeLoanInterest?: number;
  @IsOptional() @IsNumber() @Min(0) otherDeductions?: number;
  @IsOptional() @IsNumber() @Min(0) previousEmployerIncome?: number;
  @IsOptional() @IsNumber() @Min(0) previousEmployerTds?: number;
  @IsOptional() @IsNumber() @Min(0) openingTaxableIncome?: number;
  @IsOptional() @IsNumber() @Min(0) openingTds?: number;
  @IsOptional() @IsNumber() @Min(0) openingPf?: number;
  @IsOptional() @IsNumber() @Min(0) openingPt?: number;
}
