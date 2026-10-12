// ============================================================================
// Company payroll settings: shapes, statutory defaults and pure calculators.
// The shapes match what the Salary Structure settings screens edit, so the
// same document drives both the UI and the payroll engine.
// ============================================================================

export interface PtSlab {
  min: number;
  max: number;
  monthlyTax: number;
  febTax?: number;
}

export interface PtState {
  code: string;
  name: string;
  slabs: PtSlab[];
  /** Women are exempt while monthly gross is at or below this (e.g. Maharashtra). */
  femaleExemptionUpTo?: number;
}

export interface LwfState {
  code: string;
  name: string;
  /** e.g. "Half-Yearly (June/Dec)", "Annual (Dec)", "Monthly" */
  frequency: string;
  /** Amount per deduction, not per month */
  employeeShare: number;
  employerShare: number;
  /** Payroll months (1-12) when LWF is deducted; derived from `frequency` when absent */
  deductionMonths?: number[];
}

export interface StatutorySettings {
  pf: {
    enabled: boolean;
    employeeRate: number;
    employerEpfRate: number;
    employerEpsRate: number;
    edliRate: number;
    adminRate: number;
    wageCeiling: number;
    restrictToWageCeiling: boolean;
    allowVpf: boolean;
    autoEnrollOverCeiling: boolean;
  };
  esi: {
    enabled: boolean;
    employeeRate: number;
    employerRate: number;
    wageCeiling: number;
    disabilityWageCeiling: number;
  };
  professionalTax: {
    enabled: boolean;
    defaultState: string;
    states: PtState[];
  };
  lwf: {
    enabled: boolean;
    states: LwfState[];
  };
  gratuity: {
    enabled: boolean;
    formulaDays: number;
    monthDenominator: number;
    statutoryCeiling: number;
    minYearsRequired: number;
  };
  minimumWages: Array<{
    state: string;
    unskilled: number;
    semiSkilled: number;
    skilled: number;
    highlySkilled: number;
    lastRevised: string;
  }>;
}

export interface TaxSlab {
  min: number;
  max: number;
  rate: number;
}

export interface SurchargeBand {
  /** Surcharge applies to taxable income above this amount. */
  above: number;
  rate: number;
}

export interface RegimeConfig {
  standardDeduction: number;
  /** Taxable income up to which the 87A rebate applies. */
  rebate87ALimit: number;
  /** Maximum rebate amount under 87A. */
  rebate87AMax: number;
  /** New regime: tax above the rebate limit may not exceed the income above it. */
  rebate87AMarginalRelief: boolean;
  cessRate: number;
  slabs: TaxSlab[];
  surcharge: SurchargeBand[];
  sec80CLimit?: number;
  sec80DLimit?: number;
}

export interface FinancialYearTaxConfig {
  fy: string;
  newRegime: RegimeConfig;
  oldRegime: RegimeConfig;
}

export interface TaxPolicy {
  defaultRegime: 'NEW' | 'OLD';
  allowEmployeeRegimeSwitch: boolean;
  regimeSwitchDeadline: string;
  declarationPortalOpen: boolean;
  proofSubmissionDeadline: string;
  autoStandardDeduction: boolean;
  autoRebate87A: boolean;
  cessRate: number;
  tdsRoundingRule: 'NEAREST_1' | 'NEAREST_10' | 'FLOOR' | 'CEIL';
  hraLandlordPanThreshold: number;
  sec80CLimit: number;
  sec80DLimit: number;
  sec80DSeniorLimit: number;
  newRegimeStdDed: number;
  oldRegimeStdDed: number;
}

export interface SalaryCycleConfig {
  startDay: number;
  startMonthOffset: 'PREVIOUS_MONTH' | 'SAME_MONTH';
  /** 0 = last day of month */
  endDay: number;
  /** 0 = last day of month */
  payDay: number;
  payMonthOffset: 'SAME_MONTH' | 'NEXT_MONTH';
}

export interface ProcessControls {
  /** Regular runs must be finished month by month */
  enforceSequence: boolean;
  /** Maker-checker: the person who calculated a run cannot approve it */
  requireDifferentApprover: boolean;
  /** Net pay change vs last month above this is flagged in review */
  varianceThresholdPercent: number;
  /** Publish payslips to employees automatically when a run is marked paid */
  autoPublishOnPaid: boolean;
  /**
   * Working days with no attendance and no approved leave:
   * PAY = paid as present (companies not tracking attendance), LOP = loss of pay.
   */
  unmarkedAttendance: 'PAY' | 'LOP';
}

