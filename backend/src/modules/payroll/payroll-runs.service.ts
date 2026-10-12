import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  EmployeeStatus,
  PayrollRun,
  PayrollRunStatus,
  Prisma,
  SalaryComponentType,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { PayrollSettingsService } from './payroll-settings.service';
import { PayrollAuditService } from './payroll-audit.service';
import {
  PayrollSettingsDocument,
  computeAnnualIncomeTax,
  financialYearOf,
  periodDatesFor,
  professionalTaxFor,
  remainingFyMonths,
  lwfFor,
  parseWeeklyOffDays,
  resolvePtState,
  roundTds,
} from './payroll-settings.defaults';
import {
  CreatePayrollRunDto,
  UpdatePayrollRunDto,
  UpdatePayrollRunStatusDto,
  UpsertPayrollRunInputDto,
} from './dto/payroll-run.dto';

// Payslip components carrying this prefix in sourceRef pay out an expense claim,
// which guarantees each claim is paid in exactly one payroll run.
const EXPENSE_CLAIM_REF = 'EXPENSE_CLAIM:';

// Employees in these statuses are on payroll for the whole period (subject to
// their joining date / last working day).
const ON_PAYROLL_STATUSES: EmployeeStatus[] = [
  EmployeeStatus.ACTIVE,
  EmployeeStatus.PROBATION,
  EmployeeStatus.ON_LEAVE,
  EmployeeStatus.NOTICE_PERIOD,
];
const IGNORED_EXIT_STATUSES = ['WITHDRAWN', 'CANCELLED'];

export const RUN_TYPES = { REGULAR: 'REGULAR', OFF_CYCLE: 'OFF_CYCLE', FNF: 'FNF' } as const;
type RunType = (typeof RUN_TYPES)[keyof typeof RUN_TYPES];
const FINAL_STATUSES: PayrollRunStatus[] = [PayrollRunStatus.APPROVED, PayrollRunStatus.PAID];
const STATUS_ORDER: Record<PayrollRunStatus, number> = {
  [PayrollRunStatus.DRAFT]: 0,
  [PayrollRunStatus.PROCESSED]: 1,
  [PayrollRunStatus.APPROVED]: 2,
  [PayrollRunStatus.PAID]: 3,
};

// sourceRef prefixes that make one-time settlements idempotent across runs
const LOP_ADJ_REF = 'LOP_ADJ:'; // + previous run id
const ARREARS_REF = 'ARREARS:'; // + assignment id + ':' + paid run id
const FNF_REF = 'FNF:'; // + employee exit id

// Section 10(10) / 10(10AA) exemptions for non-government employees
const FNF_GRATUITY_EXEMPTION = 2000000;
const FNF_LEAVE_ENCASHMENT_EXEMPTION = 2500000;

// Earning codes that are not part of the fixed monthly salary
const VARIABLE_EARNING_CODES = new Set([
  'OVERTIME', 'BONUS', 'INCENTIVE', 'ARREARS', 'ARREARS_AUTO', 'ONE_TIME_EARNING',
  'REIMBURSEMENT', 'LOP_REVERSAL', 'LEAVE_ENCASHMENT', 'GRATUITY',
]);

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthLabel = (month: number, year: number) => `${MONTH_SHORT[month - 1]} ${year}`;

function defaultRunTitle(runType: RunType, month: number, year: number, sequence: number): string {
  const label = monthLabel(month, year);
  if (runType === RUN_TYPES.OFF_CYCLE) return `Off-cycle Payroll #${sequence} - ${label}`;
  if (runType === RUN_TYPES.FNF) return `Full & Final Settlement #${sequence} - ${label}`;
  return `Regular Monthly Payroll - ${label}`;
}

interface LopAdjustment {
  /** Positive: LOP reduced since payment (pay back); negative: LOP increased (recover) */
  days: number;
  amount: number;
  prevRunId: string;
  prevLabel: string;
}

interface ArrearsLine {
  name: string;
  amount: number;
  basicAmount: number;
  sourceRef: string;
}

// Allowed manual status changes. DRAFT -> PROCESSED only happens through process().
// Backward moves are reverts (e.g. checker rejects a run); PAID is terminal.
const STATUS_TRANSITIONS: Record<PayrollRunStatus, PayrollRunStatus[]> = {
  [PayrollRunStatus.DRAFT]: [],
  [PayrollRunStatus.PROCESSED]: [PayrollRunStatus.APPROVED, PayrollRunStatus.DRAFT],
  [PayrollRunStatus.APPROVED]: [PayrollRunStatus.PAID, PayrollRunStatus.PROCESSED, PayrollRunStatus.DRAFT],
  [PayrollRunStatus.PAID]: [],
};

type StatutoryHead = 'PF' | 'ESI' | 'PT';

// Classifies an employee-side statutory deduction by component code. Codes are
// matched exactly so that e.g. "Resignation Recovery" is never treated as ESI.
const STATUTORY_CODES: Record<StatutoryHead, string[]> = {
  PF: ['PF', 'PF_EE', 'EPF', 'EPF_EE', 'PROVIDENT_FUND'],
  ESI: ['ESI', 'ESI_EE', 'ESIC', 'ESIC_EE'],
  PT: ['PT', 'PROF_TAX', 'PROFESSIONAL_TAX'],
};

function statutoryHeadOf(code?: string | null): StatutoryHead | null {
  const normalized = (code || '').trim().toUpperCase();
  if (!normalized) return null;
  for (const head of Object.keys(STATUTORY_CODES) as StatutoryHead[]) {
    if (STATUTORY_CODES[head].includes(normalized)) return head;
  }
  return null;
}

/** UTC calendar-day key, consistent with how the rest of the app formats dates. */
const dayKey = (d: Date) => d.toISOString().slice(0, 10);
const round2 = (n: number) => Math.round(n * 100) / 100;
const sumAmounts = (lines: Array<{ amount: number }>) =>
  lines.reduce((s, l) => s + l.amount, 0);

