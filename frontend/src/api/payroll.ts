import { apiClient } from '@/lib/api-client';
import type { EmployeeSalaryComponent, PayrollRun, PayrollRunType, Payslip, PayrollRunStatus, SalaryComponent } from './types';

export const salaryComponentsApi = {
  list: async (companyId?: string, search?: string, type?: string) =>
    (await apiClient.get<SalaryComponent[]>('/payroll/salary-components', { params: { companyId, search, type } })).data,
  create: async (payload: Partial<SalaryComponent>) =>
    (await apiClient.post<SalaryComponent>('/payroll/salary-components', payload)).data,
  update: async (id: string, payload: Partial<SalaryComponent>) =>
    (await apiClient.patch<SalaryComponent>(`/payroll/salary-components/${id}`, payload)).data,
  remove: async (id: string) => (await apiClient.delete(`/payroll/salary-components/${id}`)).data,
};

export const salaryTemplatesApi = {
  list: async (companyId?: string) =>
    (await apiClient.get<any[]>('/payroll/salary-templates', { params: { companyId } })).data,
  get: async (id: string) =>
    (await apiClient.get<any>(`/payroll/salary-templates/${id}`)).data,
  create: async (payload: any) =>
    (await apiClient.post<any>('/payroll/salary-templates', payload)).data,
  update: async (id: string, payload: any) =>
    (await apiClient.put<any>(`/payroll/salary-templates/${id}`, payload)).data,
  remove: async (id: string) =>
    (await apiClient.delete(`/payroll/salary-templates/${id}`)).data,
};

export const salaryAssignmentsApi = {
  list: async (companyId?: string, employeeId?: string, status?: string) =>
    (await apiClient.get<any[]>('/payroll/salary-assignments', { params: { companyId, employeeId, status } })).data,
  listRevisions: async (companyId?: string) =>
    (await apiClient.get<any[]>('/payroll/salary-assignments/revisions', { params: { companyId } })).data,
  get: async (id: string) =>
    (await apiClient.get<any>(`/payroll/salary-assignments/${id}`)).data,
  assign: async (payload: any) =>
    (await apiClient.post<any>('/payroll/salary-assignments', payload)).data,
  update: async (id: string, payload: any) =>
    (await apiClient.put<any>(`/payroll/salary-assignments/${id}`, payload)).data,
  remove: async (id: string) =>
    (await apiClient.delete<any>(`/payroll/salary-assignments/${id}`)).data,
};

export const salaryStructureApi = {
  list: async (employeeId: string) =>
    (await apiClient.get<EmployeeSalaryComponent[]>('/payroll/salary-structure', { params: { employeeId } })).data,
  assign: async (payload: { employeeId: string; salaryComponentId: string; monthlyAmount: number; effectiveFrom: string }) =>
    (await apiClient.post<EmployeeSalaryComponent>('/payroll/salary-structure', payload)).data,
  remove: async (id: string) => (await apiClient.delete(`/payroll/salary-structure/${id}`)).data,
};

