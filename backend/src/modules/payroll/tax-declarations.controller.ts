import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { TaxDeclarationsService } from './tax-declarations.service';
import { UpsertTaxDeclarationDto } from './dto/tax-declaration.dto';
import { Permissions } from '../../common/decorators/permissions.decorator';
import { CurrentUser, CurrentUserPayload } from '../../common/decorators/current-user.decorator';
import { getTenantCompanyId } from '../../common/utils/tenant-context.util';
import { PayrollStaffGuard } from './payroll-access';

// Payroll data: payroll staff only (employees use their own payslips)
@UseGuards(PayrollStaffGuard)
@Controller('payroll/tax-declarations')
export class TaxDeclarationsController {
  constructor(private readonly service: TaxDeclarationsService) {}

  private companyOf(user: CurrentUserPayload, companyId?: string) {
    const tenantCompanyId = getTenantCompanyId(user, companyId);
    if (!tenantCompanyId) throw new BadRequestException('companyId is required');
    return tenantCompanyId;
  }

  @Get()
  @Permissions('payroll.read')
  list(
    @CurrentUser() user: CurrentUserPayload,
    @Query('financialYear') financialYear: string,
    @Query('companyId') companyId?: string,
  ) {
    if (!/^\d{4}-\d{4}$/.test(financialYear || '')) {
      throw new BadRequestException('financialYear must look like 2026-2027');
    }
    return this.service.list(this.companyOf(user, companyId), financialYear);
  }

  @Put(':employeeId')
  @Permissions('payroll.write')
  upsert(
    @CurrentUser() user: CurrentUserPayload,
    @Param('employeeId') employeeId: string,
    @Body() dto: UpsertTaxDeclarationDto,
    @Query('companyId') companyId?: string,
  ) {
    return this.service.upsert(this.companyOf(user, companyId), employeeId, dto);
  }
}