export interface PayrollSettingsDocument {
  statutory: StatutorySettings;
  taxPolicy: TaxPolicy;
  taxSlabs: Record<string, FinancialYearTaxConfig>;
  salaryCycle: SalaryCycleConfig;
  processControls: ProcessControls;
}

const NO_MAX = 999999999;

export const DEFAULT_STATUTORY: StatutorySettings = {
  pf: {
    enabled: true,
    employeeRate: 12,
    employerEpfRate: 3.67,
    employerEpsRate: 8.33,
    edliRate: 0.5,
    adminRate: 0.5,
    wageCeiling: 15000,
    restrictToWageCeiling: true,
    allowVpf: true,
    autoEnrollOverCeiling: false,
  },
  esi: {
    enabled: true,
    employeeRate: 0.75,
    employerRate: 3.25,
    wageCeiling: 21000,
    disabilityWageCeiling: 25000,
  },
  professionalTax: {
    enabled: true,
    defaultState: 'MH',
    states: [
      {
        code: 'MH',
        name: 'Maharashtra',
        femaleExemptionUpTo: 25000,
        slabs: [
          { min: 0, max: 7500, monthlyTax: 0, febTax: 0 },
          { min: 7501, max: 10000, monthlyTax: 175, febTax: 175 },
          { min: 10001, max: NO_MAX, monthlyTax: 200, febTax: 300 },
        ],
      },
      {
        code: 'KA',
        name: 'Karnataka',
        slabs: [
          { min: 0, max: 24999, monthlyTax: 0 },
          { min: 25000, max: NO_MAX, monthlyTax: 200, febTax: 300 },
        ],
      },
      {
        // Tamil Nadu levies PT half-yearly; these are the half-yearly slabs
        // expressed per month (half-yearly income / 6, half-yearly tax / 6).
        code: 'TN',
        name: 'Tamil Nadu',
        slabs: [
          { min: 0, max: 3500, monthlyTax: 0 },
          { min: 3501, max: 5000, monthlyTax: 30 },
          { min: 5001, max: 7500, monthlyTax: 71 },
          { min: 7501, max: 10000, monthlyTax: 155 },
          { min: 10001, max: 12500, monthlyTax: 171 },
          { min: 12501, max: NO_MAX, monthlyTax: 208 },
        ],
      },
      {
        code: 'TS',
        name: 'Telangana',
        slabs: [
          { min: 0, max: 15000, monthlyTax: 0 },
          { min: 15001, max: 20000, monthlyTax: 150 },
          { min: 20001, max: NO_MAX, monthlyTax: 200 },
        ],
      },
      {
        code: 'AP',
        name: 'Andhra Pradesh',
        slabs: [
          { min: 0, max: 15000, monthlyTax: 0 },
          { min: 15001, max: 20000, monthlyTax: 150 },
          { min: 20001, max: NO_MAX, monthlyTax: 200 },
        ],
      },
      {
        code: 'GJ',
        name: 'Gujarat',
        slabs: [
          { min: 0, max: 12000, monthlyTax: 0 },
          { min: 12001, max: NO_MAX, monthlyTax: 200 },
        ],
      },
      {
        code: 'WB',
        name: 'West Bengal',
        slabs: [
          { min: 0, max: 10000, monthlyTax: 0 },
          { min: 10001, max: 15000, monthlyTax: 110 },
          { min: 15001, max: 25000, monthlyTax: 130 },
          { min: 25001, max: 40000, monthlyTax: 150 },
          { min: 40001, max: NO_MAX, monthlyTax: 200 },
        ],
      },
    ],
  },
  lwf: {
    enabled: true,
    states: [
      { code: 'MH', name: 'Maharashtra', frequency: 'Half-Yearly (June/Dec)', employeeShare: 12, employerShare: 36 },
      { code: 'KA', name: 'Karnataka', frequency: 'Annual (Dec)', employeeShare: 20, employerShare: 40 },
      { code: 'TN', name: 'Tamil Nadu', frequency: 'Annual (Dec)', employeeShare: 20, employerShare: 40 },
      { code: 'TS', name: 'Telangana', frequency: 'Annual (Dec)', employeeShare: 2, employerShare: 5 },
      { code: 'DL', name: 'Delhi', frequency: 'Half-Yearly (June/Dec)', employeeShare: 4.5, employerShare: 13.5 },
    ],
  },
  gratuity: {
    enabled: true,
    formulaDays: 15,
    monthDenominator: 26,
    statutoryCeiling: 2000000,
    minYearsRequired: 5,
  },
  minimumWages: [],
};