function dayKeysBetween(fromKey: string, toKey: string): string[] {
  const keys: string[] = [];
  const cursor = new Date(`${fromKey}T00:00:00.000Z`);
  const end = new Date(`${toKey}T00:00:00.000Z`);
  while (cursor <= end) {
    keys.push(dayKey(cursor));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return keys;
}

interface PayrollPeriod {
  startDate: Date;
  endDate: Date;
  startKey: string;
  endKey: string;
  totalDays: number;
}

interface PopulationMember {
  employeeId: string;
  employeeCode: string;
  name: string;
  department: string;
  employedKeys: string[];
  /** Last working day when the employee leaves (key), else null */
  exitKey: string | null;
}

interface EmployeePeriodInputs {
  employeeId: string;
  totalDays: number;
  employedDays: number;
  presentDays: number;
  paidLeaves: number;
  absentDays: number;
  unpaidLeaveDays: number;
  weeklyOffs: number;
  /** Employed days that are not weekly offs or holidays */
  workingDays: number;
  /** Working days with no attendance record and no approved leave */
  unmarkedDays: number;
  /** True when the employee has at least one attendance record in the period */
  attendanceTracked: boolean;
  holidays: number;
  lopAutoDays: number;
  lopDays: number;
  isLopOverridden: boolean;
  paidDays: number;
  proRataFactor: number;
  overtimeHours: number;
  overtimeAutoAmount: number;
  overtimeAmount: number;
  isOvertimeOverridden: boolean;
  performanceBonus: number;
  salesIncentive: number;
  revisionArrears: number;
  oneTimeEarnings: number;
  oneTimeDeductions: number;
  loanEmiDeduction: number;
  reimbursementClaims: Array<{ id: string; claimCode: string; title: string; amount: number }>;
  reimbursementPayout: number;
  isHeld: boolean;
  holdReason: string | null;
}

type PayLine = {
  code?: string;
  name: string;
  type: SalaryComponentType;
  amount: number;
  salaryComponentId?: string;
  sourceRef?: string;
};

@Injectable()
export class PayrollRunsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: PayrollSettingsService,
    private readonly audit: PayrollAuditService,
  ) {}

  list(companyId?: string) {
    return this.prisma.payrollRun.findMany({
      where: companyId ? { companyId } : undefined,
      orderBy: [{ year: 'desc' }, { month: 'desc' }, { runType: 'desc' }, { sequence: 'desc' }],
      include: {
        _count: { select: { payslips: true } },
        payslips: {
          select: {
            id: true,
            grossEarnings: true,
            pf: true,
            esic: true,
            professionalTax: true,
            otherDeductions: true,
            netPay: true,
            tds: true,
            isHeld: true,
            employerEpf: true,
            employerEps: true,
            employerEdli: true,
            employerPfAdmin: true,
            employerEsi: true,
            employerLwf: true,
          },
        },
      },
    });
  }

  /**
   * tenantCompanyId: when non-empty, the run must belong to that company.
   * An empty value (super admin) means no restriction.
   */
  async findById(id: string, tenantCompanyId?: string) {
    const run = await this.prisma.payrollRun.findUnique({
      where: { id },
      include: {
        _count: { select: { payslips: true } },
        payslips: {
          include: {
            employee: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                employeeCode: true,
                department: { select: { id: true, name: true } },
                designation: { select: { id: true, title: true } },
                panNumber: true,
                bankAccountNumber: true,
              },
            },
            components: true,
          },
        },
      },
    });
    if (!run || (tenantCompanyId && run.companyId !== tenantCompanyId)) {
      throw new NotFoundException('Payroll run not found');
    }
    return run;
  }

  async create(dto: CreatePayrollRunDto, actor?: string) {
    const runType = (dto.runType || RUN_TYPES.REGULAR) as RunType;
    const include = { _count: { select: { payslips: true } } } as const;

    if (runType === RUN_TYPES.REGULAR) {
      const existing = await this.prisma.payrollRun.findFirst({
        where: { companyId: dto.companyId, month: dto.month, year: dto.year, runType },
        include,
      });
      if (existing) return existing;

      // Once a later month is final, an earlier month can only be corrected off-cycle
      const settings = await this.settings.get(dto.companyId);
      if (settings.processControls.enforceSequence) {
        const laterFinal = await this.prisma.payrollRun.findFirst({
          where: {
            companyId: dto.companyId,
            runType: RUN_TYPES.REGULAR,
            status: { in: FINAL_STATUSES },
            OR: [{ year: { gt: dto.year } }, { year: dto.year, month: { gt: dto.month } }],
          },
          orderBy: [{ year: 'desc' }, { month: 'desc' }],
        });
        if (laterFinal) {
          throw new BadRequestException(
            `${monthLabel(laterFinal.month, laterFinal.year)} payroll is already ${laterFinal.status}. A regular run cannot be added for an earlier month; use an off-cycle run for corrections.`,
          );
        }
      }
    }

    // Off-cycle and FNF runs: as many as needed in a month
    const last = await this.prisma.payrollRun.findFirst({
      where: { companyId: dto.companyId, month: dto.month, year: dto.year, runType },
      orderBy: { sequence: 'desc' },
    });
    const sequence = runType === RUN_TYPES.REGULAR ? 1 : (last?.sequence ?? 0) + 1;
    const created = await this.prisma.payrollRun.create({
      data: {
        companyId: dto.companyId,
        month: dto.month,
        year: dto.year,
        runType,
        sequence,
        title: dto.title?.trim() || defaultRunTitle(runType, dto.month, dto.year, sequence),
      },
      include,
    });
    await this.audit.log(created, 'CREATED', { actor, toStatus: created.status, details: { runType, sequence } });
    return created;
  }

  /** Renames a run; type, month and year are fixed once created. */
  async updateRun(id: string, dto: UpdatePayrollRunDto, tenantCompanyId?: string, actor?: string) {
    const run = await this.findById(id, tenantCompanyId);
    const title = dto.title.trim();
    if (!title) throw new BadRequestException('Title cannot be empty');
    const updated = await this.prisma.payrollRun.update({ where: { id }, data: { title } });
    await this.audit.log(run, 'EDITED', { actor, details: { from: run.title, to: title } });
    return updated;
  }

  async updateStatus(
    id: string,
    dto: UpdatePayrollRunStatusDto,
    tenantCompanyId?: string,
    actor?: string,
  ) {
    const run = await this.findById(id, tenantCompanyId);
    if (run.status === dto.status) return run;

    if (!STATUS_TRANSITIONS[run.status].includes(dto.status)) {
      throw new BadRequestException(
        dto.status === PayrollRunStatus.PROCESSED && run.status === PayrollRunStatus.DRAFT
          ? 'Run the payroll calculation to move a DRAFT run to PROCESSED'
          : `Cannot change payroll run status from ${run.status} to ${dto.status}`,
      );
    }
    const isRevert = STATUS_ORDER[dto.status] < STATUS_ORDER[run.status];
    const reason = dto.reason?.trim() || null;
    if (isRevert && (!reason || reason.length < 5)) {
      throw new BadRequestException('Give a reason (at least 5 characters) for reverting a payroll run');
    }
    if (dto.status === PayrollRunStatus.APPROVED) {
      if (run._count.payslips === 0) {
        throw new BadRequestException('Cannot approve a payroll run with no payslips');
      }
      const settings = await this.settings.get(run.companyId);
      // Maker-checker: the person who calculated the run cannot approve it
      if (
        settings.processControls.requireDifferentApprover &&
        actor &&
        run.calculatedBy &&
        actor.toLowerCase() === run.calculatedBy.toLowerCase()
      ) {
        throw new BadRequestException(
          `Maker-checker: ${run.calculatedBy} calculated this run, so a different person must approve it`,
        );
      }
    }

    const data: Prisma.PayrollRunUncheckedUpdateInput = { status: dto.status };
    if (dto.status === PayrollRunStatus.APPROVED) {
      data.approvedAt = new Date();
      data.approvedBy = actor ?? null;
    }
    if (dto.status === PayrollRunStatus.PAID) {
      data.paidAt = new Date();
      data.paidBy = actor ?? null;
      const settings = await this.settings.get(run.companyId);
      if (settings.processControls.autoPublishOnPaid && !run.payslipsPublishedAt) {
        data.payslipsPublishedAt = new Date();
        data.payslipsPublishedBy = actor ?? null;
      }
    }
    // Reverting clears the approval and publication so the run is checked again
    if (dto.status === PayrollRunStatus.PROCESSED || dto.status === PayrollRunStatus.DRAFT) {
      data.approvedAt = null;
      data.approvedBy = null;
      data.payslipsPublishedAt = null;
      data.payslipsPublishedBy = null;
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.status === PayrollRunStatus.PAID) {
        // Paying the run settles the expense claims it carried (held salaries excluded)
        const refs = await tx.payslipComponent.findMany({
          where: {
            sourceRef: { startsWith: EXPENSE_CLAIM_REF },
            payslip: { payrollRunId: id, isHeld: false },
          },
          select: { sourceRef: true },
        });
        const claimIds = refs.map((r) => (r.sourceRef || '').slice(EXPENSE_CLAIM_REF.length)).filter(Boolean);
        if (claimIds.length > 0) {
          await tx.expenseClaim.updateMany({
            where: { id: { in: claimIds }, status: 'APPROVED' },
            data: { status: 'REIMBURSED' },
          });
        }
        // A paid F&F run completes the settlements it carried
        if (run.runType === RUN_TYPES.FNF) {
          const fnfRefs = await tx.payslipComponent.findMany({
            where: { sourceRef: { startsWith: FNF_REF }, payslip: { payrollRunId: id, isHeld: false } },
            select: { sourceRef: true },
          });
          const exitIds = [...new Set(fnfRefs.map((r) => (r.sourceRef || '').slice(FNF_REF.length)).filter(Boolean))];
          if (exitIds.length > 0) {
            await tx.exitFnfSettlement.updateMany({ where: { exitId: { in: exitIds } }, data: { status: 'DISBURSED' } });
            await tx.employeeExit.updateMany({ where: { id: { in: exitIds } }, data: { fnfStatus: 'COMPLETED' } });
          }
        }
      }
      return tx.payrollRun.update({ where: { id }, data });
    });

    await this.audit.log(run, 'STATUS_CHANGED', {
      actor,
      fromStatus: run.status,
      toStatus: dto.status,
      reason,
    });
    return updated;
  }

  /** Makes the run's payslips visible to employees. */
  async publishPayslips(id: string, tenantCompanyId?: string, actor?: string) {
    const run = await this.findById(id, tenantCompanyId);
    if (run.status !== PayrollRunStatus.APPROVED && run.status !== PayrollRunStatus.PAID) {
      throw new BadRequestException('Payslips can be published once the payroll run is APPROVED');
    }
    if (run.payslipsPublishedAt) return run;
    const updated = await this.prisma.payrollRun.update({
      where: { id },
      data: { payslipsPublishedAt: new Date(), payslipsPublishedBy: actor ?? null },
    });
    await this.audit.log(run, 'PUBLISHED', { actor, details: { payslips: run._count.payslips } });
    return updated;
  }

  /**
   * Releases a held salary on an approved or paid run so it can be paid
   * (it appears in the bank transfer file marked as a released hold).
   */
  async releaseHold(id: string, payslipId: string, reason: string | undefined, tenantCompanyId?: string, actor?: string) {
    const run = await this.findById(id, tenantCompanyId);
    if (run.status !== PayrollRunStatus.APPROVED && run.status !== PayrollRunStatus.PAID) {
      throw new BadRequestException('Held salaries are released after the run is APPROVED; before that, remove the hold in the run inputs');
    }
    const payslip = run.payslips.find((p) => p.id === payslipId);
    if (!payslip) throw new NotFoundException('Payslip not found in this run');
    if (!payslip.isHeld) throw new BadRequestException('This salary is not on hold');

    const updated = await this.prisma.$transaction(async (tx) => {
      const slip = await tx.payslip.update({
        where: { id: payslipId },
        data: { isHeld: false, holdReleasedAt: new Date(), holdReleasedBy: actor ?? null },
      });
      // Claims carried on a held payslip are settled once it is released on a paid run
      if (run.status === PayrollRunStatus.PAID) {
        const refs = await tx.payslipComponent.findMany({
          where: { payslipId, sourceRef: { startsWith: EXPENSE_CLAIM_REF } },
          select: { sourceRef: true },
        });
        const claimIds = refs.map((r) => (r.sourceRef || '').slice(EXPENSE_CLAIM_REF.length)).filter(Boolean);
        if (claimIds.length > 0) {
          await tx.expenseClaim.updateMany({ where: { id: { in: claimIds }, status: 'APPROVED' }, data: { status: 'REIMBURSED' } });
        }
      }
      return slip;
    });
    await this.audit.log(run, 'HOLD_RELEASED', {
      actor,
      reason: reason?.trim() || null,
      details: { payslipId, employeeId: payslip.employeeId, netPay: payslip.netPay },
    });
    return updated;
  }

  getAudit(id: string, tenantCompanyId?: string) {
    return this.findById(id, tenantCompanyId).then(() => this.audit.list(id));
  }

  async remove(id: string, tenantCompanyId?: string, actor?: string) {
    const run = await this.findById(id, tenantCompanyId);
    if (run.status === PayrollRunStatus.PAID) {
      throw new ConflictException('Cannot delete a payroll run that has already been PAID and locked');
    }
    if (run.status === PayrollRunStatus.APPROVED) {
      throw new ConflictException('Cannot delete an APPROVED payroll run. Revert it to PROCESSED first');
    }

    const deleted = await this.prisma.$transaction(async (tx) => {
      await tx.payslipComponent.deleteMany({
        where: { payslip: { payrollRunId: id } },
      });
      await tx.payslip.deleteMany({
        where: { payrollRunId: id },
      });
      return tx.payrollRun.delete({
        where: { id },
      });
    });
    await this.audit.log(run, 'DELETED', {
      actor,
      fromStatus: run.status,
      details: { month: run.month, year: run.year, runType: run.runType, payslips: run._count.payslips },
    });
    return deleted;
  }

  // ---------------------------------------------------------------------------
  // Period, population and inputs
  // ---------------------------------------------------------------------------

  /** The pay period for a run under the company's salary cycle (inclusive). */
  private periodOf(
    run: Pick<PayrollRun, 'month' | 'year'>,
    settings: PayrollSettingsDocument,
  ): PayrollPeriod {
    const { start, end } = periodDatesFor(run.month, run.year, settings.salaryCycle);
    const endOfLastDay = new Date(end);
    endOfLastDay.setUTCHours(23, 59, 59, 999);
    return {
      startDate: start,
      endDate: endOfLastDay,
      startKey: dayKey(start),
      endKey: dayKey(end),
      totalDays: dayKeysBetween(dayKey(start), dayKey(end)).length,
    };
  }

  private async periodFor(run: PayrollRun) {
    return this.periodOf(run, await this.settings.get(run.companyId));
  }

  /**
   * Employees on payroll for the period with the days they were actually employed:
   * mid-month joiners start at their joining date, leavers stop at their last working day.
   */
  private async resolvePopulation(
    run: PayrollRun,
    period: PayrollPeriod,
  ): Promise<Map<string, PopulationMember>> {
    const exits = await this.prisma.employeeExit.findMany({
      where: {
        employee: { companyId: run.companyId },
        status: { notIn: IGNORED_EXIT_STATUSES },
      },
      select: { employeeId: true, lastWorkingDay: true, adjustedLwd: true },
    });
    const exitLwdKey = new Map<string, string>();
    for (const ex of exits) {
      const key = dayKey(ex.adjustedLwd ?? ex.lastWorkingDay);
      const prev = exitLwdKey.get(ex.employeeId);
      if (!prev || key < prev) exitLwdKey.set(ex.employeeId, key);
    }
    const leaversInPeriod = [...exitLwdKey.entries()]
      .filter(([, key]) => key >= period.startKey)
      .map(([employeeId]) => employeeId);

    const employees = await this.prisma.employee.findMany({
      where: {
        companyId: run.companyId,
        AND: [
          { OR: [{ dateOfJoining: null }, { dateOfJoining: { lte: period.endDate } }] },
          {
            OR: [
              { status: { in: ON_PAYROLL_STATUSES } },
              { dateOfExit: { gte: period.startDate } },
              { id: { in: leaversInPeriod } },
            ],
          },
        ],
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        employeeCode: true,
        dateOfJoining: true,
        dateOfExit: true,
        department: { select: { name: true } },
      },
      orderBy: { employeeCode: 'asc' },
    });

    const population = new Map<string, PopulationMember>();
    for (const emp of employees) {
      const joinKey = emp.dateOfJoining ? dayKey(emp.dateOfJoining) : null;
      const exitCandidates = [
        emp.dateOfExit ? dayKey(emp.dateOfExit) : null,
        exitLwdKey.get(emp.id) ?? null,
      ].filter((k): k is string => !!k);
      const exitKey = exitCandidates.length > 0 ? exitCandidates.sort()[0] : null;

      const fromKey = joinKey && joinKey > period.startKey ? joinKey : period.startKey;
      const toKey = exitKey && exitKey < period.endKey ? exitKey : period.endKey;
      if (fromKey > toKey) continue;

      population.set(emp.id, {
        employeeId: emp.id,
        employeeCode: emp.employeeCode || `EMP-${emp.id.slice(-4).toUpperCase()}`,
        name: `${emp.firstName} ${emp.lastName}`,
        department: emp.department?.name || 'General',
        employedKeys: dayKeysBetween(fromKey, toKey),
        exitKey,
      });
    }
    return population;
  }

  /**
   * Derives each employee's LOP, paid days, overtime, reimbursements and manual
   * inputs for the period. Saved overrides win over derived values.
   */
  private async buildInputs(
    run: PayrollRun,
    period: PayrollPeriod,
    population: Map<string, PopulationMember>,
  ): Promise<Map<string, EmployeePeriodInputs>> {
    const ids = [...population.keys()];
    const result = new Map<string, EmployeePeriodInputs>();
    if (ids.length === 0) return result;

    const [settings, holidayRows, shiftAssignments] = await Promise.all([
      this.settings.get(run.companyId),
      this.prisma.holiday.findMany({
        where: { companyId: run.companyId, isActive: true, date: { gte: period.startDate, lte: period.endDate } },
        select: { date: true },
      }),
      this.prisma.shiftAssignment.findMany({
        where: {
          employeeId: { in: ids },
          isActive: true,
          effectiveFrom: { lte: period.endDate },
          OR: [{ effectiveTo: null }, { effectiveTo: { gte: period.startDate } }],
        },
        select: { employeeId: true, effectiveFrom: true, effectiveTo: true, shiftType: { select: { weeklyOffDays: true } } },
        orderBy: { effectiveFrom: 'desc' },
      }),
    ]);
    const holidayKeys = new Set(holidayRows.map((h) => dayKey(h.date)));
    const unmarkedAsLop = settings.processControls.unmarkedAttendance === 'LOP';

    const [savedInputs, leaves, attendance, claims, paidClaimRefs] = await Promise.all([
      this.prisma.payrollRunInput.findMany({ where: { payrollRunId: run.id } }),
      this.prisma.leaveRequest.findMany({
        where: {
          employeeId: { in: ids },
          status: 'APPROVED',
          startDate: { lte: period.endDate },
          endDate: { gte: period.startDate },
        },
        select: {
          employeeId: true,
          startDate: true,
          endDate: true,
          totalDays: true,
          leaveType: { select: { isPaid: true } },
        },
      }),
      this.prisma.attendanceRecord.findMany({
        where: {
          employeeId: { in: ids },
          date: { gte: period.startDate, lte: period.endDate },
        },
        select: { employeeId: true, date: true, status: true },
      }),
      this.prisma.expenseClaim.findMany({
        where: {
          companyId: run.companyId,
          employeeId: { in: ids },
          status: 'APPROVED',
          date: { lte: period.endDate },
        },
        select: { id: true, claimCode: true, title: true, amount: true, employeeId: true },
      }),
      // Claims already carried by another run are never paid twice
      this.prisma.payslipComponent.findMany({
        where: {
          sourceRef: { startsWith: EXPENSE_CLAIM_REF },
          payslip: { payrollRunId: { not: run.id } },
        },
        select: { sourceRef: true },
      }),
    ]);

    const overtimeByEmployee = new Map<string, { hours: number; amount: number }>();
    try {
      const rows = await this.prisma.$queryRawUnsafe<
        Array<{ employeeId: string; hours: unknown; amount: unknown }>
      >(
        `SELECT employeeId, SUM(otHours) AS hours, SUM(otAmount) AS amount
           FROM overtime_records
          WHERE companyId = ? AND status = 'APPROVED' AND workedDate BETWEEN ? AND ?
          GROUP BY employeeId`,
        run.companyId,
        period.startKey,
        period.endKey,
      );
      for (const r of rows) {
        overtimeByEmployee.set(r.employeeId, {
          hours: round2(Number(r.hours) || 0),
          amount: Math.round(Number(r.amount) || 0),
        });
      }
    } catch {
      // Overtime module not migrated in this database; treat as no approved overtime
    }

    const alreadyPaidClaimIds = new Set(
      paidClaimRefs.map((r) => (r.sourceRef || '').slice(EXPENSE_CLAIM_REF.length)),
    );
    const savedByEmployee = new Map(savedInputs.map((i) => [i.employeeId, i]));

    for (const member of population.values()) {
      const employed = new Set(member.employedKeys);
      const employedDays = member.employedKeys.length;

      // Approved leave per day; a half-day leave contributes 0.5 to its day
      const leaveOnDay = new Map<string, { paid: number; unpaid: number }>();
      for (const leave of leaves.filter((l) => l.employeeId === member.employeeId)) {
        const keys = dayKeysBetween(dayKey(leave.startDate), dayKey(leave.endDate));
        const weight = keys.length > 0 ? Math.min(1, (leave.totalDays || 0) / keys.length) : 0;
        for (const k of keys) {
          if (!employed.has(k)) continue;
          const slot = leaveOnDay.get(k) ?? { paid: 0, unpaid: 0 };
          if (leave.leaveType?.isPaid === false) slot.unpaid += weight;
          else slot.paid += weight;
          leaveOnDay.set(k, slot);
        }
      }

      let presentDays = 0;
      let absentDays = 0;
      let weeklyOffs = 0;
      let holidays = 0;
      let unmarkedDays = 0;
      const records = attendance.filter((a) => a.employeeId === member.employeeId && employed.has(dayKey(a.date)));
      const recordDays = new Set(records.map((r) => dayKey(r.date)));

      // Days without any attendance record: holiday, weekly off (from the employee's
      // shift, Sunday by default), approved leave, or simply not marked
      const shifts = shiftAssignments.filter((a) => a.employeeId === member.employeeId);
      for (const k of member.employedKeys) {
        if (recordDays.has(k)) continue;
        const date = new Date(`${k}T00:00:00.000Z`);
        const shift = shifts.find((a) => a.effectiveFrom <= date && (!a.effectiveTo || a.effectiveTo >= date));
        if (holidayKeys.has(k)) holidays += 1;
        else if (parseWeeklyOffDays(shift?.shiftType?.weeklyOffDays).includes(date.getUTCDay())) weeklyOffs += 1;
        else if (!leaveOnDay.has(k)) unmarkedDays += 1;
      }

      for (const rec of records) {
        const k = dayKey(rec.date);
        const coveredByLeave = leaveOnDay.has(k);
        switch (rec.status) {
          case 'PRESENT':
          case 'LATE_ARRIVING':
            presentDays += 1;
            break;
          case 'HALF_DAY':
            presentDays += 0.5;
            if (!coveredByLeave) absentDays += 0.5;
            break;
          case 'ABSENT':
            if (!coveredByLeave) absentDays += 1;
            break;
          case 'WEEK_OFF':
            weeklyOffs += 1;
            break;
          case 'HOLIDAY':
            holidays += 1;
            break;
          default:
            break;
        }
      }

      let paidLeaves = 0;
      let unpaidLeaveDays = 0;
      for (const slot of leaveOnDay.values()) {
        paidLeaves += slot.paid;
        unpaidLeaveDays += slot.unpaid;
      }

      const saved = savedByEmployee.get(member.employeeId);
      const lopAutoDays = Math.min(
        employedDays,
        round2(absentDays + unpaidLeaveDays + (unmarkedAsLop ? unmarkedDays : 0)),
      );
      const isLopOverridden = saved?.lopDaysOverride != null;
      const lopDays = Math.min(
        employedDays,
        Math.max(0, isLopOverridden ? (saved!.lopDaysOverride as number) : lopAutoDays),
      );
      const paidDays = round2(employedDays - lopDays);

      const ot = overtimeByEmployee.get(member.employeeId) ?? { hours: 0, amount: 0 };
      const isOvertimeOverridden = saved?.overtimeAmountOverride != null;

      const reimbursementClaims = claims
        .filter((c) => c.employeeId === member.employeeId && !alreadyPaidClaimIds.has(c.id))
        .map((c) => ({
          id: c.id,
          claimCode: c.claimCode,
          title: c.title,
          amount: Math.round(Number(c.amount) || 0),
        }));

      result.set(member.employeeId, {
        employeeId: member.employeeId,
        totalDays: period.totalDays,
        employedDays,
        presentDays: round2(presentDays),
        paidLeaves: round2(paidLeaves),
        absentDays: round2(absentDays),
        unpaidLeaveDays: round2(unpaidLeaveDays),
        weeklyOffs,
        holidays,
        workingDays: employedDays - weeklyOffs - holidays,
        unmarkedDays,
        attendanceTracked: records.length > 0,
        lopAutoDays,
        lopDays,
        isLopOverridden,
        paidDays,
        proRataFactor: Math.round((paidDays / period.totalDays) * 10000) / 10000,
        overtimeHours: ot.hours,
        overtimeAutoAmount: ot.amount,
        overtimeAmount: isOvertimeOverridden ? (saved!.overtimeAmountOverride as number) : ot.amount,
        isOvertimeOverridden,
        performanceBonus: saved?.performanceBonus ?? 0,
        salesIncentive: saved?.salesIncentive ?? 0,
        revisionArrears: saved?.revisionArrears ?? 0,
        oneTimeEarnings: saved?.oneTimeEarnings ?? 0,
        oneTimeDeductions: saved?.oneTimeDeductions ?? 0,
        loanEmiDeduction: saved?.loanEmiDeduction ?? 0,
        reimbursementClaims,
        reimbursementPayout: sumAmounts(reimbursementClaims),
        isHeld: saved?.isHeld ?? false,
        holdReason: saved?.holdReason ?? null,
      });
    }
    return result;
  }

  async upsertInput(
    runId: string,
    employeeId: string,
    dto: UpsertPayrollRunInputDto,
    tenantCompanyId?: string,
    actor?: string,
  ) {
    const run = await this.findById(runId, tenantCompanyId);
    if (run.status === PayrollRunStatus.APPROVED || run.status === PayrollRunStatus.PAID) {
      throw new ConflictException(
        `This payroll run is ${run.status} and locked. Revert it to PROCESSED to change inputs`,
      );
    }
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, companyId: run.companyId },
      select: { id: true },
    });
    if (!employee) throw new NotFoundException('Employee not found in this company');

    const data: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(dto)) {
      if (value !== undefined) data[key] = value;
    }
    if (data.isHeld === false) data.holdReason = null;
    if (Object.keys(data).length === 0) {
      throw new BadRequestException('No input fields provided');
    }
    const holdOnly = Object.keys(data).every((k) => k === 'isHeld' || k === 'holdReason');

    const input = await this.prisma.payrollRunInput.upsert({
      where: { payrollRunId_employeeId: { payrollRunId: runId, employeeId } },
      create: { payrollRunId: runId, employeeId, ...data },
      update: data,
    });

    let runStatus = run.status;
    if (holdOnly) {
      // A hold does not change amounts, so the calculated payslip stays valid
      await this.prisma.payslip.updateMany({
        where: { payrollRunId: runId, employeeId },
        data: { isHeld: input.isHeld, holdReason: input.holdReason },
      });
    } else if (run.status === PayrollRunStatus.PROCESSED) {
      // Amounts changed: the calculated payslips are stale until recalculated
      await this.prisma.payrollRun.update({
        where: { id: runId },
        data: { status: PayrollRunStatus.DRAFT, processedAt: null },
      });
      runStatus = PayrollRunStatus.DRAFT;
    }

    await this.audit.log(run, 'INPUT_CHANGED', {
      actor,
      fromStatus: run.status,
      toStatus: runStatus,
      details: { employeeId, changes: data as Prisma.InputJsonValue },
    });

    return {
      input,
      runStatus,
      requiresRecalculation: !holdOnly && run._count.payslips > 0,
    };
  }

  // ---------------------------------------------------------------------------
  // Calculation
  // ---------------------------------------------------------------------------

  async process(id: string, tenantCompanyId?: string, actor?: string) {
    const run = await this.findById(id, tenantCompanyId);
    if (run.status === PayrollRunStatus.PAID) {
      throw new ConflictException(
        'This payroll run has already been PAID and locked against recalculations',
      );
    }
    if (run.status === PayrollRunStatus.APPROVED) {
      throw new ConflictException(
        'This payroll run is APPROVED and locked. Revert it to PROCESSED before recalculating',
      );
    }

    const settings = await this.settings.get(run.companyId);
    const runType = (run.runType || RUN_TYPES.REGULAR) as RunType;
    const warnings: string[] = [];

    // Regular payroll is processed month by month: TDS, LOP reversal and arrears
    // all depend on the earlier months being final.
    if (runType === RUN_TYPES.REGULAR) {
      const [earlierOpen, laterFinal] = await Promise.all([
        this.prisma.payrollRun.findMany({
          where: {
            companyId: run.companyId,
            runType: RUN_TYPES.REGULAR,
            status: { notIn: FINAL_STATUSES },
            OR: [{ year: { lt: run.year } }, { year: run.year, month: { lt: run.month } }],
          },
          select: { month: true, year: true, status: true },
          orderBy: [{ year: 'asc' }, { month: 'asc' }],
        }),
        this.prisma.payrollRun.findMany({
          where: {
            companyId: run.companyId,
            runType: RUN_TYPES.REGULAR,
            status: { in: FINAL_STATUSES },
            OR: [{ year: { gt: run.year } }, { year: run.year, month: { gt: run.month } }],
          },
          select: { month: true, year: true },
          orderBy: [{ year: 'asc' }, { month: 'asc' }],
        }),
      ]);
      if (settings.processControls.enforceSequence && earlierOpen.length > 0) {
        throw new BadRequestException(
          `Finish the earlier payroll month(s) first: ${earlierOpen.map((r) => `${monthLabel(r.month, r.year)} (${r.status})`).join(', ')}. Regular payroll must be approved month by month.`,
        );
      }
      if (laterFinal.length > 0) {
        warnings.push(
          `${laterFinal.map((r) => monthLabel(r.month, r.year)).join(', ')} already finalised before this month; their TDS did not include this month's salary. The remaining months of the year will recover the difference.`,
        );
      }
    }

    // Blocking pre-run checks are enforced here, not only in the UI
    const blocking = (await this.getDiagnostics(id)).filter(
      (c) => c.severity === 'CRITICAL' && !c.isResolved,
    );
    if (blocking.length > 0) {
      const detail = blocking
        .map((c) => `${c.title}: ${c.affectedEmployees.slice(0, 5).map((e) => e.code).join(', ')}${c.affectedCount > 5 ? ` and ${c.affectedCount - 5} more` : ''}`)
        .join('; ');
      throw new BadRequestException(`Resolve the critical pre-run checks before calculating. ${detail}`);
    }

    const { pf: pfCfg, esi: esiCfg, professionalTax: ptCfg } = settings.statutory;
    const policy = settings.taxPolicy;
    const period = this.periodOf(run, settings);

    // Who is paid in this run
    const population = await this.resolvePopulation(run, period);
    const inputs = await this.buildInputs(run, period, population);
    let fnfRecords: Awaited<ReturnType<PayrollRunsService['getFnfRecords']>> = [];
    let employeeIds: string[];
    if (runType === RUN_TYPES.FNF) {
      fnfRecords = (await this.getFnfRecords(id)).filter((r) => !r.settledInRunId && r.settlementStatus !== 'DISBURSED');
      employeeIds = [...new Set(fnfRecords.map((r) => r.employeeId))];
    } else if (runType === RUN_TYPES.OFF_CYCLE) {
      // Only employees with something to pay or recover in this run
      employeeIds = [...inputs.values()]
        .filter((i) =>
          i.overtimeAmount + i.performanceBonus + i.salesIncentive + i.revisionArrears + i.oneTimeEarnings +
            i.oneTimeDeductions + i.loanEmiDeduction + i.reimbursementPayout > 0,
        )
        .map((i) => i.employeeId);
    } else {
      employeeIds = [...population.keys()];
    }

    const fy = financialYearOf(run.month, run.year);
    const fyTax =
      settings.taxSlabs[fy] ??
      settings.taxSlabs[Object.keys(settings.taxSlabs).sort().pop() as string];
    const monthsLeft = remainingFyMonths(run.month);
    const futureMonths = Array.from({ length: monthsLeft - 1 }, (_, i) => ((run.month - 1 + i + 1) % 12) + 1);

    const [employees, company, declarations, ytdRows] = await Promise.all([
      this.prisma.employee.findMany({
        where: { id: { in: employeeIds } },
        include: {
          branch: { select: { state: true } },
          // The salary in force for this period, not simply the latest one
          salaryAssignments: {
            where: {
              status: { in: ['ACTIVE', 'HISTORICAL'] },
              effectiveFrom: { lte: period.endDate },
            },
            orderBy: { effectiveFrom: 'desc' },
            take: 1,
            include: {
              details: {
                include: { salaryComponent: true },
              },
            },
          },
          salaryComponents: {
            include: { salaryComponent: true },
          },
        },
      }),
      this.prisma.company.findUnique({ where: { id: run.companyId }, select: { state: true } }),
      this.prisma.employeeTaxDeclaration.findMany({
        where: { employeeId: { in: employeeIds }, financialYear: fy },
      }),
      // Every other payslip of this financial year up to this month, for year-to-date tax.
      // A regular run also counts off-cycle runs of its own month; an off-cycle or FNF
      // run counts everything else in its month, including the regular run.
      this.prisma.payslip.findMany({
        where: {
          employeeId: { in: employeeIds },
          payrollRun: {
            companyId: run.companyId,
            id: { not: run.id },
            OR: [
              ...this.fyMonthsBefore(run.month, run.year),
              runType === RUN_TYPES.REGULAR
                ? { month: run.month, year: run.year, runType: { not: RUN_TYPES.REGULAR } }
                : { month: run.month, year: run.year },
            ],
          },
        },
        select: {
          employeeId: true,
          grossEarnings: true,
          reimbursements: true,
          tds: true,
          pf: true,
          professionalTax: true,
          payrollRun: { select: { month: true, year: true, runType: true } },
        },
      }),
    ]);
    const declarationOf = new Map(declarations.map((d) => [d.employeeId, d]));
    const ytdOf = new Map<string, { taxable: number; tds: number; pf: number; pt: number; regularThisMonth: boolean }>();
    for (const p of ytdRows) {
      const y = ytdOf.get(p.employeeId) ?? { taxable: 0, tds: 0, pf: 0, pt: 0, regularThisMonth: false };
      y.taxable += p.grossEarnings - (p.reimbursements || 0);
      y.tds += p.tds || 0;
      y.pf += p.pf || 0;
      y.pt += p.professionalTax || 0;
      if (p.payrollRun.month === run.month && p.payrollRun.year === run.year && p.payrollRun.runType === RUN_TYPES.REGULAR) {
        y.regularThisMonth = true;
      }
      ytdOf.set(p.employeeId, y);
    }

    // Regular runs settle last month's late attendance changes and back-dated revisions
    const lopAdjustments =
      runType === RUN_TYPES.REGULAR
        ? await this.computeLopAdjustments(run, settings, employeeIds)
        : new Map<string, LopAdjustment>();
    const autoArrears =
      runType === RUN_TYPES.REGULAR
        ? await this.computeAutoArrears(run, settings, period, employees)
        : new Map<string, ArrearsLine[]>();

    const computed: Array<{
      employeeId: string;
      payslip: Omit<Prisma.PayslipUncheckedCreateInput, 'payrollRunId' | 'employeeId'>;
      lines: PayLine[];
    }> = [];

    for (const employee of employees) {
      const inp = inputs.get(employee.id);
      if (!inp && runType !== RUN_TYPES.FNF) continue;

      // 1. Full-month fixed salary lines (also needed by off-cycle / FNF runs for
      //    ESI eligibility and the tax projection)
      const fixed: PayLine[] = [];
      const pushComponentLine = (
        comp: { code: string; name: string; type: SalaryComponentType },
        monthlyAmount: number,
        salaryComponentId: string,
      ) => {
        fixed.push({
          code: comp.code,
          name: comp.name,
          type: comp.type,
          amount: Math.round(monthlyAmount),
          salaryComponentId,
        });
      };

      const assignment = employee.salaryAssignments?.[0];
      if (assignment?.details && assignment.details.length > 0) {
        for (const d of assignment.details) {
          pushComponentLine(d.salaryComponent, d.monthlyAmount, d.salaryComponentId);
        }
      } else if (employee.salaryComponents && employee.salaryComponents.length > 0) {
        for (const sc of employee.salaryComponents) {
          pushComponentLine(sc.salaryComponent, sc.monthlyAmount, sc.salaryComponentId);
        }
      } else if (employee.grossSalary || employee.annualCtc) {
        // Salary recorded only on the employee profile
        const gross = employee.grossSalary || Math.round((employee.annualCtc || 0) / 12);
        const basic = employee.basicSalary || Math.round(gross * 0.5);
        const hra = employee.hra || Math.round(basic * 0.4);
        const special = Math.max(0, gross - basic - hra);
        fixed.push({ code: 'BASIC', name: 'Basic Salary', type: SalaryComponentType.EARNING, amount: basic });
        fixed.push({ code: 'HRA', name: 'House Rent Allowance (HRA)', type: SalaryComponentType.EARNING, amount: hra });
        if (special > 0) {
          fixed.push({ code: 'SPECIAL', name: 'Special Allowance', type: SalaryComponentType.EARNING, amount: special });
        }
      } else if (runType === RUN_TYPES.REGULAR) {
        // No salary on record: never invent one. The pre-run checklist flags these.
        continue;
      }

      const isRegular = runType === RUN_TYPES.REGULAR;
      const factor = inp?.proRataFactor ?? 0;
      const isPfWageLine = (l: PayLine) => {
        const code = (l.code || '').toUpperCase();
        return code === 'BASIC' || code === 'DA' || (!l.code && /\bbasic\b/i.test(l.name));
      };

      // 2. Earned fixed earnings (prorated by paid days); none in off-cycle / FNF runs
      const fullEarnings = fixed.filter((l) => l.type === SalaryComponentType.EARNING);
      const fullGross = sumAmounts(fullEarnings);
      const earned = isRegular ? fullEarnings.map((l) => ({ ...l, amount: Math.round(l.amount * factor) })) : [];

      // 3. Variable earnings for the period
      const variableEarnings: PayLine[] = [];
      const addEarning = (code: string, name: string, amount: number, sourceRef?: string) => {
        if (amount > 0) {
          variableEarnings.push({ code, name, type: SalaryComponentType.EARNING, amount: Math.round(amount), sourceRef });
        }
      };
      const recoveries: PayLine[] = [];
      const addRecovery = (code: string, name: string, amount: number, sourceRef?: string) => {
        if (amount > 0) {
          recoveries.push({ code, name, type: SalaryComponentType.DEDUCTION, amount: Math.round(amount), sourceRef });
        }
      };
      let arrearsPfWage = 0;
      let fnfTaxable = 0;

      if (inp && runType !== RUN_TYPES.FNF) {
        addEarning('OVERTIME', 'Overtime', inp.overtimeAmount);
        addEarning('BONUS', 'Performance Bonus', inp.performanceBonus);
        addEarning('INCENTIVE', 'Sales Incentive', inp.salesIncentive);
        addEarning('ARREARS', 'Salary Arrears', inp.revisionArrears);
        addEarning('ONE_TIME_EARNING', 'One-time Earning', inp.oneTimeEarnings);
        addRecovery('LOAN_EMI', 'Loan EMI Recovery', inp.loanEmiDeduction);
        addRecovery('ONE_TIME_DEDUCTION', 'One-time Deduction', inp.oneTimeDeductions);
      }

      if (isRegular) {
        // Last month's LOP changed after it was paid: pay back or recover the difference
        const adj = lopAdjustments.get(employee.id);
        if (adj && adj.amount > 0) {
          const ref = `${LOP_ADJ_REF}${adj.prevRunId}`;
          if (adj.days > 0) {
            addEarning('LOP_REVERSAL', `LOP reversal: ${adj.days} day(s) of ${adj.prevLabel}`, adj.amount, ref);
          } else {
            addRecovery('LOP_RECOVERY', `LOP recovery: ${Math.abs(adj.days)} day(s) of ${adj.prevLabel}`, adj.amount, ref);
          }
        }
        // Back-dated salary revision: arrears for months already paid at the old salary
        for (const a of autoArrears.get(employee.id) ?? []) {
          addEarning('ARREARS_AUTO', a.name, a.amount, a.sourceRef);
          arrearsPfWage += a.basicAmount;
        }
      }

      if (runType === RUN_TYPES.FNF) {
        for (const rec of fnfRecords.filter((r) => r.employeeId === employee.id)) {
          const ref = `${FNF_REF}${rec.id}`;
          addEarning('LEAVE_ENCASHMENT', `Leave encashment (${rec.leaveEncashmentDays} day(s))`, rec.leaveEncashmentAmount, ref);
          addEarning('GRATUITY', `Gratuity (${rec.serviceYears} year(s))`, rec.gratuityAmount, ref);
          addEarning('BONUS', 'Bonus / incentives (F&F)', rec.bonusAmount, ref);
          addRecovery('NOTICE_RECOVERY', `Notice pay recovery (${rec.shortfallDays} day(s))`, rec.noticePayRecoveryAmount, ref);
          addRecovery('LOAN_RECOVERY', 'Loan / advance recovery', rec.outstandingLoanBalance, ref);
          // Gratuity is exempt up to ₹20 lakh and leave encashment up to ₹25 lakh
          fnfTaxable +=
            rec.bonusAmount +
            Math.max(0, rec.gratuityAmount - FNF_GRATUITY_EXEMPTION) +
            Math.max(0, rec.leaveEncashmentAmount - FNF_LEAVE_ENCASHMENT_EXEMPTION);
        }
      }

      // Reimbursements are paid with salary but are not wages for PF/ESI/PT/TDS
      const reimbursementLines: PayLine[] = (runType === RUN_TYPES.FNF ? [] : inp?.reimbursementClaims ?? []).map((c) => ({
        code: 'REIMBURSEMENT',
        name: `Reimbursement - ${c.title}`.slice(0, 191),
        type: SalaryComponentType.EARNING,
        amount: c.amount,
        sourceRef: `${EXPENSE_CLAIM_REF}${c.id}`,
      }));

      // F&F amounts (gratuity, encashment) are not wages for PF/ESI
      const wageVariable = runType === RUN_TYPES.FNF ? [] : variableEarnings;
      const statutoryGross = sumAmounts(earned) + sumAmounts(wageVariable);
      const fullPfWage = sumAmounts(fullEarnings.filter(isPfWageLine));
      // Without a Basic line, half the earned gross stands in for the PF wage
      const earnedPfWage =
        (sumAmounts(earned.filter(isPfWageLine)) || (isRegular ? Math.round(sumAmounts(earned) * 0.5) : 0)) + arrearsPfWage;

      // 4. Statutory deductions are always computed by rule from what was earned.
      //    A PF/ESI/PT line in the structure only marks the deduction as applicable
      //    (and keeps its name / component link); its typed-in amount is not trusted.
      const structureLine = (head: StatutoryHead) =>
        fixed.find((d) => d.type === SalaryComponentType.DEDUCTION && statutoryHeadOf(d.code) === head);
      const pfLine = structureLine('PF');
      const esiLine = structureLine('ESI');
      const ptLine = structureLine('PT');
      const deductions: PayLine[] = [];
      const pushStatutory = (
        line: PayLine | undefined,
        fallback: { code: string; name: string },
        amount: number,
      ) => {
        if (amount <= 0) return;
        deductions.push({
          code: line?.code || fallback.code,
          name: line?.name || fallback.name,
          type: SalaryComponentType.DEDUCTION,
          amount,
          salaryComponentId: line?.salaryComponentId,
        });
      };

      // PF: mandatory up to the wage ceiling; above it only for members who opted in.
      // Contributed on basic (+ DA) actually earned, including basic arrears.
      const pfRate = pfCfg.employeeRate / 100;
      const pfCeiling = pfCfg.wageCeiling;
      const pfApplies =
        pfCfg.enabled &&
        earnedPfWage > 0 &&
        (!!pfLine || employee.pfApplicable || pfCfg.autoEnrollOverCeiling || fullPfWage <= pfCeiling);
      let employerEpf = 0;
      let employerEps = 0;
      let employerEdli = 0;
      let employerPfAdmin = 0;
      let fullMonthPf = 0;
      let pfWageUsed = 0;
      if (pfApplies) {
        const pfWage = earnedPfWage;
        const fullWage = fullPfWage || Math.round(fullGross * 0.5);
        // Contribute on full basic when the company does not restrict to the ceiling,
        // or when this employee's structure explicitly contributes above it
        const ceilingAmount = Math.round(Math.min(fullWage, pfCeiling) * pfRate);
        const uncapped =
          !pfCfg.restrictToWageCeiling ||
          (!!pfLine && fullWage > pfCeiling && pfLine.amount > ceilingAmount);
        const contributionWage = uncapped ? pfWage : Math.min(pfWage, pfCeiling);
        const pfAmt = Math.round(contributionWage * pfRate);
        fullMonthPf = Math.round((uncapped ? fullWage : Math.min(fullWage, pfCeiling)) * pfRate);
        pfWageUsed = contributionWage;
        pushStatutory(pfLine, { code: 'PF_EE', name: 'Provident Fund (Employee)' }, pfAmt);

        // Employer share: EPS on wages up to the ceiling, the rest of the 12% to EPF
        employerEps = Math.round(Math.min(pfWage, pfCeiling) * (pfCfg.employerEpsRate / 100));
        employerEpf = Math.max(0, pfAmt - employerEps);
        employerEdli = Math.round(Math.min(pfWage, pfCeiling) * (pfCfg.edliRate / 100));
        employerPfAdmin = Math.round(contributionWage * (pfCfg.adminRate / 100));
      }

      // ESI: mandatory while the full-month gross is within the ceiling
      const esiApplies = esiCfg.enabled && fullGross > 0 && fullGross <= esiCfg.wageCeiling && statutoryGross > 0;
      let employerEsi = 0;
      if (esiApplies) {
        pushStatutory(esiLine, { code: 'ESI_EE', name: 'ESIC (Employee)' }, Math.ceil(statutoryGross * (esiCfg.employeeRate / 100)));
        employerEsi = Math.ceil(statutoryGross * (esiCfg.employerRate / 100));
      }

      // PT and LWF are monthly levies: only on the regular run
      const ptState = resolvePtState(settings.statutory, employee.branch?.state, company?.state);
      const ptFor = (gross: number, month: number) =>
        ptCfg.enabled ? professionalTaxFor(ptState, gross, month, employee.gender) : 0;
      let employerLwf = 0;
      if (isRegular) {
        pushStatutory(ptLine, { code: 'PT', name: 'Professional Tax' }, ptFor(statutoryGross, run.month));

        // LWF: fixed amounts in the state's deduction months (e.g. June and December)
        const lwf = statutoryGross > 0 ? lwfFor(settings.statutory, [employee.branch?.state, company?.state], run.month) : null;
        if (lwf && lwf.employee > 0) {
          deductions.push({ code: 'LWF', name: `Labour Welfare Fund (${lwf.state})`, type: SalaryComponentType.DEDUCTION, amount: lwf.employee });
          employerLwf = lwf.employer;
        }

        // 5. Other structure deductions (canteen, insurance, ...) at their fixed amount
        for (const line of fixed.filter((l) => l.type === SalaryComponentType.DEDUCTION)) {
          if (!statutoryHeadOf(line.code) && line.amount > 0) deductions.push(line);
        }
      }

      // 6. Recoveries for the period
      deductions.push(...recoveries);

      // 7. Income tax (TDS). Regular runs project the year's salary and spread what is
      //    still due over the remaining months; tax on one-time pay (bonus, arrears,
      //    F&F) is deducted in full in the run that pays it.
      const declaration = declarationOf.get(employee.id);
      const regime = ((declaration?.regime as 'NEW' | 'OLD' | null) ?? policy.defaultRegime) === 'OLD' ? 'OLD' : 'NEW';
      // Year-to-date from earlier runs plus opening balances from before this system
      const ytdRuns = ytdOf.get(employee.id) ?? { taxable: 0, tds: 0, pf: 0, pt: 0, regularThisMonth: false };
      const ytd = {
        taxable: ytdRuns.taxable + (declaration?.openingTaxableIncome || 0),
        tds: ytdRuns.tds + (declaration?.openingTds || 0),
        pf: ytdRuns.pf + (declaration?.openingPf || 0),
        pt: ytdRuns.pt + (declaration?.openingPt || 0),
      };
      // An employee leaving in this period receives no further salary: settle the year's tax now
      const member = population.get(employee.id);
      const isLeaving = runType === RUN_TYPES.FNF || (!!member?.exitKey && member.exitKey <= period.endKey);
      // Off-cycle runs before this month's regular run still expect this month's salary
      const projectedMonths = isLeaving
        ? []
        : !isRegular && !ytdRuns.regularThisMonth
          ? [run.month, ...futureMonths]
          : futureMonths;
      const spreadOver = isLeaving ? 1 : monthsLeft;
      const currentPf = deductions.filter((d) => statutoryHeadOf(d.code) === 'PF').reduce((s, d) => s + d.amount, 0);
      const currentPt = deductions.filter((d) => statutoryHeadOf(d.code) === 'PT').reduce((s, d) => s + d.amount, 0);
      const futurePt = projectedMonths.reduce((s, m) => s + ptFor(fullGross, m), 0);
      const recurringThisRun = sumAmounts(earned);
      const oneTimeTaxable = runType === RUN_TYPES.FNF ? fnfTaxable : sumAmounts(variableEarnings);

      const annualTaxFor = (includeOneTime: boolean) => {
        const annualGross =
          ytd.taxable +
          recurringThisRun +
          (includeOneTime ? oneTimeTaxable : 0) +
          fullGross * projectedMonths.length +
          (declaration?.previousEmployerIncome || 0);
        const cfg = regime === 'OLD' ? fyTax.oldRegime : fyTax.newRegime;
        const stdDed = policy.autoStandardDeduction
          ? regime === 'OLD'
            ? policy.oldRegimeStdDed ?? cfg.standardDeduction
            : policy.newRegimeStdDed ?? cfg.standardDeduction
          : 0;
        let deductionsTotal = stdDed;
        if (regime === 'OLD') {
          const pfForYear = ytd.pf + currentPf + fullMonthPf * projectedMonths.length;
          deductionsTotal +=
            ytd.pt + currentPt + futurePt +
            Math.min(policy.sec80CLimit, (declaration?.sec80C || 0) + pfForYear) +
            Math.min(policy.sec80DLimit, declaration?.sec80D || 0) +
            (declaration?.hraExemption || 0) +
            Math.min(200000, declaration?.homeLoanInterest || 0) +
            (declaration?.otherDeductions || 0);
        }
        // Section 288A: taxable income rounded to the nearest ten rupees
        const taxable = Math.round(Math.max(0, annualGross - deductionsTotal) / 10) * 10;
        let tax = computeAnnualIncomeTax(taxable, cfg, {
          applyRebate: policy.autoRebate87A,
          cessRate: policy.cessRate,
        });
        // Section 206AA: without a PAN, deduct at 20% where that is higher
        if (tax > 0 && !employee.panNumber) tax = Math.max(tax, Math.round(taxable * 0.2));
        return tax;
      };

      const alreadyDeducted = ytd.tds + (declaration?.previousEmployerTds || 0);
      const regularTax = annualTaxFor(false);
      const totalTax = oneTimeTaxable > 0 ? annualTaxFor(true) : regularTax;
      // Off-cycle and FNF runs only take tax on what they pay; regular runs also
      // take this month's share of the recurring tax
      const recurringShare = isRegular ? Math.max(0, regularTax - alreadyDeducted) / spreadOver : 0;
      let tds = roundTds(recurringShare + Math.max(0, totalTax - regularTax), policy.tdsRoundingRule);
      const reimbursements = sumAmounts(reimbursementLines);
      const grossEarnings = sumAmounts(earned) + sumAmounts(variableEarnings) + reimbursements;
      // TDS can never take net pay below zero
      tds = Math.min(tds, Math.max(0, grossEarnings - sumAmounts(deductions)));
      if (tds > 0) {
        deductions.push({ code: 'TDS', name: 'Income Tax (TDS)', type: SalaryComponentType.DEDUCTION, amount: tds });
      }

      // 8. Totals; each deduction counted once under its head or as "other"
      let pf = 0;
      let esic = 0;
      let professionalTax = 0;
      let otherDeductions = 0;
      for (const d of deductions) {
        if ((d.code || '').toUpperCase() === 'TDS') continue;
        const head = statutoryHeadOf(d.code);
        if (head === 'PF') pf += d.amount;
        else if (head === 'ESI') esic += d.amount;
        else if (head === 'PT') professionalTax += d.amount;
        else otherDeductions += d.amount;
      }
      const netPay = Math.max(0, grossEarnings - pf - esic - professionalTax - otherDeductions - tds);
      // Regular runs keep a zero payslip (e.g. full LOP); other runs skip empty ones
      if (!isRegular && grossEarnings === 0 && deductions.length === 0) continue;

      computed.push({
        employeeId: employee.id,
        payslip: {
          grossEarnings,
          pf,
          esic,
          professionalTax,
          otherDeductions,
          tds,
          taxRegime: regime,
          netPay,
          totalDays: isRegular ? inp!.totalDays : 0,
          paidDays: isRegular ? inp!.paidDays : 0,
          lopDays: isRegular ? inp!.lopDays : 0,
          reimbursements,
          isHeld: inp?.isHeld ?? false,
          holdReason: inp?.holdReason ?? null,
          employerEpf,
          employerEps,
          employerEdli,
          employerPfAdmin,
          employerEsi,
          employerLwf,
          pfWage: pfWageUsed,
          esiWage: esiApplies ? statutoryGross : 0,
        },
        lines: [
          ...earned.filter((l) => l.amount > 0),
          ...variableEarnings,
          ...reimbursementLines,
          ...deductions,
        ],
      });
    }

    await this.prisma.$transaction(
      async (tx) => {
        // Clear previous calculation if re-running
        await tx.payslipComponent.deleteMany({
          where: { payslip: { payrollRunId: run.id } },
        });
        await tx.payslip.deleteMany({
          where: { payrollRunId: run.id },
        });

        for (const c of computed) {
          const payslip = await tx.payslip.create({
            data: { payrollRunId: run.id, employeeId: c.employeeId, ...c.payslip },
          });
          if (c.lines.length > 0) {
            await tx.payslipComponent.createMany({
              data: c.lines.map((l) => ({
                payslipId: payslip.id,
                salaryComponentId: l.salaryComponentId || null,
                code: l.code || null,
                name: l.name,
                type: l.type,
                amount: l.amount,
                sourceRef: l.sourceRef || null,
              })),
            });
          }
        }

        await tx.payrollRun.update({
          where: { id: run.id },
          data: { status: PayrollRunStatus.PROCESSED, processedAt: new Date(), calculatedBy: actor ?? null },
        });
      },
      { timeout: 120_000, maxWait: 10_000 },
    );

    await this.audit.log(run, 'CALCULATED', {
      actor,
      fromStatus: run.status,
      toStatus: PayrollRunStatus.PROCESSED,
      details: {
        payslips: computed.length,
        gross: computed.reduce((s, c) => s + (c.payslip.grossEarnings as number), 0),
        net: computed.reduce((s, c) => s + (c.payslip.netPay as number), 0),
        warnings,
      },
    });

    const result = await this.findById(id);
    return { ...result, warnings };
  }

  /** Prisma filter for payroll months in the same financial year before (month, year). */
  private fyMonthsBefore(month: number, year: number) {
    const fyStartYear = month >= 4 ? year : year - 1;
    const months: Array<{ month: number; year: number }> = [];
    for (let i = 0; i < 12; i++) {
      const m = ((3 + i) % 12) + 1;
      const y = m >= 4 ? fyStartYear : fyStartYear + 1;
      if (m === month && y === year) break;
      months.push({ month: m, year: y });
    }
    return months.length > 0 ? months : [{ month: -1, year: -1 }];
  }

  /**
   * LOP reversal / recovery: compares the LOP paid in the previous regular run
   * with what attendance and leave show now (e.g. leave approved after payroll).
   */
  private async computeLopAdjustments(
    run: PayrollRun,
    settings: PayrollSettingsDocument,
    employeeIds: string[],
  ): Promise<Map<string, LopAdjustment>> {
    const result = new Map<string, LopAdjustment>();
    const prevRun = await this.prisma.payrollRun.findFirst({
      where: {
        companyId: run.companyId,
        runType: RUN_TYPES.REGULAR,
        status: { in: FINAL_STATUSES },
        OR: [{ year: { lt: run.year } }, { year: run.year, month: { lt: run.month } }],
      },
      orderBy: [{ year: 'desc' }, { month: 'desc' }],
    });
    if (!prevRun || employeeIds.length === 0) return result;

    const ref = `${LOP_ADJ_REF}${prevRun.id}`;
    const [prevPayslips, settledRefs] = await Promise.all([
      this.prisma.payslip.findMany({
        where: { payrollRunId: prevRun.id, employeeId: { in: employeeIds } },
        include: { components: true },
      }),
      this.prisma.payslipComponent.findMany({
        where: { sourceRef: ref, payslip: { payrollRunId: { not: run.id } } },
        select: { payslip: { select: { employeeId: true } } },
      }),
    ]);
    const alreadySettled = new Set(settledRefs.map((r) => r.payslip.employeeId));
    if (prevPayslips.length === 0) return result;

    const prevPeriod = this.periodOf(prevRun, settings);
    const prevPopulation = await this.resolvePopulation(prevRun, prevPeriod);
    const prevInputs = await this.buildInputs(prevRun, prevPeriod, prevPopulation);

    for (const p of prevPayslips) {
      if (alreadySettled.has(p.employeeId) || !p.totalDays || !p.paidDays) continue;
      const now = prevInputs.get(p.employeeId);
      if (!now) continue;
      const days = round2(p.lopDays - now.lopDays);
      if (days === 0) continue;
      const fixedPaid = p.components
        .filter((c) => c.type === SalaryComponentType.EARNING && !VARIABLE_EARNING_CODES.has((c.code || '').toUpperCase()))
        .reduce((s, c) => s + c.amount, 0);
      const fullMonth = fixedPaid / (p.paidDays / p.totalDays);
      const amount = Math.round((fullMonth / p.totalDays) * Math.abs(days));
      if (amount > 0) {
        result.set(p.employeeId, { days, amount, prevRunId: prevRun.id, prevLabel: monthLabel(prevRun.month, prevRun.year) });
      }
    }
    return result;
  }

  /**
   * Arrears for a back-dated salary revision: for each final regular run paid at
   * the old salary on or after the revision's effective date, pay the difference.
   */
  private async computeAutoArrears(
    run: PayrollRun,
    settings: PayrollSettingsDocument,
    period: PayrollPeriod,
    employees: Array<{
      id: string;
      salaryAssignments: Array<{
        id: string;
        effectiveFrom: Date;
        createdAt: Date;
        details: Array<{ monthlyAmount: number; salaryComponent: { code: string; type: SalaryComponentType } }>;
      }>;
    }>,
  ): Promise<Map<string, ArrearsLine[]>> {
    const result = new Map<string, ArrearsLine[]>();
    const revised = employees
      .map((e) => ({ employeeId: e.id, assignment: e.salaryAssignments?.[0] }))
      .filter((x) => x.assignment && x.assignment.details.length > 0 && x.assignment.effectiveFrom < period.startDate);
    if (revised.length === 0) return result;

    const earliest = revised.reduce((min, x) => (x.assignment!.effectiveFrom < min ? x.assignment!.effectiveFrom : min), period.startDate);
    const pastRuns = (
      await this.prisma.payrollRun.findMany({
        where: {
          companyId: run.companyId,
          runType: RUN_TYPES.REGULAR,
          status: { in: FINAL_STATUSES },
          OR: [{ year: { lt: run.year } }, { year: run.year, month: { lt: run.month } }],
        },
      })
    )
      .map((r) => ({ run: r, period: this.periodOf(r, settings) }))
      .filter((r) => r.period.endDate >= earliest);
    if (pastRuns.length === 0) return result;

    const [payslips, settled] = await Promise.all([
      this.prisma.payslip.findMany({
        where: {
          payrollRunId: { in: pastRuns.map((r) => r.run.id) },
          employeeId: { in: revised.map((x) => x.employeeId) },
        },
        include: { components: true },
      }),
      this.prisma.payslipComponent.findMany({
        where: { sourceRef: { startsWith: ARREARS_REF }, payslip: { payrollRunId: { not: run.id } } },
        select: { sourceRef: true },
      }),
    ]);
    const settledRefs = new Set(settled.map((s) => s.sourceRef));

    for (const { employeeId, assignment } of revised) {
      const a = assignment!;
      const earningLines = a.details.filter((d) => d.salaryComponent.type === SalaryComponentType.EARNING);
      const newFull = earningLines.reduce((s, d) => s + d.monthlyAmount, 0);
      const newBasic = earningLines
        .filter((d) => ['BASIC', 'DA'].includes((d.salaryComponent.code || '').toUpperCase()))
        .reduce((s, d) => s + d.monthlyAmount, 0);

      for (const past of pastRuns) {
        if (past.period.endDate < a.effectiveFrom) continue;
        const sourceRef = `${ARREARS_REF}${a.id}:${past.run.id}`;
        if (settledRefs.has(sourceRef)) continue;
        const slip = payslips.find((p) => p.payrollRunId === past.run.id && p.employeeId === employeeId);
        // Only payslips calculated before the revision existed were paid at the old salary
        if (!slip || slip.createdAt >= a.createdAt || !slip.totalDays) continue;

        const fixedLines = slip.components.filter(
          (c) => c.type === SalaryComponentType.EARNING && !VARIABLE_EARNING_CODES.has((c.code || '').toUpperCase()),
        );
        const oldFixed = fixedLines.reduce((s, c) => s + c.amount, 0);
        const oldBasic = fixedLines
          .filter((c) => ['BASIC', 'DA'].includes((c.code || '').toUpperCase()))
          .reduce((s, c) => s + c.amount, 0);
        const paidFactor = slip.paidDays / slip.totalDays;
        // A revision effective mid-period only covers the days from its effective date
        const coverage =
          a.effectiveFrom > past.period.startDate
            ? (dayKeysBetween(dayKey(a.effectiveFrom), past.period.endKey).length) / past.period.totalDays
            : 1;
        const amount = Math.round((newFull * paidFactor - oldFixed) * coverage);
        if (amount <= 0) continue;
        const basicAmount = Math.max(0, Math.round((newBasic * paidFactor - oldBasic) * coverage));
        const list = result.get(employeeId) ?? [];
        list.push({
          name: `Arrears: revision from ${dayKey(a.effectiveFrom)} (${monthLabel(past.run.month, past.run.year)})`,
          amount,
          basicAmount,
          sourceRef,
        });
        result.set(employeeId, list);
      }
    }
    return result;
  }

  // ---------------------------------------------------------------------------
  // Wizard data
  // ---------------------------------------------------------------------------

  async getDiagnostics(id: string, tenantCompanyId?: string) {
    const run = await this.findById(id, tenantCompanyId);
    const period = await this.periodFor(run);
    const population = await this.resolvePopulation(run, period);

    const employees = await this.prisma.employee.findMany({
      where: { id: { in: [...population.keys()] } },
      include: {
        salaryAssignments: {
          where: {
            status: { in: ['ACTIVE', 'HISTORICAL'] },
            effectiveFrom: { lte: period.endDate },
          },
          select: { id: true },
          take: 1,
        },
        salaryComponents: { select: { id: true }, take: 1 },
      },
    });

    const missingBank = employees.filter((e) => !e.bankAccountNumber || !e.bankIfscCode);
    const missingPan = employees.filter((e) => !e.panNumber);
    const missingSalary = employees.filter(
      (e) =>
        e.salaryAssignments.length === 0 &&
        e.salaryComponents.length === 0 &&
        !e.grossSalary &&
        !e.annualCtc,
    );

    // Salary figures that cannot be a real monthly salary, typically an annual amount
    // typed into the monthly field or test data. Paying them would be badly wrong.
    const MIN_MONTHLY_GROSS = 1000;
    const implausibleSalary = employees
      .filter((e) => !missingSalary.includes(e))
      .map((e) => {
        const monthlyFromCtc = e.annualCtc ? e.annualCtc / 12 : 0;
        const gross = e.grossSalary || monthlyFromCtc;
        let detail: string | null = null;
        if (gross > 0 && gross < MIN_MONTHLY_GROSS) {
          detail = `Monthly gross ₹${Math.round(gross).toLocaleString('en-IN')} is below ₹${MIN_MONTHLY_GROSS.toLocaleString('en-IN')}`;
        } else if (monthlyFromCtc > 0 && e.grossSalary && e.grossSalary > monthlyFromCtc * 1.1) {
          detail = `Monthly gross ₹${Math.round(e.grossSalary).toLocaleString('en-IN')} exceeds annual CTC ÷ 12 (₹${Math.round(monthlyFromCtc).toLocaleString('en-IN')}); it may be an annual figure`;
        }
        return detail ? { e, detail } : null;
      })
      .filter((x): x is { e: (typeof employees)[number]; detail: string } => x !== null);

    // Working days with no attendance or leave (paid or LOP depending on policy)
    const settings = await this.settings.get(run.companyId);
    const unmarkedAsLop = settings.processControls.unmarkedAttendance === 'LOP';
    const periodInputs = run.runType === RUN_TYPES.REGULAR ? await this.buildInputs(run, period, population) : new Map();
    const unmarked = employees
      .map((e) => ({ e, inp: periodInputs.get(e.id) }))
      .filter((x) => x.inp && x.inp.unmarkedDays > 0);
    const noAttendanceAtAll = periodInputs.size > 0 && [...periodInputs.values()].every((i) => !i.attendanceTracked);

    // Overtime comes from the overtime module's table
    let overtimeReady = true;
    try {
      await this.prisma.$queryRawUnsafe('SELECT 1 FROM overtime_records LIMIT 1');
    } catch {
      overtimeReady = false;
    }

    const pendingLeaves = await this.prisma.leaveRequest.findMany({
      where: {
        companyId: run.companyId,
        status: 'PENDING',
        startDate: { lte: period.endDate },
        endDate: { gte: period.startDate },
      },
      include: { employee: true },
    });

    const checks = [
      {
        id: 'chk-salary',
        category: 'SALARY',
        severity: 'WARNING',
        title: 'Active Salary Structure Assignment',
        description: 'Employees without a salary effective for this period are skipped by the payroll calculation.',
        affectedCount: missingSalary.length,
        isResolved: missingSalary.length === 0,
        fixLabel: 'Assign salary',
        affectedEmployees: missingSalary.map((e) => ({
          id: e.id,
          employeeId: e.id,
          name: `${e.firstName} ${e.lastName}`,
          code: e.employeeCode || `EMP-${e.id.slice(-4).toUpperCase()}`,
          detail: 'No salary assignment effective for this period; no payslip will be generated',
          fixPath: '/payroll/structure',
        })),
      },
      {
        id: 'chk-salary-values',
        category: 'SALARY',
        severity: 'CRITICAL',
        title: 'Implausible Salary Figures',
        description: 'Salary amounts that cannot be a real monthly salary must be corrected before calculating wages.',
        affectedCount: implausibleSalary.length,
        isResolved: implausibleSalary.length === 0,
        fixLabel: 'Correct salary',
        affectedEmployees: implausibleSalary.map(({ e, detail }) => ({
          id: e.id,
          employeeId: e.id,
          name: `${e.firstName} ${e.lastName}`,
          code: e.employeeCode || `EMP-${e.id.slice(-4).toUpperCase()}`,
          detail,
          fixPath: `/employees/detail/${e.id}`,
        })),
      },
      {
        id: 'chk-attendance-unmarked',
        category: 'ATTENDANCE',
        severity: 'WARNING',
        title: noAttendanceAtAll ? 'No Attendance Recorded For This Period' : 'Working Days Without Attendance',
        description: `${noAttendanceAtAll ? 'No attendance was recorded for anyone in this period. ' : ''}Working days with no attendance and no approved leave are ${unmarkedAsLop ? 'deducted as loss of pay' : 'paid as if present'} (Pay Cycle Policy > Payroll controls).`,
        affectedCount: unmarked.length,
        isResolved: unmarked.length === 0,
        fixLabel: 'Mark attendance',
        affectedEmployees: unmarked.map(({ e, inp }) => ({
          id: e.id,
          employeeId: e.id,
          name: `${e.firstName} ${e.lastName}`,
          code: e.employeeCode || `EMP-${e.id.slice(-4).toUpperCase()}`,
          detail: `${inp!.unmarkedDays} of ${inp!.workingDays} working day(s) not marked: ${unmarkedAsLop ? 'counted as LOP' : 'paid as present'}`,
          fixPath: '/attendance-leave/register',
        })),
      },
      {
        id: 'chk-overtime-setup',
        category: 'ATTENDANCE',
        severity: 'WARNING',
        title: 'Overtime Module Not Set Up',
        description: 'The overtime tables do not exist, so approved overtime cannot be paid. Run backend/migrate-overtime.js and migrate-overtime-policies.js.',
        affectedCount: 0,
        isResolved: overtimeReady,
        fixLabel: 'Open overtime',
        affectedEmployees: [],
      },
      {
        id: 'chk-bank',
        category: 'BANK',
        severity: 'WARNING',
        title: 'Disbursement Bank Account & IFSC Validation',
        description: 'Employees without bank account and IFSC details are left out of the bank transfer file and must be paid another way.',
        affectedCount: missingBank.length,
        isResolved: missingBank.length === 0,
        fixLabel: 'Add bank details',
        affectedEmployees: missingBank.map((e) => ({
          id: e.id,
          employeeId: e.id,
          name: `${e.firstName} ${e.lastName}`,
          code: e.employeeCode || `EMP-${e.id.slice(-4).toUpperCase()}`,
          detail: !e.bankAccountNumber && !e.bankIfscCode
            ? 'Missing bank account number and IFSC code'
            : !e.bankAccountNumber ? 'Missing bank account number' : 'Missing IFSC code',
          fixPath: `/employees/detail/${e.id}`,
        })),
      },
      {
        id: 'chk-pan',
        category: 'PAN',
        severity: 'WARNING',
        title: 'Statutory PAN & Tax Filing Verification',
        description: 'Permanent Account Number (PAN) is required for statutory Form 16 and TDS compliance.',
        affectedCount: missingPan.length,
        isResolved: missingPan.length === 0,
        fixLabel: 'Add PAN',
        affectedEmployees: missingPan.map((e) => ({
          id: e.id,
          employeeId: e.id,
          name: `${e.firstName} ${e.lastName}`,
          code: e.employeeCode || `EMP-${e.id.slice(-4).toUpperCase()}`,
          detail: 'Missing PAN: TDS is deducted at 20% where tax is due (Section 206AA)',
          fixPath: `/employees/detail/${e.id}`,
        })),
      },
      {
        id: 'chk-attendance',
        category: 'ATTENDANCE',
        severity: 'WARNING',
        title: 'Pending Leave Approvals & LOP Lock',
        description: 'Unapproved leave requests in this period will skew loss of pay (LOP) deductions.',
        affectedCount: pendingLeaves.length,
        isResolved: pendingLeaves.length === 0,
        fixLabel: 'Approve or reject',
        affectedEmployees: pendingLeaves.map((l) => ({
          id: l.id,
          employeeId: l.employeeId,
          fixPath: '/attendance-leave/leave',
          name: l.employee ? `${l.employee.firstName} ${l.employee.lastName}` : 'Employee',
          code: l.employee?.employeeCode || 'EMP',
          detail: `Pending leave approval: ${l.totalDays} day(s) from ${l.startDate.toISOString().split('T')[0]} to ${l.endDate.toISOString().split('T')[0]}`,
        })),
      },
    ];
    return run.runType === RUN_TYPES.REGULAR
      ? checks
      : checks.filter((c) => c.id === 'chk-bank' || c.id === 'chk-pan' || c.id === 'chk-overtime-setup');
  }

  async getAttendanceLop(id: string, tenantCompanyId?: string) {
    const run = await this.findById(id, tenantCompanyId);
    if (run.runType !== RUN_TYPES.REGULAR) return [];
    const settings = await this.settings.get(run.companyId);
    const period = this.periodOf(run, settings);
    const population = await this.resolvePopulation(run, period);
    const inputs = await this.buildInputs(run, period, population);
    const lopAdjustments = await this.computeLopAdjustments(run, settings, [...population.keys()]);

    return [...population.values()].map((member) => {
      const inp = inputs.get(member.employeeId)!;
      return {
        id: `att-${member.employeeId}`,
        employeeId: member.employeeId,
        employeeCode: member.employeeCode,
        name: member.name,
        department: member.department,
        totalCalendarDays: inp.totalDays,
        employedDays: inp.employedDays,
        notEmployedDays: inp.totalDays - inp.employedDays,
        payableDays: inp.paidDays,
        presentDays: inp.presentDays,
        paidLeaves: inp.paidLeaves,
        absentDays: inp.absentDays,
        unpaidLeaveDays: inp.unpaidLeaveDays,
        lopAutoDays: inp.lopAutoDays,
        lopDays: inp.lopDays,
        isLopOverridden: inp.isLopOverridden,
        weeklyOffs: inp.weeklyOffs,
        holidays: inp.holidays,
        workingDays: inp.workingDays,
        unmarkedDays: inp.unmarkedDays,
        attendanceTracked: inp.attendanceTracked,
        unmarkedPolicy: settings.processControls.unmarkedAttendance,
        attendanceFinalized: run.status !== PayrollRunStatus.DRAFT,
        proRataFactor: inp.proRataFactor,
        isHeld: inp.isHeld,
        holdReason: inp.holdReason ?? undefined,
        // Last month's LOP changed after it was paid (settled in this run)
        prevLopAdjustmentDays: lopAdjustments.get(member.employeeId)?.days ?? 0,
        prevLopAdjustmentAmount: lopAdjustments.get(member.employeeId)?.amount ?? 0,
      };
    });
  }

  async getVariableInputs(id: string, tenantCompanyId?: string) {
    const run = await this.findById(id, tenantCompanyId);
    const period = await this.periodFor(run);
    const population = await this.resolvePopulation(run, period);
    const inputs = await this.buildInputs(run, period, population);

    return [...population.values()].map((member) => {
      const inp = inputs.get(member.employeeId)!;
      return {
        id: `var-${member.employeeId}`,
        employeeId: member.employeeId,
        employeeCode: member.employeeCode,
        name: member.name,
        department: member.department,
        overtimeHours: inp.overtimeHours,
        overtimeAutoAmount: inp.overtimeAutoAmount,
        overtimeAmount: inp.overtimeAmount,
        isOvertimeOverridden: inp.isOvertimeOverridden,
        performanceBonus: inp.performanceBonus,
        salesIncentive: inp.salesIncentive,
        revisionArrears: inp.revisionArrears,
        oneTimeEarnings: inp.oneTimeEarnings,
        oneTimeDeductions: inp.oneTimeDeductions,
        loanEmiDeduction: inp.loanEmiDeduction,
        reimbursementPayout: inp.reimbursementPayout,
        reimbursementClaims: inp.reimbursementClaims,
      };
    });
  }

  /**
   * Exits to settle with this run: last working day in the period, or earlier
   * exits whose settlement has not been disbursed yet.
   */
  async getFnfRecords(id: string, tenantCompanyId?: string) {
    const run = await this.findById(id, tenantCompanyId);
    const settings = await this.settings.get(run.companyId);
    const period = this.periodOf(run, settings);
    const gratuityCfg = settings.statutory.gratuity;

    const exits = await this.prisma.employeeExit.findMany({
      where: {
        employee: { companyId: run.companyId },
        status: { notIn: IGNORED_EXIT_STATUSES },
        lastWorkingDay: { lte: period.endDate },
      },
      include: {
        employee: {
          include: {
            department: true,
            designation: true,
            salaryAssignments: {
              where: { status: { in: ['ACTIVE', 'HISTORICAL'] } },
              orderBy: { effectiveFrom: 'desc' },
              take: 1,
              include: { details: { include: { salaryComponent: true } } },
            },
            leaveBalances: {
              include: { leaveType: { select: { code: true, name: true } } },
            },
          },
        },
        fnfSettlement: true,
      },
      orderBy: { resignationDate: 'desc' },
    });

    const DAY_MS = 24 * 60 * 60 * 1000;
    const daysBetween = (a: Date, b: Date) => Math.floor((b.getTime() - a.getTime()) / DAY_MS);

    // Exits already paid through another F&F run
    const settledRows = exits.length
      ? await this.prisma.payslipComponent.findMany({
          where: {
            sourceRef: { in: exits.map((ex) => `${FNF_REF}${ex.id}`) },
            payslip: { payrollRunId: { not: run.id } },
          },
          select: { sourceRef: true, payslip: { select: { payrollRunId: true } } },
        })
      : [];
    const settledIn = new Map(settledRows.map((r) => [(r.sourceRef || '').slice(FNF_REF.length), r.payslip.payrollRunId]));

    return exits
      .filter((ex) => {
        const lwd = ex.adjustedLwd ?? ex.lastWorkingDay;
        const settled = ['DISBURSED', 'PAID'].includes(ex.fnfSettlement?.status || '');
        return lwd >= period.startDate || !settled;
      })
      .map((ex) => {
        const s = ex.fnfSettlement;
        const emp = ex.employee;
        const lwd = ex.adjustedLwd ?? ex.lastWorkingDay;

        // Last drawn basic + DA, from the salary in force or the employee profile
        const details = emp?.salaryAssignments?.[0]?.details ?? [];
        const basicFromStructure = details
          .filter((d) => ['BASIC', 'DA'].includes((d.salaryComponent.code || '').toUpperCase()))
          .reduce((sum, d) => sum + d.monthlyAmount, 0);
        const lastBasic = basicFromStructure || emp?.basicSalary || 0;
        const monthlyGross =
          details
            .filter((d) => d.salaryComponent.type === SalaryComponentType.EARNING)
            .reduce((sum, d) => sum + d.monthlyAmount, 0) ||
          emp?.grossSalary ||
          0;

        // Gratuity: (basic x 15 / 26) per completed year; a part year over six
        // months counts as a full year. Payable after the minimum service
        // (4 years 240 days satisfies a 5-year requirement).
        let gratuityAmount = 0;
        let serviceYears = 0;
        if (gratuityCfg.enabled && emp?.dateOfJoining && lastBasic > 0) {
          const serviceDays = Math.max(0, daysBetween(emp.dateOfJoining, lwd) + 1);
          serviceYears = Math.floor(serviceDays / 365) + (serviceDays % 365 > 182 ? 1 : 0);
          const minDays = (gratuityCfg.minYearsRequired - 1) * 365 + 240;
          if (serviceDays >= minDays) {
            gratuityAmount = Math.min(
              gratuityCfg.statutoryCeiling,
              Math.round(((lastBasic * gratuityCfg.formulaDays) / gratuityCfg.monthDenominator) * serviceYears),
            );
          }
        }

        // Leave encashment: unused earned / privilege leave at basic / 26 per day
        const lwdYear = lwd.getUTCFullYear();
        const encashableDays = (emp?.leaveBalances ?? [])
          .filter((b) => b.year === lwdYear)
          .filter((b) => {
            const code = (b.leaveType?.code || '').toUpperCase();
            return ['EL', 'PL', 'AL'].includes(code) || /earned|privilege|annual/i.test(b.leaveType?.name || '');
          })
          .reduce((sum, b) => sum + Math.max(0, b.allocated - b.used), 0);
        const computedEncashment = Math.round((lastBasic / 26) * encashableDays);

        const required = ex.noticePeriodDays || 0;
        const served = ex.resignationDate ? Math.max(0, daysBetween(ex.resignationDate, lwd)) : required;
        const shortfallDays = Math.max(0, required - served);

        const proRatedSalary = s?.salaryPayable ?? 0;
        // The exit module's settlement wins when it has an amount; otherwise use the computed one
        const leaveEncashmentAmount = s?.leaveEncashment ? s.leaveEncashment : computedEncashment;
        const bonusAmount = s?.incentives ?? 0;
        const settlementEarnings = s?.grossPayable
          ? s.grossPayable + (s.leaveEncashment ? 0 : computedEncashment)
          : proRatedSalary + leaveEncashmentAmount + bonusAmount;
        const totalEarnings = settlementEarnings + gratuityAmount;
        // Recover notice shortfall at gross per calendar day unless the settlement says otherwise
        const noticePayRecoveryAmount =
          s?.noticeRecovery ?? Math.round((monthlyGross / 30) * shortfallDays);
        const outstandingLoanBalance = s?.loanAdvanceRecovery ?? 0;
        const assetRecovery = s?.assetRecovery ?? 0;
        const totalRecoveries =
          s?.totalDeductions ?? noticePayRecoveryAmount + outstandingLoanBalance + assetRecovery;
        const netSettlementPayable = Math.max(0, totalEarnings - totalRecoveries);

        let settlementStatus: 'DRAFT' | 'APPROVED' | 'DISBURSED' = 'DRAFT';
        if (s?.status === 'APPROVED') settlementStatus = 'APPROVED';
        else if (s?.status === 'DISBURSED' || s?.status === 'PAID') settlementStatus = 'DISBURSED';

        return {
          id: ex.id,
          employeeId: ex.employeeId,
          employeeCode: emp?.employeeCode || 'EMP',
          name: emp ? `${emp.firstName} ${emp.lastName}` : 'Exiting Employee',
          department: emp?.department?.name || 'General',
          designation: emp?.designation?.title || 'Staff',
          joiningDate: emp?.dateOfJoining ? dayKey(emp.dateOfJoining) : 'N/A',
          resignationDate: ex.resignationDate ? dayKey(ex.resignationDate) : '',
          lastWorkingDay: dayKey(lwd),
          noticePeriodRequiredDays: required,
          noticePeriodServedDays: Math.min(served, required),
          shortfallDays,
          serviceYears,
          proRatedSalary,
          leaveEncashmentDays: round2(encashableDays),
          leaveEncashmentAmount,
          noticePayRecoveryAmount,
          gratuityAmount,
          bonusAmount,
          outstandingLoanBalance,
          // TDS settled on the leaver's final payslip in this run
          finalTds: run.payslips.find((p) => p.employeeId === ex.employeeId)?.tds ?? 0,
          totalEarnings,
          totalRecoveries,
          netSettlementPayable,
          settlementStatus,
          settledInRunId: settledIn.get(ex.id) ?? null,
          paymentMode: 'BANK_TRANSFER' as const,
        };
      });
  }

  /**
   * Salary disbursement list for an approved or paid run. Held salaries, zero
   * net pay and employees without bank details are reported as exceptions.
   */
  async getBankTransfer(id: string, tenantCompanyId?: string) {
    const run = await this.findById(id, tenantCompanyId);
    if (run.status !== PayrollRunStatus.APPROVED && run.status !== PayrollRunStatus.PAID) {
      throw new BadRequestException('The bank transfer file is available once the payroll run is APPROVED');
    }
    const payslips = await this.prisma.payslip.findMany({
      where: { payrollRunId: id },
      include: {
        employee: {
          select: {
            employeeCode: true,
            firstName: true,
            lastName: true,
            bankName: true,
            bankAccountNumber: true,
            bankIfscCode: true,
            bankAccountHolderName: true,
          },
        },
      },
      orderBy: { employee: { employeeCode: 'asc' } },
    });

    type BankRow = {
      payslipId: string;
      employeeId: string;
      employeeCode: string;
      name: string;
      netPay: number;
      beneficiaryName: string;
      bankName: string;
      accountNumber: string;
      ifsc: string;
      narration: string;
      releasedHold: boolean;
    };
    const rows: BankRow[] = [];
    const exceptions: Array<{ payslipId: string; employeeId: string; employeeCode: string; name: string; netPay: number; reason: string }> = [];
    for (const p of payslips) {
      const e = p.employee;
      const base = {
        payslipId: p.id,
        employeeId: p.employeeId,
        employeeCode: e.employeeCode,
        name: `${e.firstName} ${e.lastName}`,
        netPay: p.netPay,
      };
      if (p.isHeld) {
        exceptions.push({ ...base, reason: `Salary on hold${p.holdReason ? `: ${p.holdReason}` : ''}` });
      } else if (p.netPay <= 0) {
        exceptions.push({ ...base, reason: 'Net pay is zero' });
      } else if (!e.bankAccountNumber || !e.bankIfscCode) {
        exceptions.push({ ...base, reason: 'Missing bank account number or IFSC code' });
      } else {
        rows.push({
          ...base,
          beneficiaryName: e.bankAccountHolderName || `${e.firstName} ${e.lastName}`,
          bankName: e.bankName || '',
          accountNumber: e.bankAccountNumber,
          ifsc: e.bankIfscCode.toUpperCase(),
          narration: `SALARY ${String(run.month).padStart(2, '0')}/${run.year}`,
          releasedHold: !!p.holdReleasedAt,
        });
      }
    }

    return {
      runId: run.id,
      month: run.month,
      year: run.year,
      status: run.status,
      totalAmount: rows.reduce((sum, r) => sum + r.netPay, 0),
      rows,
      exceptions,
    };
  }

}