export const payrollRunsApi = {
  list: async (companyId?: string) => (await apiClient.get<PayrollRun[]>('/payroll/runs', { params: { companyId } })).data,
  get: async (id: string) => (await apiClient.get<PayrollRun>(`/payroll/runs/${id}`)).data,
  create: async (payload: { companyId: string; month: number; year: number; runType?: PayrollRunType; title?: string }) =>
    (await apiClient.post<PayrollRun>('/payroll/runs', payload)).data,
  update: async (id: string, payload: { title: string }) =>
    (await apiClient.patch<PayrollRun>(`/payroll/runs/${id}`, payload)).data,
  process: async (id: string) => (await apiClient.post<PayrollRun>(`/payroll/runs/${id}/process`)).data,
  remove: async (id: string) => (await apiClient.delete<any>(`/payroll/runs/${id}`)).data,
  /** A reason is required when reverting to an earlier status */
  updateStatus: async (id: string, status: PayrollRunStatus, reason?: string) =>
    (await apiClient.patch<PayrollRun>(`/payroll/runs/${id}/status`, { status, reason })).data,
  publish: async (id: string) => (await apiClient.post<PayrollRun>(`/payroll/runs/${id}/publish`)).data,
  releaseHold: async (id: string, payslipId: string, reason?: string) =>
    (await apiClient.post(`/payroll/runs/${id}/payslips/${payslipId}/release`, { reason })).data,
  getAudit: async (id: string) => (await apiClient.get<PayrollAuditEntry[]>(`/payroll/runs/${id}/audit`)).data,
  getVariance: async (id: string) => (await apiClient.get<PayrollVariance>(`/payroll/runs/${id}/variance`)).data,
  getRegister: async (id: string) => (await apiClient.get<SalaryRegister>(`/payroll/runs/${id}/register`)).data,
  getStatutory: async (id: string) => (await apiClient.get<StatutoryOutputs>(`/payroll/runs/${id}/statutory`)).data,
  getJournal: async (id: string) => (await apiClient.get<PayrollJournal>(`/payroll/runs/${id}/journal`)).data,
  getDiagnostics: async (runId: string) =>
    (await apiClient.get<any[]>(`/payroll/runs/${runId}/pre-run-checklist`)).data,
  getAttendanceLop: async (runId: string) =>
    (await apiClient.get<any[]>(`/payroll/runs/${runId}/attendance-lop`)).data,
  getVariableInputs: async (runId: string) =>
    (await apiClient.get<any[]>(`/payroll/runs/${runId}/variable-inputs`)).data,
  getFnfRecords: async (runId: string) =>
    (await apiClient.get<any[]>(`/payroll/runs/${runId}/fnf-records`)).data,
  getBankTransfer: async (runId: string) =>
    (await apiClient.get<BankTransferData>(`/payroll/runs/${runId}/bank-transfer`)).data,
  saveInput: async (runId: string, employeeId: string, payload: PayrollRunInputPatch) =>
    (await apiClient.put<{ runStatus: PayrollRunStatus; requiresRecalculation: boolean }>(
      `/payroll/runs/${runId}/inputs/${employeeId}`,
      payload,
    )).data,
};

export interface PayrollAuditEntry {
  id: string;
  action: string;
  fromStatus: string | null;
  toStatus: string | null;
  actor: string | null;
  reason: string | null;
  details: any;
  createdAt: string;
}

export interface PayrollVariance {
  runId: string;
  comparedWith: { runId: string; label: string } | null;
  thresholdPercent: number;
  totals: { net: number; previousNet: number; flagged: number; newInPayroll: number; notInThisRun: number };
  rows: Array<{
    employeeId: string;
    employeeCode: string;
    name: string;
    grossPay: number;
    netPay: number;
    previousGross: number | null;
    previousNet: number | null;
    varianceAmount: number;
    variancePercentage: number;
    flags: string[];
  }>;
  notInThisRun: Array<{ employeeId: string; employeeCode: string; name: string; previousNet: number }>;
}

export interface SalaryRegister {
  run: { id: string; month: number; year: number; runType: string; title: string | null; status: string };
  earningColumns: string[];
  deductionColumns: string[];
  rows: Array<{
    employeeCode: string;
    name: string;
    department: string;
    designation: string;
    pan: string;
    uan: string;
    bankAccount: string;
    ifsc: string;
    totalDays: number;
    paidDays: number;
    lopDays: number;
    earnings: Record<string, number>;
    deductions: Record<string, number>;
    grossEarnings: number;
    totalDeductions: number;
    netPay: number;
    employerPf: number;
    employerEdliAdmin: number;
    employerEsi: number;
    employerLwf: number;
    costToCompany: number;
    taxRegime: string;
    onHold: boolean;
  }>;
}

