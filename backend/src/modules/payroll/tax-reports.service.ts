import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PayrollRunStatus } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { PayrollSettingsService } from './payroll-settings.service';
import { incomeTaxBreakdown } from './payroll-settings.defaults';

const FINAL_STATUSES = [PayrollRunStatus.APPROVED, PayrollRunStatus.PAID];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Payroll months of a financial year, optionally limited to one quarter (Q1 = Apr-Jun). */
function fyMonths(financialYear: string, quarter?: number): Array<{ month: number; year: number }> {
  const match = /^(\d{4})-(\d{4})$/.exec(financialYear);
  if (!match || Number(match[2]) !== Number(match[1]) + 1) {
    throw new BadRequestException('financialYear must look like 2026-2027');
  }
  const startYear = Number(match[1]);
  const all = Array.from({ length: 12 }, (_, i) => {
    const month = ((3 + i) % 12) + 1;
    return { month, year: month >= 4 ? startYear : startYear + 1 };
  });
  if (quarter === undefined) return all;
  if (![1, 2, 3, 4].includes(quarter)) throw new BadRequestException('quarter must be 1, 2, 3 or 4');
  return all.slice((quarter - 1) * 3, quarter * 3);
}

/**
 * Data for the quarterly TDS return on salaries (Form 24Q) and the annual
 * salary certificate (Form 16 Part B), built from APPROVED / PAID payslips.
 */
