import {
  BadRequestException,
  Controller,
  Get,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import { TaxReportsService } from './tax-reports.service';
import { Permissions } from '../../common/decorators/permissions.decorator';
import { CurrentUser, CurrentUserPayload } from '../../common/decorators/current-user.decorator';
import { getTenantCompanyId } from '../../common/utils/tenant-context.util';
import { PayrollStaffGuard } from './payroll-access';

// Payroll data: payroll staff only (employees use their own payslips)
@UseGuards(PayrollStaffGuard)
@Controller('payroll/tax-reports')
export class TaxReportsController {
  constructor(private readonly service: TaxReportsService) {}

  private companyOf(user: CurrentUserPayload, companyId?: string) {
    const tenantCompanyId = getTenantCompanyId(user, companyId);
    if (!tenantCompanyId) throw new BadRequestException('companyId is required');
    return tenantCompanyId;
  }

  @Get('24q')
  @Permissions('payroll.read')
  form24Q(
    @CurrentUser() user: CurrentUserPayload,
    @Query('financialYear') financialYear: string,
    @Query('quarter') quarter: string,
    @Query('companyId') companyId?: string,
  ) {
    return this.service.form24Q(this.companyOf(user, companyId), financialYear, Number(quarter));
  }

  @Get('form16/:employeeId')
  @Permissions('payroll.read')
  form16(
    @CurrentUser() user: CurrentUserPayload,
    @Param('employeeId') employeeId: string,
    @Query('financialYear') financialYear: string,
    @Query('companyId') companyId?: string,
  ) {
    return this.service.form16(this.companyOf(user, companyId), employeeId, financialYear);
  }
}