// Budget 2025 slabs (FY 2025-26). FY 2026-27 carries the same slabs; confirm
// against the current Finance Act before relying on it.
const NEW_REGIME_FY26: RegimeConfig = {
  standardDeduction: 75000,
  rebate87ALimit: 1200000,
  rebate87AMax: 60000,
  rebate87AMarginalRelief: true,
  cessRate: 4,
  slabs: [
    { min: 0, max: 400000, rate: 0 },
    { min: 400001, max: 800000, rate: 5 },
    { min: 800001, max: 1200000, rate: 10 },
    { min: 1200001, max: 1600000, rate: 15 },
    { min: 1600001, max: 2000000, rate: 20 },
    { min: 2000001, max: 2400000, rate: 25 },
    { min: 2400001, max: NO_MAX, rate: 30 },
  ],
  surcharge: [
    { above: 5000000, rate: 10 },
    { above: 10000000, rate: 15 },
    { above: 20000000, rate: 25 },
  ],
};

const OLD_REGIME: RegimeConfig = {
  standardDeduction: 50000,
  rebate87ALimit: 500000,
  rebate87AMax: 12500,
  rebate87AMarginalRelief: false,
  cessRate: 4,
  sec80CLimit: 150000,
  sec80DLimit: 25000,
  slabs: [
    { min: 0, max: 250000, rate: 0 },
    { min: 250001, max: 500000, rate: 5 },
    { min: 500001, max: 1000000, rate: 20 },
    { min: 1000001, max: NO_MAX, rate: 30 },
  ],
  surcharge: [
    { above: 5000000, rate: 10 },
    { above: 10000000, rate: 15 },
    { above: 20000000, rate: 25 },
    { above: 50000000, rate: 37 },
  ],
};

export const DEFAULT_TAX_SLABS: Record<string, FinancialYearTaxConfig> = {
  '2025-2026': { fy: '2025-2026', newRegime: NEW_REGIME_FY26, oldRegime: OLD_REGIME },
  '2026-2027': { fy: '2026-2027', newRegime: NEW_REGIME_FY26, oldRegime: OLD_REGIME },
};

export const DEFAULT_TAX_POLICY: TaxPolicy = {
  defaultRegime: 'NEW',
  allowEmployeeRegimeSwitch: true,
  regimeSwitchDeadline: '',
  declarationPortalOpen: true,
  proofSubmissionDeadline: '',
  autoStandardDeduction: true,
  autoRebate87A: true,
  cessRate: 4,
  tdsRoundingRule: 'NEAREST_1',
  hraLandlordPanThreshold: 100000,
  sec80CLimit: 150000,
  sec80DLimit: 25000,
  sec80DSeniorLimit: 50000,
  newRegimeStdDed: 75000,
  oldRegimeStdDed: 50000,
};

/** Calendar month (1st to last day), paid on the last day. */
export const DEFAULT_SALARY_CYCLE: SalaryCycleConfig = {
  startDay: 1,
  startMonthOffset: 'SAME_MONTH',
  endDay: 0,
  payDay: 0,
  payMonthOffset: 'SAME_MONTH',
};

export const DEFAULT_PROCESS_CONTROLS: ProcessControls = {
  enforceSequence: true,
  requireDifferentApprover: true,
  varianceThresholdPercent: 10,
  autoPublishOnPaid: true,
  unmarkedAttendance: 'PAY',
};

export const DEFAULT_PAYROLL_SETTINGS: PayrollSettingsDocument = {
  statutory: DEFAULT_STATUTORY,
  taxPolicy: DEFAULT_TAX_POLICY,
  taxSlabs: DEFAULT_TAX_SLABS,
  salaryCycle: DEFAULT_SALARY_CYCLE,
  processControls: DEFAULT_PROCESS_CONTROLS,
};

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** Deep-merges saved values over defaults. Arrays are replaced, not merged. */
export function mergeDeep<T>(base: T, override: unknown): T {
  if (!isPlainObject(base) || !isPlainObject(override)) {
    return (override === undefined || override === null ? base : override) as T;
  }
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(override)) {
    if (v === undefined) continue;
    out[k] = k in out ? mergeDeep(out[k], v) : v;
  }
  return out as T;
}