export interface StatutoryOutputs {
  run: { id: string; month: number; year: number; label: string; runType: string };
  company: { name?: string; tan: string | null };
  pf: {
    dueDate: string;
    members: number;
    missingUan: string[];
    challan: { ac1EmployeeShare: number; ac1EmployerShare: number; ac2AdminCharges: number; ac10Pension: number; ac21Edli: number; total: number };
    ecrRows: Array<{ uan: string; name: string; grossWages: number; epfWages: number; epsWages: number; edliWages: number; epfContribution: number; epsContribution: number; epfEpsDifference: number; ncpDays: number }>;
    ecrText: string;
  };
  esi: {
    dueDate: string;
    members: number;
    missingIpNumber: string[];
    totals: { employee: number; employer: number; total: number };
    rows: Array<{ ipNumber: string; name: string; daysPaid: number; wages: number; employeeContribution: number; employerContribution: number; reasonCode: number }>;
  };
  professionalTax: { total: number; byState: Array<{ state: string; employees: number; amount: number }>; note: string };
  tds: { section: string; challan: string; dueDate: string; employees: number; total: number };
  lwf: { employee: number; employer: number; total: number };
}

export interface PayrollJournal {
  run: { id: string; month: number; year: number; label: string; title: string | null };
  narration: string;
  lines: Array<{ account: string; debit: number; credit: number }>;
  totalDebit: number;
  totalCredit: number;
  balanced: boolean;
}

export interface BankTransferRow {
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
  /** Salary released from hold after the run was approved */
  releasedHold?: boolean;
}

export interface BankTransferData {
  runId: string;
  month: number;
  year: number;
  status: PayrollRunStatus;
  totalAmount: number;
  rows: BankTransferRow[];
  exceptions: Array<{ payslipId: string; employeeId: string; employeeCode: string; name: string; netPay: number; reason: string }>;
}

/**
 * Company payroll settings document. Section shapes match the Salary Structure
 * settings screens (StatutorySettingsData, tax policy, tax slabs, salary cycle).
 */
export interface PayrollSettingsDoc {
  statutory: any;
  taxPolicy: any;
  taxSlabs: Record<string, any>;
  salaryCycle: {
    startDay: number;
    startMonthOffset: 'PREVIOUS_MONTH' | 'SAME_MONTH';
    endDay: number;
    payDay: number;
    payMonthOffset: 'SAME_MONTH' | 'NEXT_MONTH';
  };
  processControls: {
    enforceSequence: boolean;
    requireDifferentApprover: boolean;
    varianceThresholdPercent: number;
    autoPublishOnPaid: boolean;
    unmarkedAttendance: 'PAY' | 'LOP';
  };
}

export type PayrollSettingsSection = keyof PayrollSettingsDoc;

export const payrollSettingsApi = {
  get: async (companyId?: string) =>
    (await apiClient.get<PayrollSettingsDoc>('/payroll/settings', { params: { companyId } })).data,
  update: async (companyId: string | undefined, patch: Partial<PayrollSettingsDoc>) =>
    (await apiClient.put<PayrollSettingsDoc>('/payroll/settings', patch, { params: { companyId } })).data,
  reset: async (companyId: string | undefined, section?: PayrollSettingsSection) =>
    (await apiClient.delete<PayrollSettingsDoc>('/payroll/settings', { params: { companyId, section } })).data,
};

export interface TaxDeclarationRow {
  employeeId: string;
  employeeCode: string;
  name: string;
  department: string;
  panNumber: string | null;
  financialYear: string;
  regime: 'NEW' | 'OLD' | null;
  effectiveRegime: 'NEW' | 'OLD';
  sec80C: number;
  sec80D: number;
  hraExemption: number;
  homeLoanInterest: number;
  otherDeductions: number;
  previousEmployerIncome: number;
  previousEmployerTds: number;
  openingTaxableIncome: number;
  openingTds: number;
  openingPf: number;
  openingPt: number;
  updatedAt: string | null;
}

