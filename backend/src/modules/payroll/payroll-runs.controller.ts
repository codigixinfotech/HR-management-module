import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { PayrollRunsService } from './payroll-runs.service';
import { PayrollOutputsService } from './payroll-outputs.service';
import {
  CreatePayrollRunDto,
  ReleaseHoldDto,
  UpdatePayrollRunDto,
  UpdatePayrollRunStatusDto,
  UpsertPayrollRunInputDto,
} from './dto/payroll-run.dto';
import { Permissions } from '../../common/decorators/permissions.decorator';
import { CurrentUser, CurrentUserPayload } from '../../common/decorators/current-user.decorator';
import { getTenantCompanyId } from '../../common/utils/tenant-context.util';
import { PayrollStaffGuard } from './payroll-access';

/** Identity recorded on audit entries and maker-checker stamps. */
const actorOf = (user: CurrentUserPayload) => user?.email || user?.userId;

// Payroll data: payroll staff only (employees use their own payslips)
@UseGuards(PayrollStaffGuard)
@Controller('payroll/runs')
export class PayrollRunsController {
  constructor(
    private readonly payrollRunsService: PayrollRunsService,
    private readonly outputs: PayrollOutputsService,
  ) {}

  @Get()
  @Permissions('payroll.read')
  list(
    @CurrentUser() user: CurrentUserPayload,
    @Query('companyId') companyId?: string,
  ) {
    const tenantCompanyId = getTenantCompanyId(user, companyId);
    return this.payrollRunsService.list(tenantCompanyId);
  }

  @Get(':id')
  @Permissions('payroll.read')
  findOne(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string) {
    return this.payrollRunsService.findById(id, getTenantCompanyId(user));
  }

  @Post()
  @Permissions('payroll.write')
  create(@CurrentUser() user: CurrentUserPayload, @Body() dto: CreatePayrollRunDto) {
    // Non-super-admins are always pinned to their own company
    const companyId = getTenantCompanyId(user, dto.companyId);
    if (!companyId) throw new BadRequestException('companyId is required');
    return this.payrollRunsService.create({ ...dto, companyId }, actorOf(user));
  }

  @Patch(':id')
  @Permissions('payroll.write')
  update(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string, @Body() dto: UpdatePayrollRunDto) {
    return this.payrollRunsService.updateRun(id, dto, getTenantCompanyId(user), actorOf(user));
  }

  @Delete(':id')
  @Permissions('payroll.write')
  remove(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string) {
    return this.payrollRunsService.remove(id, getTenantCompanyId(user), actorOf(user));
  }

  @Post(':id/process')
  @Permissions('payroll.write')
  process(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string) {
    return this.payrollRunsService.process(id, getTenantCompanyId(user), actorOf(user));
  }

  @Patch(':id/status')
  @Permissions('payroll.write')
  updateStatus(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Body() dto: UpdatePayrollRunStatusDto,
  ) {
    return this.payrollRunsService.updateStatus(id, dto, getTenantCompanyId(user), actorOf(user));
  }

  @Post(':id/publish')
  @Permissions('payroll.write')
  publish(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string) {
    return this.payrollRunsService.publishPayslips(id, getTenantCompanyId(user), actorOf(user));
  }

  @Post(':id/payslips/:payslipId/release')
  @Permissions('payroll.write')
  releaseHold(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Param('payslipId') payslipId: string,
    @Body() dto: ReleaseHoldDto,
  ) {
    return this.payrollRunsService.releaseHold(id, payslipId, dto.reason, getTenantCompanyId(user), actorOf(user));
  }

  @Get(':id/audit')
  @Permissions('payroll.read')
  audit(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string) {
    return this.payrollRunsService.getAudit(id, getTenantCompanyId(user));
  }

  @Get(':id/pre-run-checklist')
  @Permissions('payroll.read')
  getDiagnostics(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string) {
    return this.payrollRunsService.getDiagnostics(id, getTenantCompanyId(user));
  }

  @Get(':id/attendance-lop')
  @Permissions('payroll.read')
  getAttendanceLop(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string) {
    return this.payrollRunsService.getAttendanceLop(id, getTenantCompanyId(user));
  }

  @Get(':id/variable-inputs')
  @Permissions('payroll.read')
  getVariableInputs(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string) {
    return this.payrollRunsService.getVariableInputs(id, getTenantCompanyId(user));
  }

  @Put(':id/inputs/:employeeId')
  @Permissions('payroll.write')
  upsertInput(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Param('employeeId') employeeId: string,
    @Body() dto: UpsertPayrollRunInputDto,
  ) {
    return this.payrollRunsService.upsertInput(id, employeeId, dto, getTenantCompanyId(user), actorOf(user));
  }

  @Get(':id/bank-transfer')
  @Permissions('payroll.read')
  getBankTransfer(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string) {
    return this.payrollRunsService.getBankTransfer(id, getTenantCompanyId(user));
  }

  @Get(':id/fnf-records')
  @Permissions('payroll.read')
  getFnfRecords(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string) {
    return this.payrollRunsService.getFnfRecords(id, getTenantCompanyId(user));
  }

  @Get(':id/variance')
  @Permissions('payroll.read')
  variance(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string) {
    return this.outputs.variance(id, getTenantCompanyId(user));
  }

  @Get(':id/register')
  @Permissions('payroll.read')
  register(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string) {
    return this.outputs.register(id, getTenantCompanyId(user));
  }

  @Get(':id/statutory')
  @Permissions('payroll.read')
  statutory(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string) {
    return this.outputs.statutory(id, getTenantCompanyId(user));
  }

  @Get(':id/journal')
  @Permissions('payroll.read')
  journal(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string) {
    return this.outputs.journal(id, getTenantCompanyId(user));
  }
}