// ---------------------------------------------------------------------------
// Calculators
// ---------------------------------------------------------------------------

const MONTH_TOKENS: Array<[RegExp, number]> = [
  [/jan/i, 1], [/feb/i, 2], [/mar/i, 3], [/apr/i, 4], [/may/i, 5], [/jun/i, 6],
  [/jul/i, 7], [/aug/i, 8], [/sep/i, 9], [/oct/i, 10], [/nov/i, 11], [/dec/i, 12],
];

/** Payroll months in which a state's LWF is deducted. */
export function lwfDeductionMonths(state: LwfState): number[] {
  if (state.deductionMonths && state.deductionMonths.length > 0) return state.deductionMonths;
  if (/month/i.test(state.frequency)) return [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  const months = MONTH_TOKENS.filter(([re]) => re.test(state.frequency)).map(([, m]) => m);
  if (months.length > 0) return months;
  return /half/i.test(state.frequency) ? [6, 12] : [12];
}

/** Employee and employer LWF for a payroll month, or null when none is due. */
export function lwfFor(
  settings: StatutorySettings,
  stateCandidates: Array<string | null | undefined>,
  payrollMonth: number,
): { employee: number; employer: number; state: string } | null {
  if (!settings.lwf?.enabled) return null;
  const states = settings.lwf.states || [];
  for (const raw of stateCandidates) {
    const value = (raw || '').trim().toLowerCase();
    if (!value) continue;
    const state = states.find((s) => s.code.toLowerCase() === value || s.name.toLowerCase() === value);
    if (!state) continue;
    if (!lwfDeductionMonths(state).includes(payrollMonth)) return null;
    return { employee: state.employeeShare, employer: state.employerShare, state: state.code };
  }
  return null;
}

const WEEKDAY_INDEX: Record<string, number> = {
  sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6,
};

/** Weekday numbers (0 = Sunday) from a shift's weekly-off text, e.g. "Saturday, Sunday". */
export function parseWeeklyOffDays(text: string | null | undefined): number[] {
  const days = (text || '')
    .split(/[,/|&]|and/i)
    .map((d) => WEEKDAY_INDEX[d.trim().slice(0, 3).toLowerCase()])
    .filter((d): d is number => d !== undefined);
  return days.length > 0 ? [...new Set(days)] : [0];
}

/** Finds the PT state for an employee from a code or a state name. */
export function resolvePtState(
  settings: StatutorySettings,
  ...candidates: Array<string | null | undefined>
): PtState | undefined {
  const states = settings.professionalTax.states || [];
  for (const raw of [...candidates, settings.professionalTax.defaultState]) {
    const value = (raw || '').trim().toLowerCase();
    if (!value) continue;
    const found = states.find(
      (s) => s.code.toLowerCase() === value || s.name.toLowerCase() === value,
    );
    if (found) return found;
  }
  return undefined;
}

export function professionalTaxFor(
  state: PtState | undefined,
  monthlyGross: number,
  payrollMonth: number,
  gender?: string | null,
): number {
  if (!state || monthlyGross <= 0) return 0;
  if (
    state.femaleExemptionUpTo &&
    (gender || '').toUpperCase() === 'FEMALE' &&
    monthlyGross <= state.femaleExemptionUpTo
  ) {
    return 0;
  }
  const gross = Math.round(monthlyGross);
  const slab = state.slabs.find((s) => gross >= s.min && gross <= s.max);
  if (!slab) return 0;
  return payrollMonth === 2 && slab.febTax != null ? slab.febTax : slab.monthlyTax;
}

function slabTax(taxable: number, slabs: TaxSlab[]): number {
  let tax = 0;
  for (const s of slabs) {
    const lower = s.min > 0 ? s.min - 1 : 0;
    if (taxable > lower) {
      tax += ((Math.min(taxable, s.max) - lower) * s.rate) / 100;
    }
  }
  return tax;
}

function taxBeforeCess(taxable: number, cfg: RegimeConfig, applyRebate: boolean): number {
  return taxBreakdownBeforeCess(taxable, cfg, applyRebate).afterRebate;
}

function taxBreakdownBeforeCess(taxable: number, cfg: RegimeConfig, applyRebate: boolean) {
  const slab = slabTax(taxable, cfg.slabs);
  let afterRebate = slab;
  if (applyRebate) {
    if (taxable <= cfg.rebate87ALimit) {
      afterRebate = Math.max(0, slab - cfg.rebate87AMax);
    } else if (cfg.rebate87AMarginalRelief) {
      afterRebate = Math.min(slab, taxable - cfg.rebate87ALimit);
    }
  }
  return { slab, afterRebate };
}

export interface IncomeTaxBreakdown {
  taxable: number;
  slabTax: number;
  rebate87A: number;
  surcharge: number;
  cess: number;
  total: number;
}

/**
 * Annual income tax with each step shown: slab tax, 87A rebate (with marginal
 * relief), surcharge (with marginal relief) and cess. Whole rupees.
 */
export function incomeTaxBreakdown(
  taxable: number,
  cfg: RegimeConfig,
  options: { applyRebate: boolean; cessRate?: number },
): IncomeTaxBreakdown {
  if (taxable <= 0) return { taxable: 0, slabTax: 0, rebate87A: 0, surcharge: 0, cess: 0, total: 0 };
  const { slab, afterRebate: base } = taxBreakdownBeforeCess(taxable, cfg, options.applyRebate);

  let surcharge = 0;
  const bands = [...(cfg.surcharge || [])].sort((a, b) => a.above - b.above);
  const band = [...bands].reverse().find((b) => taxable > b.above);
  if (band) {
    surcharge = (base * band.rate) / 100;
    // Marginal relief: the extra tax may not exceed the income above the threshold
    const prevBand = [...bands].reverse().find((b) => band.above > b.above);
    const atThreshold = taxBeforeCess(band.above, cfg, options.applyRebate);
    const atThresholdTotal = atThreshold * (1 + (prevBand ? prevBand.rate : 0) / 100);
    const maxTotal = atThresholdTotal + (taxable - band.above);
    if (base + surcharge > maxTotal) surcharge = Math.max(0, maxTotal - base);
  }

  const cessRate = options.cessRate ?? cfg.cessRate;
  const total = Math.round((base + surcharge) * (1 + cessRate / 100));
  return {
    taxable,
    slabTax: Math.round(slab),
    rebate87A: Math.round(slab - base),
    surcharge: Math.round(surcharge),
    cess: total - Math.round(base + surcharge),
    total,
  };
}

/**
 * Annual income tax including surcharge (with marginal relief) and cess.
 * Returns whole rupees.
 */
export function computeAnnualIncomeTax(
  taxable: number,
  cfg: RegimeConfig,
  options: { applyRebate: boolean; cessRate?: number },
): number {
  return incomeTaxBreakdown(taxable, cfg, options).total;
}

/** Financial year label (e.g. "2026-2027") for a payroll month. */
export function financialYearOf(month: number, year: number): string {
  const startYear = month >= 4 ? year : year - 1;
  return `${startYear}-${startYear + 1}`;
}

/** Months left in the financial year including the given month (April = 12, March = 1). */
export function remainingFyMonths(month: number): number {
  return 12 - ((month - 4 + 12) % 12);
}

export function roundTds(amount: number, rule: TaxPolicy['tdsRoundingRule']): number {
  if (amount <= 0) return 0;
  switch (rule) {
    case 'NEAREST_10':
      return Math.round(amount / 10) * 10;
    case 'FLOOR':
      return Math.floor(amount);
    case 'CEIL':
      return Math.ceil(amount);
    default:
      return Math.round(amount);
  }
}

/** Inclusive pay-period dates for a payroll month under the company cycle. */
export function periodDatesFor(
  month: number,
  year: number,
  cycle: SalaryCycleConfig,
): { start: Date; end: Date } {
  const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  let startYear = year;
  let startMonth = month;
  if (cycle.startMonthOffset === 'PREVIOUS_MONTH') {
    startMonth = month === 1 ? 12 : month - 1;
    startYear = month === 1 ? year - 1 : year;
  }
  const startDay = Math.min(Math.max(1, cycle.startDay || 1), daysIn(startYear, startMonth));
  const endDay = cycle.endDay === 0 ? daysIn(year, month) : Math.min(cycle.endDay, daysIn(year, month));
  const start = new Date(Date.UTC(startYear, startMonth - 1, startDay));
  let end = new Date(Date.UTC(year, month - 1, endDay));
  if (end < start) end = new Date(Date.UTC(year, month, 0));
  return { start, end };
}