@Injectable()
export class TaxReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: PayrollSettingsService,
  ) {}

  private async deductor(companyId: string) {
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: { name: true, tan: true, pan: true, registeredAddress: true, city: true, state: true, pincode: true },
    });
    if (!company) throw new NotFoundException('Company not found');
    return company;
  }

  private finalPayslips(companyId: string, months: Array<{ month: number; year: number }>, employeeId?: string) {
    return this.prisma.payslip.findMany({
      where: {
        ...(employeeId ? { employeeId } : {}),
        payrollRun: { companyId, status: { in: FINAL_STATUSES }, OR: months },
      },
      include: {
        payrollRun: { select: { month: true, year: true, paidAt: true, status: true } },
        employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true, panNumber: true } },
      },
    });
  }

  /** Form 24Q Annexure I: salary paid and TDS deducted per employee per month in the quarter. */
  async form24Q(companyId: string, financialYear: string, quarter: number) {
    const months = fyMonths(financialYear, quarter);
    const [deductor, payslips] = await Promise.all([
      this.deductor(companyId),
      this.finalPayslips(companyId, months),
    ]);

    const entries = payslips
      .map((p) => ({
        employeeId: p.employeeId,
        employeeCode: p.employee.employeeCode,
        name: `${p.employee.firstName} ${p.employee.lastName}`,
        pan: p.employee.panNumber || 'PANNOTAVBL',
        month: p.payrollRun.month,
        year: p.payrollRun.year,
        period: `${MONTH_NAMES[p.payrollRun.month - 1]} ${p.payrollRun.year}`,
        paymentDate: p.payrollRun.paidAt ? p.payrollRun.paidAt.toISOString().slice(0, 10) : null,
        amountPaid: p.grossEarnings - (p.reimbursements || 0),
        tdsDeducted: p.tds || 0,
        taxRegime: p.taxRegime,
        // Section 206AA: a missing PAN means TDS at the higher rate
        higherRateReason: p.employee.panNumber ? null : 'C (no PAN)',
      }))
      .sort((a, b) => a.employeeCode.localeCompare(b.employeeCode) || a.year - b.year || a.month - b.month);

    const byEmployee = new Map<string, { employeeId: string; employeeCode: string; name: string; pan: string; amountPaid: number; tdsDeducted: number }>();
    for (const e of entries) {
      const row = byEmployee.get(e.employeeId) ?? {
        employeeId: e.employeeId, employeeCode: e.employeeCode, name: e.name, pan: e.pan, amountPaid: 0, tdsDeducted: 0,
      };
      row.amountPaid += e.amountPaid;
      row.tdsDeducted += e.tdsDeducted;
      byEmployee.set(e.employeeId, row);
    }

    const unpaidMonths = months.filter(
      (m) => !payslips.some((p) => p.payrollRun.month === m.month && p.payrollRun.year === m.year),
    );

    return {
      deductor,
      financialYear,
      quarter,
      months: months.map((m) => `${MONTH_NAMES[m.month - 1]} ${m.year}`),
      monthsWithoutFinalRun: unpaidMonths.map((m) => `${MONTH_NAMES[m.month - 1]} ${m.year}`),
      totals: {
        employees: byEmployee.size,
        amountPaid: entries.reduce((s, e) => s + e.amountPaid, 0),
        tdsDeducted: entries.reduce((s, e) => s + e.tdsDeducted, 0),
        withoutPan: [...byEmployee.values()].filter((r) => r.pan === 'PANNOTAVBL').length,
      },
      employees: [...byEmployee.values()],
      entries,
    };
  }

  /** Form 16 Part B: the employee's salary and tax computation for the year. */
  async form16(companyId: string, employeeId: string, financialYear: string) {
    const months = fyMonths(financialYear);
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, companyId },
      select: {
        id: true, employeeCode: true, firstName: true, lastName: true, panNumber: true,
        designation: { select: { title: true } },
      },
    });
    if (!employee) throw new NotFoundException('Employee not found in this company');

    const [deductor, settings, payslips, declaration] = await Promise.all([
      this.deductor(companyId),
      this.settings.get(companyId),
      this.finalPayslips(companyId, months, employeeId),
      this.prisma.employeeTaxDeclaration.findUnique({
        where: { employeeId_financialYear: { employeeId, financialYear } },
      }),
    ]);

    const policy = settings.taxPolicy;
    const fyTax =
      settings.taxSlabs[financialYear] ??
      settings.taxSlabs[Object.keys(settings.taxSlabs).sort().pop() as string];
    const lastSlip = [...payslips].sort((a, b) => (a.payrollRun.year - b.payrollRun.year) || (a.payrollRun.month - b.payrollRun.month)).pop();
    const regime = ((declaration?.regime as 'NEW' | 'OLD' | null) ?? (lastSlip?.taxRegime as 'NEW' | 'OLD' | null) ?? policy.defaultRegime) === 'OLD' ? 'OLD' : 'NEW';
    const cfg = regime === 'OLD' ? fyTax.oldRegime : fyTax.newRegime;

    const sum = (pick: (p: (typeof payslips)[number]) => number) => payslips.reduce((s, p) => s + pick(p), 0);
    const salaryThisEmployer = sum((p) => p.grossEarnings - (p.reimbursements || 0)) + (declaration?.openingTaxableIncome || 0);
    const previousEmployerSalary = declaration?.previousEmployerIncome || 0;
    const grossSalary = salaryThisEmployer + previousEmployerSalary;
    const professionalTax = sum((p) => p.professionalTax) + (declaration?.openingPt || 0);
    const employeePf = sum((p) => p.pf) + (declaration?.openingPf || 0);

    const standardDeduction = policy.autoStandardDeduction
      ? regime === 'OLD' ? policy.oldRegimeStdDed ?? cfg.standardDeduction : policy.newRegimeStdDed ?? cfg.standardDeduction
      : 0;
    const hraExemption = regime === 'OLD' ? declaration?.hraExemption || 0 : 0;
    const ptDeduction = regime === 'OLD' ? professionalTax : 0;
    const homeLoanInterest = regime === 'OLD' ? Math.min(200000, declaration?.homeLoanInterest || 0) : 0;
    const chapterVIA =
      regime === 'OLD'
        ? {
            sec80C: Math.min(policy.sec80CLimit, (declaration?.sec80C || 0) + employeePf),
            sec80D: Math.min(policy.sec80DLimit, declaration?.sec80D || 0),
            other: declaration?.otherDeductions || 0,
          }
        : { sec80C: 0, sec80D: 0, other: 0 };
    const chapterVIATotal = chapterVIA.sec80C + chapterVIA.sec80D + chapterVIA.other;

    const incomeChargeable = Math.max(0, grossSalary - hraExemption - standardDeduction - ptDeduction);
    const totalIncome = Math.round(Math.max(0, incomeChargeable - homeLoanInterest - chapterVIATotal) / 10) * 10;
    const tax = incomeTaxBreakdown(totalIncome, cfg, { applyRebate: policy.autoRebate87A, cessRate: policy.cessRate });

    const quarters = [1, 2, 3, 4].map((q) => {
      const qMonths = fyMonths(financialYear, q);
      const inQ = payslips.filter((p) => qMonths.some((m) => m.month === p.payrollRun.month && m.year === p.payrollRun.year));
      return {
        quarter: q,
        amountPaid: inQ.reduce((s, p) => s + p.grossEarnings - (p.reimbursements || 0), 0),
        tdsDeducted: inQ.reduce((s, p) => s + (p.tds || 0), 0),
      };
    });
    const tdsThisEmployer = sum((p) => p.tds || 0) + (declaration?.openingTds || 0);
    const tdsPreviousEmployer = declaration?.previousEmployerTds || 0;

    return {
      deductor,
      financialYear,
      assessmentYear: `${Number(financialYear.slice(0, 4)) + 1}-${Number(financialYear.slice(5)) + 1}`,
      employee: {
        id: employee.id,
        code: employee.employeeCode,
        name: `${employee.firstName} ${employee.lastName}`,
        pan: employee.panNumber || null,
        designation: employee.designation?.title || null,
      },
      regime,
      monthsIncluded: payslips.length,
      partB: {
        salaryThisEmployer,
        previousEmployerSalary,
        grossSalary,
        hraExemption,
        standardDeduction,
        professionalTax: ptDeduction,
        incomeChargeable,
        homeLoanInterest,
        chapterVIA,
        chapterVIATotal,
        totalIncome,
        taxOnTotalIncome: tax.slabTax,
        rebate87A: tax.rebate87A,
        surcharge: tax.surcharge,
        cess: tax.cess,
        taxPayable: tax.total,
        tdsThisEmployer,
        tdsPreviousEmployer,
        balance: tax.total - tdsThisEmployer - tdsPreviousEmployer,
      },
      quarters,
    };
  }
}
