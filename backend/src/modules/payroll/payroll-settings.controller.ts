import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { PayrollSettingsService } from './payroll-settings.service';
import { Permissions } from '../../common/decorators/permissions.decorator';
import { CurrentUser, CurrentUserPayload } from '../../common/decorators/current-user.decorator';
import { getTenantCompanyId } from '../../common/utils/tenant-context.util';
import { PayrollStaffGuard } from './payroll-access';

// Payroll data: payroll staff only (employees use their own payslips)
@UseGuards(PayrollStaffGuard)
@Controller('payroll/settings')
export class PayrollSettingsController {
  constructor(private readonly service: PayrollSettingsService) {}

  private companyOf(user: CurrentUserPayload, companyId?: string) {
    const tenantCompanyId = getTenantCompanyId(user, companyId);
    if (!tenantCompanyId) throw new BadRequestException('companyId is required');
    return tenantCompanyId;
  }

  @Get()
  @Permissions('payroll.read')
  get(@CurrentUser() user: CurrentUserPayload, @Query('companyId') companyId?: string) {
    return this.service.get(this.companyOf(user, companyId));
  }

  @Get('defaults')
  @Permissions('payroll.read')
  defaults() {
    return this.service.getDefaults();
  }

  @Put()
  @Permissions('payroll.write')
  update(
    @CurrentUser() user: CurrentUserPayload,
    @Body() body: Record<string, unknown>,
    @Query('companyId') companyId?: string,
  ) {
    return this.service.update(
      this.companyOf(user, companyId),
      {
        statutory: body.statutory,
        taxPolicy: body.taxPolicy,
        taxSlabs: body.taxSlabs,
        salaryCycle: body.salaryCycle,
        processControls: body.processControls,
      },
      user?.email || user?.userId,
    );
  }

  @Delete()
  @Permissions('payroll.write')
  reset(
    @CurrentUser() user: CurrentUserPayload,
    @Query('companyId') companyId?: string,
    @Query('section') section?: 'statutory' | 'taxPolicy' | 'taxSlabs' | 'salaryCycle' | 'processControls',
  ) {
    return this.service.reset(this.companyOf(user, companyId), section);
  }
}
