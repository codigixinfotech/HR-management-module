// ============================================================================
// EHCM Payroll Module - Sub-Module 2: Payroll Processing Types
// ============================================================================

export type PayrollRunType = 'REGULAR' | 'OFF_CYCLE' | 'FNF';

export type PayrollRunStatus =
  | 'DRAFT'
  | 'CALCULATED'
  | 'UNDER_REVIEW'
  | 'APPROVED'
  | 'LOCKED'
  | 'PAID';

export interface SalaryCycleConfig {
  startDay: number; // 1 to 31
  startMonthOffset: 'PREVIOUS_MONTH' | 'SAME_MONTH';
  endDay: number; // 1 to 31, or 0 for last day of month
  payDay: number; // 1 to 31, or 0 for last day of month
  payMonthOffset: 'SAME_MONTH' | 'NEXT_MONTH';
}

export interface PayrollRunItem {
  id: string;
  runCode: string;
  month: number;
  monthName: string;
  year: number;
  runType: PayrollRunType;
  title: string;
  status: PayrollRunStatus;
  headcount: number;
  totalGross: number;
  totalDeductions: number;
  totalNet: number;
  totalEmployerCost: number;
  startDate?: string;
  endDate?: string;
  payDate?: string;
  cycleScheme?: SalaryCycleScheme;
  totalCycleDays?: number;
  calculatedAt?: string;
  calculatedBy?: string;
  approvedAt?: string;
  approvedBy?: string;
  lockedAt?: string;
  lockedBy?: string;
  paidAt?: string;
  paidBy?: string;
  isBankTransferDone?: boolean;
  /** Off-cycle / F&F runs are numbered within their month */
  sequence?: number;
  payslipsPublishedAt?: string;
  payslipsPublishedBy?: string;
}

export interface PreRunCheckItem {
  id: string;
  category: 'SALARY' | 'BANK' | 'PAN' | 'ATTENDANCE' | 'EMPLOYEE';
  severity: 'CRITICAL' | 'WARNING' | 'INFO';
  title: string;
  description: string;
  affectedCount: number;
  affectedEmployees: Array<{
    id: string;
    employeeId?: string;
    name: string;
    code: string;
    detail: string;
    /** Screen where the problem is fixed, e.g. the employee profile */
    fixPath?: string;
  }>;
  /** Label for the fix action, e.g. "Add bank details" */
  fixLabel?: string;
  /** True only when the server finds no affected employees */
  isResolved: boolean;
  /** A warning the payroll admin chose to proceed with (never set for critical items) */
  acknowledged?: boolean;
}

export interface AttendanceLopRecord {
  id: string;
  employeeId: string;
  employeeCode: string;
  name: string;
  department: string;
  totalCalendarDays: number;
  employedDays?: number;
  notEmployedDays?: number; // before joining / after last working day
  payableDays: number;
  presentDays: number;
  paidLeaves: number;
  absentDays?: number;
  unpaidLeaveDays?: number;
  lopAutoDays?: number; // derived from attendance + unpaid leave
  isLopOverridden?: boolean;
  lopDays: number;
  weeklyOffs: number;
  holidays: number;
  attendanceFinalized: boolean;
  /** Employed days that are not weekly offs or holidays */
  workingDays?: number;
  /** Working days with no attendance record and no approved leave */
  unmarkedDays?: number;
  attendanceTracked?: boolean;
  /** How unmarked days are treated: PAY (as present) or LOP */
  unmarkedPolicy?: 'PAY' | 'LOP';
  proRataFactor: number; // e.g. 28/30 = 0.933
  isHeld?: boolean;
  holdReason?: string;
}

export interface VariableInputRecord {
  id: string;
  employeeId: string;
  employeeCode: string;
  name: string;
  department: string;
  overtimeHours: number;
  overtimeAutoAmount?: number; // from approved overtime records
  overtimeAmount: number;
  isOvertimeOverridden?: boolean;
  performanceBonus: number;
  salesIncentive: number;
  revisionArrears: number;
  oneTimeEarnings: number;
  oneTimeDeductions: number;
  loanEmiDeduction: number;
  reimbursementPayout: number;
  reimbursementClaims?: Array<{ id: string; claimCode: string; title: string; amount: number }>;
}

export interface EmployeePayrollReviewRecord {
  id: string;
  employeeId: string;
  employeeCode: string;
  name: string;
  department: string;
  designation: string;
  grade: string;
  panNumber: string;
  bankAccount: string;
  templateCode: string;
  annualCtc: number;
  monthlyCtc: number;
  paidDays: number;
  lopDays: number;
  basicSalary: number;
  hra: number;
  allowances: number;
  grossPay: number;
  employeePf: number;
  employeeEsi: number;
  professionalTax: number;
  tds: number;
  loanEmi: number;
  otherDeductions: number;
  totalDeductions: number;
  netPay: number;
  employerPf: number;
  employerEsi: number;
  employerGratuity: number;
  totalEmployerCost: number;
  previousMonthNet: number;
  varianceAmount: number;
  variancePercentage: number;
  /** VARIANCE, NEW_IN_PAYROLL, ZERO_NET, LOP, HELD */
  varianceFlags?: string[];
  hasException: boolean;
  exceptionReason?: string;
  isSalaryHeld: boolean;
  holdReason?: string;
}

export interface FnfSettlementRecord {
  id: string;
  employeeId: string;
  employeeCode: string;
  name: string;
  department: string;
  designation: string;
  joiningDate: string;
  resignationDate: string;
  lastWorkingDay: string;
  noticePeriodRequiredDays: number;
  noticePeriodServedDays: number;
  shortfallDays: number;
  proRatedSalary: number;
  leaveEncashmentDays: number;
  leaveEncashmentAmount: number;
  noticePayRecoveryAmount: number;
  gratuityAmount: number;
  bonusAmount: number;
  outstandingLoanBalance: number;
  finalTds: number;
  totalEarnings: number;
  totalRecoveries: number;
  netSettlementPayable: number;
  settlementStatus: 'DRAFT' | 'APPROVED' | 'DISBURSED';
  paymentMode: 'BANK_TRANSFER' | 'CHEQUE' | 'NEFT';
}
