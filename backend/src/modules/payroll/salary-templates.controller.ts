import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { SalaryTemplatesService } from './salary-templates.service';
import { CreateSalaryTemplateDto, UpdateSalaryTemplateDto } from './dto/salary-template.dto';
import { CurrentUser, CurrentUserPayload } from '../../common/decorators/current-user.decorator';
import { getTenantCompanyId } from '../../common/utils/tenant-context.util';
import { PayrollStaffGuard } from './payroll-access';

@Controller('payroll/salary-templates')
export class SalaryTemplatesController {
  constructor(private readonly service: SalaryTemplatesService) {}

  @Get()
  list(
    @CurrentUser() user: CurrentUserPayload,
    @Query('companyId') companyId?: string,
  ) {
    const tenantCompanyId = getTenantCompanyId(user, companyId);
    return this.service.list(tenantCompanyId);
  }

  @Get(':id')
  findById(@Param('id') id: string) {
    return this.service.findById(id);
  }

  @Post()
  @UseGuards(PayrollStaffGuard)
  create(@Body() dto: CreateSalaryTemplateDto) {
    return this.service.create(dto);
  }

  @Put(':id')
  @UseGuards(PayrollStaffGuard)
  update(@Param('id') id: string, @Body() dto: UpdateSalaryTemplateDto) {
    return this.service.update(id, dto);
  }

  @Delete(':id')
  @UseGuards(PayrollStaffGuard)
  remove(@Param('id') id: string) {
    return this.service.remove(id);
  }
}
