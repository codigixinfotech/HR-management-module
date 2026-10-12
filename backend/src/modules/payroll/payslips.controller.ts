import { Controller, Get, NotFoundException, Param, Query } from '@nestjs/common';
import { PayslipsService } from './payslips.service';
import { Permissions } from '../../common/decorators/permissions.decorator';
import { CurrentUser, CurrentUserPayload } from '../../common/decorators/current-user.decorator';
import { getTenantBranchId, getTenantCompanyId } from '../../common/utils/tenant-context.util';
import { isPayrollStaff } from './payroll-access';

/**
 * Payroll staff see every payslip of their company, including runs not yet
 * published. Everyone else sees only their own published payslips.
 */
@Controller('payroll/payslips')
export class PayslipsController {
  constructor(private readonly payslipsService: PayslipsService) {}

  @Get()
  @Permissions('payroll.read')
  list(
    @CurrentUser() user: CurrentUserPayload,
    @Query('payrollRunId') payrollRunId?: string,
    @Query('employeeId') employeeId?: string,
    @Query('companyId') queryCompanyId?: string,
    @Query('branchId') branchId?: string,
  ) {
    const tenantCompanyId = getTenantCompanyId(user, queryCompanyId);
    if (isPayrollStaff(user)) {
      const tenantBranchId = getTenantBranchId(user, branchId);
      return this.payslipsService.list(payrollRunId, employeeId, tenantBranchId, tenantCompanyId, true);
    }
    const ownId = user?.employee?.id;
    if (!ownId || (employeeId && employeeId !== ownId)) return [];
    return this.payslipsService.list(payrollRunId, ownId, undefined, tenantCompanyId, false);
  }

  @Get(':id')
  @Permissions('payroll.read')
  async findOne(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string) {
    const staff = isPayrollStaff(user);
    const payslip = await this.payslipsService.findById(id, getTenantCompanyId(user), staff);
    if (!staff && payslip.employeeId !== user?.employee?.id) {
      throw new NotFoundException('Payslip not found');
    }
    return payslip;
  }
}
