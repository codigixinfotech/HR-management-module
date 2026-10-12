import { BadRequestException, Injectable } from '@nestjs/common';
import { PayrollRunStatus, SalaryComponentType } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { PayrollRunsService } from './payroll-runs.service';
import { PayrollSettingsService } from './payroll-settings.service';
import { resolvePtState } from './payroll-settings.defaults';

const FINAL_STATUSES: PayrollRunStatus[] = [PayrollRunStatus.APPROVED, PayrollRunStatus.PAID];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthLabel = (month: number, year: number) => `${MONTH_SHORT[month - 1]} ${year}`;
const r2 = (n: number) => Math.round(n * 100) / 100;

// Lines whose names carry per-employee detail share one register column
const REGISTER_COLUMN_BY_CODE: Record<string, string> = {
  LOP_REVERSAL: 'LOP Reversal',
  LOP_RECOVERY: 'LOP Recovery',
  ARREARS_AUTO: 'Arrears (Salary Revision)',
  REIMBURSEMENT: 'Reimbursements',
  LWF: 'Labour Welfare Fund',
  LEAVE_ENCASHMENT: 'Leave Encashment',
  GRATUITY: 'Gratuity',
  NOTICE_RECOVERY: 'Notice Pay Recovery',
};
const registerColumn = (c: { code: string | null; name: string }) =>
  REGISTER_COLUMN_BY_CODE[(c.code || '').toUpperCase()] ?? c.name;

