import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { SalaryAssignmentsService } from './salary-assignments.service';
import { CreateSalaryAssignmentDto, UpdateSalaryAssignmentDto } from './dto/salary-assignment.dto';
import { CurrentUser, CurrentUserPayload } from '../../common/decorators/current-user.decorator';
import { getTenantCompanyId } from '../../common/utils/tenant-context.util';
import { PayrollStaffGuard, isPayrollStaff } from './payroll-access';

@Controller('payroll/salary-assignments')
export class SalaryAssignmentsController {
  constructor(private readonly service: SalaryAssignmentsService) {}

  /** Payroll staff see their company; everyone else only their own salary. */
  @Get()
  list(
    @CurrentUser() user: CurrentUserPayload,
    @Query('companyId') companyId?: string,
    @Query('employeeId') employeeId?: string,
    @Query('status') status?: string,
  ) {
    if (isPayrollStaff(user)) {
      return this.service.list(getTenantCompanyId(user, companyId) || undefined, employeeId, status);
    }
    const ownId = user?.employee?.id;
    if (!ownId || (employeeId && employeeId !== ownId)) return [];
    return this.service.list(user.companyId || undefined, ownId, status);
  }

  @Get('revisions')
  @UseGuards(PayrollStaffGuard)
  listRevisions(@CurrentUser() user: CurrentUserPayload, @Query('companyId') companyId?: string) {
    return this.service.listRevisions(getTenantCompanyId(user, companyId) || undefined);
  }

  @Get(':id')
  async findById(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string) {
    const assignment = await this.service.findById(id);
    const tenantCompanyId = getTenantCompanyId(user);
    const allowed = isPayrollStaff(user)
      ? !tenantCompanyId || assignment.companyId === tenantCompanyId
      : assignment.employeeId === user?.employee?.id;
    if (!allowed) throw new NotFoundException('Salary assignment not found');
    return assignment;
  }

  @Post()
  @UseGuards(PayrollStaffGuard)
  assign(@CurrentUser() user: CurrentUserPayload, @Body() dto: CreateSalaryAssignmentDto) {
    const tenantCompanyId = getTenantCompanyId(user, dto.companyId);
    if (!tenantCompanyId) throw new BadRequestException('companyId is required');
    if (dto.companyId && dto.companyId !== tenantCompanyId) {
      throw new ForbiddenException('Cannot assign salaries in another company');
    }
    return this.service.assign({ ...dto, companyId: tenantCompanyId });
  }

  @Put(':id')
  @UseGuards(PayrollStaffGuard)
  async update(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string, @Body() dto: UpdateSalaryAssignmentDto) {
    await this.assertSameCompany(user, id);
    return this.service.update(id, dto);
  }

  @Delete(':id')
  @UseGuards(PayrollStaffGuard)
  async remove(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string) {
    await this.assertSameCompany(user, id);
    return this.service.remove(id);
  }

  private async assertSameCompany(user: CurrentUserPayload, id: string) {
    const assignment = await this.service.findById(id);
    const tenantCompanyId = getTenantCompanyId(user);
    if (tenantCompanyId && assignment.companyId !== tenantCompanyId) {
      throw new NotFoundException('Salary assignment not found');
    }
  }
}
