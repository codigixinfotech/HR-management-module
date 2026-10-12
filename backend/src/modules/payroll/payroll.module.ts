import { Module } from '@nestjs/common';
import { SalaryComponentsController } from './salary-components.controller';
import { SalaryComponentsService } from './salary-components.service';
import { SalaryStructureController } from './salary-structure.controller';
import { SalaryStructureService } from './salary-structure.service';
import { SalaryTemplatesController } from './salary-templates.controller';
import { SalaryTemplatesService } from './salary-templates.service';
import { SalaryAssignmentsController } from './salary-assignments.controller';
import { SalaryAssignmentsService } from './salary-assignments.service';
import { PayrollRunsController } from './payroll-runs.controller';
import { PayrollRunsService } from './payroll-runs.service';
import { PayslipsController } from './payslips.controller';
import { PayslipsService } from './payslips.service';
import { PayrollSettingsController } from './payroll-settings.controller';
import { PayrollSettingsService } from './payroll-settings.service';
import { TaxDeclarationsController } from './tax-declarations.controller';
import { TaxDeclarationsService } from './tax-declarations.service';
import { TaxReportsController } from './tax-reports.controller';
import { TaxReportsService } from './tax-reports.service';
import { PayrollAuditService } from './payroll-audit.service';
import { PayrollOutputsService } from './payroll-outputs.service';

@Module({
  controllers: [
    SalaryComponentsController,
    SalaryStructureController,
    SalaryTemplatesController,
    SalaryAssignmentsController,
    PayrollRunsController,
    PayslipsController,
    PayrollSettingsController,
    TaxDeclarationsController,
    TaxReportsController,
  ],
  providers: [
    SalaryComponentsService,
    SalaryStructureService,
    SalaryTemplatesService,
    SalaryAssignmentsService,
    PayrollRunsService,
    PayslipsService,
    PayrollSettingsService,
    TaxDeclarationsService,
    TaxReportsService,
    PayrollAuditService,
    PayrollOutputsService,
  ],
  exports: [
    SalaryComponentsService,
    SalaryStructureService,
    SalaryTemplatesService,
    SalaryAssignmentsService,
    PayrollRunsService,
    PayslipsService,
    PayrollSettingsService,
  ],
})
export class PayrollModule {}