export interface Form24QData {
  deductor: { name: string; tan: string | null; pan: string | null; registeredAddress: string | null; city: string | null; state: string | null; pincode: string | null };
  financialYear: string;
  quarter: number;
  months: string[];
  monthsWithoutFinalRun: string[];
  totals: { employees: number; amountPaid: number; tdsDeducted: number; withoutPan: number };
  employees: Array<{ employeeId: string; employeeCode: string; name: string; pan: string; amountPaid: number; tdsDeducted: number }>;
  entries: Array<{
    employeeId: string;
    employeeCode: string;
    name: string;
    pan: string;
    month: number;
    year: number;
    period: string;
    paymentDate: string | null;
    amountPaid: number;
    tdsDeducted: number;
    taxRegime: string | null;
    higherRateReason: string | null;
  }>;
}

export interface Form16Data {
  deductor: Form24QData['deductor'];
  financialYear: string;
  assessmentYear: string;
  employee: { id: string; code: string; name: string; pan: string | null; designation: string | null };
  regime: 'NEW' | 'OLD';
  monthsIncluded: number;
  partB: {
    salaryThisEmployer: number;
    previousEmployerSalary: number;
    grossSalary: number;
    hraExemption: number;
    standardDeduction: number;
    professionalTax: number;
    incomeChargeable: number;
    homeLoanInterest: number;
    chapterVIA: { sec80C: number; sec80D: number; other: number };
    chapterVIATotal: number;
    totalIncome: number;
    taxOnTotalIncome: number;
    rebate87A: number;
    surcharge: number;
    cess: number;
    taxPayable: number;
    tdsThisEmployer: number;
    tdsPreviousEmployer: number;
    balance: number;
  };
  quarters: Array<{ quarter: number; amountPaid: number; tdsDeducted: number }>;
}

export const taxReportsApi = {
  form24Q: async (financialYear: string, quarter: number, companyId?: string) =>
    (await apiClient.get<Form24QData>('/payroll/tax-reports/24q', { params: { financialYear, quarter, companyId } })).data,
  form16: async (employeeId: string, financialYear: string, companyId?: string) =>
    (await apiClient.get<Form16Data>(`/payroll/tax-reports/form16/${employeeId}`, { params: { financialYear, companyId } })).data,
};

export type TaxDeclarationPatch = Partial<
  Pick<
    TaxDeclarationRow,
    | 'regime'
    | 'sec80C'
    | 'sec80D'
    | 'hraExemption'
    | 'homeLoanInterest'
    | 'otherDeductions'
    | 'previousEmployerIncome'
    | 'previousEmployerTds'
    | 'openingTaxableIncome'
    | 'openingTds'
    | 'openingPf'
    | 'openingPt'
  >
>;

export const taxDeclarationsApi = {
  list: async (financialYear: string, companyId?: string) =>
    (await apiClient.get<TaxDeclarationRow[]>('/payroll/tax-declarations', { params: { financialYear, companyId } })).data,
  save: async (employeeId: string, financialYear: string, patch: TaxDeclarationPatch, companyId?: string) =>
    (await apiClient.put(`/payroll/tax-declarations/${employeeId}`, { financialYear, ...patch }, { params: { companyId } })).data,
};

/** Partial per-employee run input. null on an override reverts to the derived value. */
export interface PayrollRunInputPatch {
  lopDaysOverride?: number | null;
  overtimeAmountOverride?: number | null;
  performanceBonus?: number;
  salesIncentive?: number;
  revisionArrears?: number;
  oneTimeEarnings?: number;
  oneTimeDeductions?: number;
  loanEmiDeduction?: number;
  isHeld?: boolean;
  holdReason?: string | null;
}

export const payslipsApi = {
  list: async (params: { payrollRunId?: string; employeeId?: string; companyId?: string }) =>
    (await apiClient.get<Payslip[]>('/payroll/payslips', { params })).data,
  get: async (id: string) => (await apiClient.get<Payslip>(`/payroll/payslips/${id}`)).data,
};