/** ISO date of a day in the month after (month, year). */
function nextMonthDay(month: number, year: number, day: number) {
  const m = month === 12 ? 1 : month + 1;
  const y = month === 12 ? year + 1 : year;
  return `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Reports and files produced from a calculated payroll run: variance review,
 * salary register, statutory returns / challans and the accounting journal.
 */
@Injectable()
export class PayrollOutputsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly runs: PayrollRunsService,
    private readonly settings: PayrollSettingsService,
  ) {}

  private async payslipsOf(runId: string) {
    return this.prisma.payslip.findMany({
      where: { payrollRunId: runId },
      include: {
        components: true,
        employee: {
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
            panNumber: true,
            uanNumber: true,
            esicNumber: true,
            bankAccountNumber: true,
            bankIfscCode: true,
            gender: true,
            department: { select: { name: true } },
            designation: { select: { title: true } },
            branch: { select: { state: true } },
          },
        },
      },
      orderBy: { employee: { employeeCode: 'asc' } },
    });
  }

  private requireCalculated(run: { status: PayrollRunStatus; _count: { payslips: number } }) {
    if (run.status === PayrollRunStatus.DRAFT || run._count.payslips === 0) {
      throw new BadRequestException('Calculate the payroll run first');
    }
  }

  /** Net pay vs the previous regular month, with joiners, leavers and big changes flagged. */
  async variance(runId: string, tenantCompanyId?: string) {
    const run = await this.runs.findById(runId, tenantCompanyId);
    const settings = await this.settings.get(run.companyId);
    const threshold = settings.processControls.varianceThresholdPercent;

    const prevRun = await this.prisma.payrollRun.findFirst({
      where: {
        companyId: run.companyId,
        runType: 'REGULAR',
        status: { in: FINAL_STATUSES },
        id: { not: run.id },
        OR: [{ year: { lt: run.year } }, { year: run.year, month: { lt: run.month } }],
      },
      orderBy: [{ year: 'desc' }, { month: 'desc' }],
    });
    const prevSlips = prevRun
      ? await this.prisma.payslip.findMany({
          where: { payrollRunId: prevRun.id },
          select: {
            employeeId: true,
            grossEarnings: true,
            netPay: true,
            employee: { select: { employeeCode: true, firstName: true, lastName: true } },
          },
        })
      : [];
    const prevOf = new Map(prevSlips.map((p) => [p.employeeId, p]));

    const rows = run.payslips.map((p) => {
      const prev = prevOf.get(p.employeeId);
      const varianceAmount = prev ? p.netPay - prev.netPay : 0;
      const variancePercentage = prev && prev.netPay > 0 ? r2((varianceAmount / prev.netPay) * 100) : 0;
      const flags: string[] = [];
      if (prevRun && !prev) flags.push('NEW_IN_PAYROLL');
      if (prev && Math.abs(variancePercentage) > threshold) flags.push('VARIANCE');
      if (p.netPay <= 0) flags.push('ZERO_NET');
      if ((p.lopDays || 0) > 0) flags.push('LOP');
      if (p.isHeld) flags.push('HELD');
      return {
        employeeId: p.employeeId,
        employeeCode: p.employee.employeeCode,
        name: `${p.employee.firstName} ${p.employee.lastName}`,
        grossPay: p.grossEarnings,
        netPay: p.netPay,
        previousGross: prev?.grossEarnings ?? null,
        previousNet: prev?.netPay ?? null,
        varianceAmount,
        variancePercentage,
        flags,
      };
    });

    const currentIds = new Set(run.payslips.map((p) => p.employeeId));
    const notInThisRun =
      run.runType === 'REGULAR'
        ? prevSlips
            .filter((p) => !currentIds.has(p.employeeId))
            .map((p) => ({
              employeeId: p.employeeId,
              employeeCode: p.employee.employeeCode,
              name: `${p.employee.firstName} ${p.employee.lastName}`,
              previousNet: p.netPay,
            }))
        : [];

    return {
      runId: run.id,
      comparedWith: prevRun ? { runId: prevRun.id, label: monthLabel(prevRun.month, prevRun.year) } : null,
      thresholdPercent: threshold,
      totals: {
        net: run.payslips.reduce((s, p) => s + p.netPay, 0),
        previousNet: prevSlips.reduce((s, p) => s + p.netPay, 0),
        flagged: rows.filter((r) => r.flags.includes('VARIANCE')).length,
        newInPayroll: rows.filter((r) => r.flags.includes('NEW_IN_PAYROLL')).length,
        notInThisRun: notInThisRun.length,
      },
      rows,
      notInThisRun,
    };
  }

  /** Salary register: one row per employee with every component as a column. */
  async register(runId: string, tenantCompanyId?: string) {
    const run = await this.runs.findById(runId, tenantCompanyId);
    this.requireCalculated(run);
    const slips = await this.payslipsOf(runId);

    const columnsOf = (type: SalaryComponentType) => {
      const names: string[] = [];
      for (const p of slips) {
        for (const c of p.components) {
          if (c.type === type && !names.includes(registerColumn(c))) names.push(registerColumn(c));
        }
      }
      return names;
    };
    const earningColumns = columnsOf(SalaryComponentType.EARNING);
    const deductionColumns = columnsOf(SalaryComponentType.DEDUCTION);

    const rows = slips.map((p) => {
      const amountOf = (type: SalaryComponentType, name: string) =>
        p.components.filter((c) => c.type === type && registerColumn(c) === name).reduce((s, c) => s + c.amount, 0);
      const employerTotal = p.employerEpf + p.employerEps + p.employerEdli + p.employerPfAdmin + p.employerEsi + p.employerLwf;
      return {
        employeeCode: p.employee.employeeCode,
        name: `${p.employee.firstName} ${p.employee.lastName}`,
        department: p.employee.department?.name || '',
        designation: p.employee.designation?.title || '',
        pan: p.employee.panNumber || '',
        uan: p.employee.uanNumber || '',
        bankAccount: p.employee.bankAccountNumber || '',
        ifsc: p.employee.bankIfscCode || '',
        totalDays: p.totalDays,
        paidDays: p.paidDays,
        lopDays: p.lopDays,
        earnings: Object.fromEntries(earningColumns.map((n) => [n, amountOf(SalaryComponentType.EARNING, n)])),
        deductions: Object.fromEntries(deductionColumns.map((n) => [n, amountOf(SalaryComponentType.DEDUCTION, n)])),
        grossEarnings: p.grossEarnings,
        totalDeductions: p.pf + p.esic + p.professionalTax + p.otherDeductions + p.tds,
        netPay: p.netPay,
        employerPf: p.employerEpf + p.employerEps,
        employerEdliAdmin: p.employerEdli + p.employerPfAdmin,
        employerEsi: p.employerEsi,
        employerLwf: p.employerLwf,
        costToCompany: p.grossEarnings + employerTotal,
        taxRegime: p.taxRegime || '',
        onHold: p.isHeld,
      };
    });

    return {
      run: { id: run.id, month: run.month, year: run.year, runType: run.runType, title: run.title, status: run.status },
      earningColumns,
      deductionColumns,
      rows,
    };
  }

  /** PF ECR, ESI contribution file and challan summaries (PF, ESI, PT, TDS, LWF). */
  async statutory(runId: string, tenantCompanyId?: string) {
    const run = await this.runs.findById(runId, tenantCompanyId);
    this.requireCalculated(run);
    const [slips, settings, company] = await Promise.all([
      this.payslipsOf(runId),
      this.settings.get(run.companyId),
      this.prisma.company.findUnique({ where: { id: run.companyId }, select: { name: true, state: true, tan: true } }),
    ]);
    const ceiling = settings.statutory.pf.wageCeiling;

    // PF ECR (EPFO electronic challan cum return), one line per member
    const pfMembers = slips.filter((p) => p.pf > 0);
    const ecrRows = pfMembers.map((p) => ({
      uan: p.employee.uanNumber || '',
      name: `${p.employee.firstName} ${p.employee.lastName}`.toUpperCase(),
      grossWages: Math.round(p.grossEarnings - p.reimbursements),
      epfWages: Math.round(p.pfWage),
      epsWages: Math.round(Math.min(p.pfWage, ceiling)),
      edliWages: Math.round(Math.min(p.pfWage, ceiling)),
      epfContribution: Math.round(p.pf),
      epsContribution: Math.round(p.employerEps),
      epfEpsDifference: Math.round(p.employerEpf),
      ncpDays: Math.round(p.lopDays || 0),
      refundOfAdvances: 0,
    }));
    const ecrText = ecrRows
      .filter((r) => r.uan)
      .map((r) =>
        [r.uan, r.name, r.grossWages, r.epfWages, r.epsWages, r.edliWages, r.epfContribution, r.epsContribution, r.epfEpsDifference, r.ncpDays, r.refundOfAdvances].join('#~#'),
      )
      .join('\n');

    // ESI monthly contribution upload
    const esiMembers = slips.filter((p) => p.esic > 0 || p.employerEsi > 0);
    const esiRows = esiMembers.map((p) => ({
      ipNumber: p.employee.esicNumber || '',
      name: `${p.employee.firstName} ${p.employee.lastName}`,
      daysPaid: Math.round(p.paidDays || 0),
      wages: Math.round(p.esiWage),
      employeeContribution: p.esic,
      employerContribution: p.employerEsi,
      // ESIC reason code 0 = worked; 1 = no wages paid in the month
      reasonCode: (p.paidDays || 0) > 0 ? 0 : 1,
    }));

    // PT by state of work location
    const ptByState = new Map<string, { state: string; employees: number; amount: number }>();
    for (const p of slips.filter((s) => s.professionalTax > 0)) {
      const st = resolvePtState(settings.statutory, p.employee.branch?.state, company?.state);
      const key = st?.code || 'UNKNOWN';
      const row = ptByState.get(key) ?? { state: st?.name || 'Unknown', employees: 0, amount: 0 };
      row.employees += 1;
      row.amount += p.professionalTax;
      ptByState.set(key, row);
    }

    const sum = (pick: (p: (typeof slips)[number]) => number) => slips.reduce((s, p) => s + pick(p), 0);
    const lwfEmployee = slips.reduce(
      (s, p) => s + p.components.filter((c) => (c.code || '').toUpperCase() === 'LWF').reduce((a, c) => a + c.amount, 0),
      0,
    );

    return {
      run: { id: run.id, month: run.month, year: run.year, label: monthLabel(run.month, run.year), runType: run.runType },
      company: { name: company?.name, tan: company?.tan ?? null },
      pf: {
        dueDate: nextMonthDay(run.month, run.year, 15),
        members: pfMembers.length,
        missingUan: ecrRows.filter((r) => !r.uan).map((r) => r.name),
        challan: {
          ac1EmployeeShare: sum((p) => p.pf),
          ac1EmployerShare: sum((p) => p.employerEpf),
          ac2AdminCharges: sum((p) => p.employerPfAdmin),
          ac10Pension: sum((p) => p.employerEps),
          ac21Edli: sum((p) => p.employerEdli),
          total: sum((p) => p.pf + p.employerEpf + p.employerPfAdmin + p.employerEps + p.employerEdli),
        },
        ecrRows,
        ecrText,
      },
      esi: {
        dueDate: nextMonthDay(run.month, run.year, 15),
        members: esiMembers.length,
        missingIpNumber: esiRows.filter((r) => !r.ipNumber).map((r) => r.name),
        totals: {
          employee: sum((p) => p.esic),
          employer: sum((p) => p.employerEsi),
          total: sum((p) => p.esic + p.employerEsi),
        },
        rows: esiRows,
      },
      professionalTax: {
        total: sum((p) => p.professionalTax),
        byState: [...ptByState.values()],
        note: 'PT due dates and return frequency depend on the state and the employer\'s enrolment.',
      },
      tds: {
        section: '192',
        challan: 'ITNS 281',
        // March deductions are due by 30 April; other months by the 7th of the next month
        dueDate: run.month === 3 ? `${run.year}-04-30` : nextMonthDay(run.month, run.year, 7),
        employees: slips.filter((p) => p.tds > 0).length,
        total: sum((p) => p.tds),
      },
      lwf: {
        employee: lwfEmployee,
        employer: sum((p) => p.employerLwf),
        total: lwfEmployee + sum((p) => p.employerLwf),
      },
    };
  }

  /** Double-entry journal for the run, for Tally / ERP import. */
  async journal(runId: string, tenantCompanyId?: string) {
    const run = await this.runs.findById(runId, tenantCompanyId);
    this.requireCalculated(run);
    const slips = await this.payslipsOf(runId);
    const sum = (pick: (p: (typeof slips)[number]) => number) => slips.reduce((s, p) => s + pick(p), 0);
    const codeSum = (codes: string[]) =>
      slips.reduce(
        (s, p) => s + p.components.filter((c) => c.type === SalaryComponentType.DEDUCTION && codes.includes((c.code || '').toUpperCase())).reduce((a, c) => a + c.amount, 0),
        0,
      );

    const reimbursements = sum((p) => p.reimbursements);
    const lwfEmployee = codeSum(['LWF']);
    const loanRecovery = codeSum(['LOAN_EMI', 'LOAN_RECOVERY']);
    const otherRecoveries = sum((p) => p.otherDeductions) - lwfEmployee - loanRecovery;
    const employerPf = sum((p) => p.employerEpf + p.employerEps + p.employerEdli + p.employerPfAdmin);

    const lines = [
      { account: 'Salaries & Wages', debit: sum((p) => p.grossEarnings) - reimbursements, credit: 0 },
      { account: 'Staff Reimbursements', debit: reimbursements, credit: 0 },
      { account: 'Employer Contribution - PF (incl. EDLI & admin)', debit: employerPf, credit: 0 },
      { account: 'Employer Contribution - ESI', debit: sum((p) => p.employerEsi), credit: 0 },
      { account: 'Employer Contribution - LWF', debit: sum((p) => p.employerLwf), credit: 0 },
      { account: 'Salary Payable', debit: 0, credit: sum((p) => p.netPay) },
      { account: 'PF Payable', debit: 0, credit: sum((p) => p.pf) + employerPf },
      { account: 'ESI Payable', debit: 0, credit: sum((p) => p.esic + p.employerEsi) },
      { account: 'Professional Tax Payable', debit: 0, credit: sum((p) => p.professionalTax) },
      { account: 'TDS Payable (Section 192)', debit: 0, credit: sum((p) => p.tds) },
      { account: 'LWF Payable', debit: 0, credit: lwfEmployee + sum((p) => p.employerLwf) },
      { account: 'Employee Loans & Advances', debit: 0, credit: loanRecovery },
      { account: 'Other Recoveries', debit: 0, credit: otherRecoveries },
    ].filter((l) => l.debit > 0 || l.credit > 0);

    const totalDebit = lines.reduce((s, l) => s + l.debit, 0);
    const totalCredit = lines.reduce((s, l) => s + l.credit, 0);
    return {
      run: { id: run.id, month: run.month, year: run.year, label: monthLabel(run.month, run.year), title: run.title },
      narration: `Payroll for ${monthLabel(run.month, run.year)}${run.runType !== 'REGULAR' ? ` (${run.title || run.runType})` : ''}`,
      lines,
      totalDebit,
      totalCredit,
      balanced: Math.abs(totalDebit - totalCredit) < 0.01,
    };
  }
}
