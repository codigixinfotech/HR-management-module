import { Injectable, NotFoundException } from '@nestjs/common';
import { EmployeeStatus } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { PayrollSettingsService } from './payroll-settings.service';
import { UpsertTaxDeclarationDto } from './dto/tax-declaration.dto';

const ACTIVE_STATUSES: EmployeeStatus[] = [
  EmployeeStatus.ACTIVE,
  EmployeeStatus.PROBATION,
  EmployeeStatus.ON_LEAVE,
  EmployeeStatus.NOTICE_PERIOD,
];

@Injectable()
export class TaxDeclarationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: PayrollSettingsService,
  ) {}

  /** Every current employee with their declaration for the year (defaults when none). */
  async list(companyId: string, financialYear: string) {
    const [settings, employees, declarations] = await Promise.all([
      this.settings.get(companyId),
      this.prisma.employee.findMany({
        where: { companyId, status: { in: ACTIVE_STATUSES } },
        select: {
          id: true,
          employeeCode: true,
          firstName: true,
          lastName: true,
          panNumber: true,
          department: { select: { name: true } },
        },
        orderBy: { employeeCode: 'asc' },
      }),
      this.prisma.employeeTaxDeclaration.findMany({ where: { companyId, financialYear } }),
    ]);
    const byEmployee = new Map(declarations.map((d) => [d.employeeId, d]));

    return employees.map((e) => {
      const d = byEmployee.get(e.id);
      return {
        employeeId: e.id,
        employeeCode: e.employeeCode,
        name: `${e.firstName} ${e.lastName}`,
        department: e.department?.name || '-',
        panNumber: e.panNumber || null,
        financialYear,
        regime: d?.regime ?? null,
        effectiveRegime: (d?.regime as 'NEW' | 'OLD' | null) ?? settings.taxPolicy.defaultRegime,
        sec80C: d?.sec80C ?? 0,
        sec80D: d?.sec80D ?? 0,
        hraExemption: d?.hraExemption ?? 0,
        homeLoanInterest: d?.homeLoanInterest ?? 0,
        otherDeductions: d?.otherDeductions ?? 0,
        previousEmployerIncome: d?.previousEmployerIncome ?? 0,
        previousEmployerTds: d?.previousEmployerTds ?? 0,
        openingTaxableIncome: d?.openingTaxableIncome ?? 0,
        openingTds: d?.openingTds ?? 0,
        openingPf: d?.openingPf ?? 0,
        openingPt: d?.openingPt ?? 0,
        updatedAt: d?.updatedAt ?? null,
      };
    });
  }

  async upsert(companyId: string, employeeId: string, dto: UpsertTaxDeclarationDto) {
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, companyId },
      select: { id: true },
    });
    if (!employee) throw new NotFoundException('Employee not found in this company');

    const { financialYear, ...fields } = dto;
    const data = Object.fromEntries(
      Object.entries(fields).filter(([, v]) => v !== undefined),
    );
    return this.prisma.employeeTaxDeclaration.upsert({
      where: { employeeId_financialYear: { employeeId, financialYear } },
      create: { companyId, employeeId, financialYear, ...data },
      update: data,
    });
  }
}
