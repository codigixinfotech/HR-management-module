import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { SalaryStructureService } from './salary-structure.service';
import { AssignSalaryComponentDto } from './dto/employee-salary-component.dto';
import { Permissions } from '../../common/decorators/permissions.decorator';
import { CurrentUser, CurrentUserPayload } from '../../common/decorators/current-user.decorator';
import { PayrollStaffGuard, isPayrollStaff } from './payroll-access';

@Controller('payroll/salary-structure')
export class SalaryStructureController {
  constructor(
    private readonly salaryStructureService: SalaryStructureService,
  ) {}

  @Get()
  @Permissions('payroll.read')
  list(@CurrentUser() user: CurrentUserPayload, @Query('employeeId') employeeId: string) {
    // Employees may only read their own salary components
    if (!isPayrollStaff(user) && employeeId !== user?.employee?.id) return [];
    return this.salaryStructureService.list(employeeId);
  }

  @Post()
  @Permissions('payroll.write')
  @UseGuards(PayrollStaffGuard)
  assign(@Body() dto: AssignSalaryComponentDto) {
    return this.salaryStructureService.assign(dto);
  }

  @Delete(':id')
  @Permissions('payroll.write')
  @UseGuards(PayrollStaffGuard)
  remove(@Param('id') id: string) {
    return this.salaryStructureService.remove(id);
  }
}
