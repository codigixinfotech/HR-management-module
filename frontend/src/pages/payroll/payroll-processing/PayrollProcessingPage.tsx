import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { payrollRunsApi, payslipsApi, type PayrollRunInputPatch } from '@/api/payroll';
import {
  Calendar,
  ClipboardCheck,
  Clock,
  Coins,
  FileText,
  UserMinus,
  Wallet,
  Building,
  CheckCircle2,
  DollarSign,
  TrendingUp,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { RunManagementTab } from './RunManagementTab';
import { PreRunChecklistTab } from './PreRunChecklistTab';
import { AttendanceLopTab } from './AttendanceLopTab';
import { VariableInputsTab } from './VariableInputsTab';
import { ReviewApprovalTab } from './ReviewApprovalTab';
import { FnfSettlementTab } from './FnfSettlementTab';
import { PayrollRunWizardModal } from './PayrollRunWizardModal';
import type {
  PayrollRunItem,
  PayrollRunStatus,
  PayrollRunType,
  SalaryCycleScheme,
  PreRunCheckItem,
  AttendanceLopRecord,
  VariableInputRecord,
  EmployeePayrollReviewRecord,
  FnfSettlementRecord,
} from './types';
import { computeCycleDates } from './cycle-utils';
import { usePayrollSettings } from '../payroll-settings-store';
import { downloadText, toCsv } from '../download-utils';
import { toast } from 'sonner';

interface PayrollProcessingPageProps {
  companyId?: string;
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export function PayrollProcessingPage({ companyId }: PayrollProcessingPageProps) {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState('runs');

  // Multi-step Payroll Wizard Modal State
  const [isWizardOpen, setIsWizardOpen] = useState(false);
  const [wizardInitialStep, setWizardInitialStep] = useState(1);
  const [wizardRun, setWizardRun] = useState<PayrollRunItem | null>(null);

  const handleOpenWizard = (run: PayrollRunItem, step: number = 1) => {
    setSelectedRun(run);
    setWizardRun(run);
    setWizardInitialStep(step);
    setIsWizardOpen(true);
  };

  // Real database-backed state (zero dummy data)
  const [runs, setRuns] = useState<PayrollRunItem[]>([]);
  const [selectedRun, setSelectedRun] = useState<PayrollRunItem | null>(null);
  const [checklist, setChecklist] = useState<PreRunCheckItem[]>([]);
  const [attendanceRecords, setAttendanceRecords] = useState<AttendanceLopRecord[]>([]);
  const [variableRecords, setVariableRecords] = useState<VariableInputRecord[]>([]);
  const [reviewRecords, setReviewRecords] = useState<EmployeePayrollReviewRecord[]>([]);
  const [fnfRecords, setFnfRecords] = useState<FnfSettlementRecord[]>([]);
  const [isLoadingDetails, setIsLoadingDetails] = useState(false);
  // Label of the month the review compares against (e.g. "Sep 2026"), if any
  const [varianceComparedWith, setVarianceComparedWith] = useState<string | null>(null);

  // Company payroll settings (salary cycle, statutory rates) shared with cycle-utils
  const { settings: payrollSettings } = usePayrollSettings(companyId);

  // Fetch real runs from server
  const { data: serverRuns, refetch: refetchRuns, isLoading: isRunsLoading } = useQuery({
    queryKey: ['payroll-runs-processing', companyId],
    queryFn: () => payrollRunsApi.list(companyId),
    enabled: !!companyId,
  });

  // Sync real runs when received
  useEffect(() => {
    if (serverRuns && serverRuns.length > 0) {
      const mapped: PayrollRunItem[] = serverRuns.map((r: any) => {
        const payslips = r.payslips || [];
        const totalGross = payslips.reduce((s: number, p: any) => s + (p.grossEarnings || 0), 0);
        const totalNet = payslips.reduce((s: number, p: any) => s + (p.netPay || 0), 0);
        const totalDeductions = payslips.reduce(
          (s: number, p: any) =>
            s + ((p.pf || 0) + (p.esic || 0) + (p.professionalTax || 0) + (p.otherDeductions || 0) + (p.tds || 0)),
          0
        );
        const totalEmployerContrib = payslips.reduce(
          (s: number, p: any) =>
            s + (p.employerEpf || 0) + (p.employerEps || 0) + (p.employerEdli || 0) + (p.employerPfAdmin || 0) + (p.employerEsi || 0) + (p.employerLwf || 0),
          0
        );
        let status: PayrollRunStatus = 'DRAFT';
        if (r.status === 'PROCESSED') status = 'CALCULATED';
        else if (r.status === 'APPROVED') status = 'APPROVED';
        else if (r.status === 'PAID') status = 'PAID';

        const cycle = computeCycleDates(r.month, r.year);
        const runType: PayrollRunType = r.runType || 'REGULAR';
        const codeSuffix = runType === 'OFF_CYCLE' ? `-OC${r.sequence ?? 1}` : runType === 'FNF' ? `-FNF${r.sequence ?? 1}` : '';

        return {
          id: r.id,
          runCode: `PR-${r.year}-${String(r.month).padStart(2, '0')}${codeSuffix}`,
          month: r.month,
          monthName: MONTH_NAMES[r.month - 1] || `Month ${r.month}`,
          year: r.year,
          runType,
          sequence: r.sequence ?? 1,
          title: r.title || `Regular Monthly Payroll - ${MONTH_NAMES[r.month - 1]} ${r.year}`,
          status,
          headcount: r._count?.payslips ?? payslips.length ?? 0,
          totalGross,
          totalDeductions,
          totalNet,
          totalEmployerCost: totalGross + totalEmployerContrib,
          startDate: cycle.startDate,
          endDate: cycle.endDate,
          payDate: cycle.payDate,
          cycleScheme: '26_TO_25',
          totalCycleDays: cycle.totalDays,
          calculatedAt: r.processedAt,
          calculatedBy: r.calculatedBy || undefined,
          approvedAt: r.approvedAt,
          approvedBy: r.approvedBy || undefined,
          paidAt: r.paidAt,
          paidBy: r.paidBy || undefined,
          payslipsPublishedAt: r.payslipsPublishedAt || undefined,
          payslipsPublishedBy: r.payslipsPublishedBy || undefined,
        };
      });

      setRuns(mapped);
      setSelectedRun((prev) => {
        const found = mapped.find((m) => m.id === prev?.id);
        return found || mapped[0];
      });
    } else if (serverRuns && serverRuns.length === 0) {
      setRuns([]);
      setSelectedRun(null);
    }
    // Cycle dates depend on the company's salary cycle setting
  }, [serverRuns, payrollSettings]);

  // Load review records for selected run
  const loadReviewRecordsForRun = async (runId: string) => {
    try {
      const [payslips, variance] = await Promise.all([
        payslipsApi.list({ payrollRunId: runId, companyId }),
        payrollRunsApi.getVariance(runId).catch(() => null),
      ]);
      setVarianceComparedWith(variance?.comparedWith?.label ?? null);
      const varianceOf = new Map((variance?.rows ?? []).map((v) => [v.employeeId, v]));
      if (payslips && payslips.length > 0) {
        const mappedRecords: EmployeePayrollReviewRecord[] = payslips.map((p) => {
          const components = p.components || [];
          const byCode = (code: string) =>
            components
              .filter((c) => (c.code || '').toUpperCase() === code)
              .reduce((s, c) => s + c.amount, 0);
          const earnings = components.filter((c) => c.type === 'EARNING');
          const basic = byCode('BASIC') || earnings.find((c) => /\bbasic\b/i.test(c.name))?.amount || 0;
          const hra = byCode('HRA') || earnings.find((c) => /\bhra\b|house rent/i.test(c.name))?.amount || 0;
          const loanEmi = byCode('LOAN_EMI');
          const tds = p.tds || 0;
          const totalDed = (p.pf || 0) + (p.esic || 0) + (p.professionalTax || 0) + (p.otherDeductions || 0) + tds;
          const totalDays = p.totalDays || 0;
          const lopDays = p.lopDays || 0;
          const hasException = p.netPay <= 0 || (totalDays > 0 && (p.paidDays ?? totalDays) < totalDays);
          const employerPf = (p.employerEpf || 0) + (p.employerEps || 0);
          const employerEsi = p.employerEsi || 0;
          const employerOther = (p.employerEdli || 0) + (p.employerPfAdmin || 0);

          return {
            id: p.id,
            employeeId: p.employeeId,
            employeeCode: p.employee?.employeeCode || '-',
            name: p.employee ? `${p.employee.firstName} ${p.employee.lastName}` : 'Employee',
            department: p.employee?.department?.name || '-',
            designation: p.employee?.designation?.title || '-',
            grade: '-',
            panNumber: p.employee?.panNumber || 'Not provided',
            bankAccount: p.employee?.bankAccountNumber
              ? `••••${p.employee.bankAccountNumber.slice(-4)}`
              : 'Not provided',
            templateCode: '-',
            annualCtc: 0,
            monthlyCtc: 0,
            paidDays: p.paidDays ?? totalDays,
            lopDays,
            basicSalary: basic,
            hra,
            allowances: Math.max(0, p.grossEarnings - basic - hra),
            grossPay: p.grossEarnings,
            employeePf: p.pf || 0,
            employeeEsi: p.esic || 0,
            professionalTax: p.professionalTax || 0,
            tds,
            loanEmi,
            otherDeductions: Math.max(0, (p.otherDeductions || 0) - loanEmi),
            totalDeductions: totalDed,
            netPay: p.netPay,
            employerPf,
            employerEsi,
            employerGratuity: 0,
            totalEmployerCost: p.grossEarnings + employerPf + employerEsi + employerOther,
            previousMonthNet: varianceOf.get(p.employeeId)?.previousNet ?? 0,
            varianceAmount: varianceOf.get(p.employeeId)?.varianceAmount ?? 0,
            variancePercentage: varianceOf.get(p.employeeId)?.variancePercentage ?? 0,
            varianceFlags: varianceOf.get(p.employeeId)?.flags ?? [],
            hasException: hasException || (varianceOf.get(p.employeeId)?.flags ?? []).some((f) => f === 'VARIANCE' || f === 'NEW_IN_PAYROLL'),
            exceptionReason: (varianceOf.get(p.employeeId)?.flags ?? []).includes('VARIANCE')
              ? `Net pay changed ${varianceOf.get(p.employeeId)?.variancePercentage}% vs ${variance?.comparedWith?.label}`
              : (varianceOf.get(p.employeeId)?.flags ?? []).includes('NEW_IN_PAYROLL')
                ? `Not paid in ${variance?.comparedWith?.label}`
                : p.netPay <= 0
              ? 'Net pay is zero: deductions exceed earnings'
              : lopDays > 0
                ? `${lopDays} LOP day(s) deducted`
                : hasException
                  ? 'Partial month (joined or exited during period)'
                  : undefined,
            isSalaryHeld: Boolean(p.isHeld),
            holdReason: p.holdReason || undefined,
          };
        });
        setReviewRecords(mappedRecords);
      } else {
        setReviewRecords([]);
      }
    } catch (e) {
      console.warn('Could not load server payslips for run, using baseline:', e);
      setReviewRecords([]);
    }
  };

  // Whenever selectedRun changes, load real live database records for all 5 sub-tabs
  useEffect(() => {
    if (!selectedRun?.id) {
      setChecklist([]);
      setAttendanceRecords([]);
      setVariableRecords([]);
      setReviewRecords([]);
      setFnfRecords([]);
      return;
    }

    const runId = selectedRun.id;
    setIsLoadingDetails(true);

    Promise.allSettled([
      payrollRunsApi.getDiagnostics(runId),
      payrollRunsApi.getAttendanceLop(runId),
      payrollRunsApi.getVariableInputs(runId),
      payrollRunsApi.getFnfRecords(runId),
      loadReviewRecordsForRun(runId),
    ])
      .then(([diagRes, attRes, varRes, fnfRes]) => {
        if (diagRes.status === 'fulfilled' && diagRes.value) {
          setChecklist(diagRes.value);
        }
        if (attRes.status === 'fulfilled' && attRes.value) {
          setAttendanceRecords(attRes.value);
        }
        if (varRes.status === 'fulfilled' && varRes.value) {
          setVariableRecords(varRes.value);
        }
        if (fnfRes.status === 'fulfilled' && fnfRes.value) {
          setFnfRecords(fnfRes.value);
        }
      })
      .finally(() => {
        setIsLoadingDetails(false);
      });
  }, [selectedRun?.id, selectedRun?.status]);

  const handleExecuteCalculation = async () => {
    // Check if there are unresolved critical blockers
    const hasCritical = checklist.some((c) => c.severity === 'CRITICAL' && !c.isResolved);
    if (hasCritical) {
      toast.error('Cannot calculate payroll: critical pre-run items must be resolved first in the Pre-Run Checklist.');
      setActiveTab('checklist');
      return;
    }

    try {
      toast.loading('Executing payroll calculation engine...');
      const result = await payrollRunsApi.process(selectedRun.id);
      toast.dismiss();
      toast.success('Payroll calculated: earnings prorated and statutory deductions applied.');
      for (const w of result.warnings ?? []) toast.warning(w, { duration: 12000 });
      await refetchRuns();
      await loadReviewRecordsForRun(selectedRun.id);
      setActiveTab('review');
    } catch (err: any) {
      toast.dismiss();
      toast.error(err?.response?.data?.message || 'Failed to calculate payroll');
    }
  };

  const handleCreateNewRun = async (
    month: number,
    year: number,
    runType: PayrollRunType,
    title: string,
    cycleData?: { startDate: string; endDate: string; payDate: string; cycleScheme: SalaryCycleScheme; totalCycleDays: number }
  ) => {
    if (!companyId) {
      toast.error('Company ID not found.');
      return;
    }
    try {
      const created = await payrollRunsApi.create({ companyId, month, year, runType, title });
      toast.success(`Payroll run initialized successfully for ${MONTH_NAMES[month - 1]} ${year} in DRAFT state.`);
      await refetchRuns();
      if (created?.id) {
        const fallbackCycle = computeCycleDates(month, year);
        const resolvedCycle = cycleData || {
          startDate: fallbackCycle.startDate,
          endDate: fallbackCycle.endDate,
          payDate: fallbackCycle.payDate,
          cycleScheme: '26_TO_25' as const,
          totalCycleDays: fallbackCycle.totalDays,
        };
        setSelectedRun({
          id: created.id,
          runCode: `PR-${year}-${String(month).padStart(2, '0')}`,
          month,
          monthName: MONTH_NAMES[month - 1] || `Month ${month}`,
          year,
          runType: runType || 'REGULAR',
          title: title || `Regular Monthly Payroll - ${MONTH_NAMES[month - 1]} ${year}`,
          status: 'DRAFT',
          headcount: 0,
          totalGross: 0,
          totalDeductions: 0,
          totalNet: 0,
          totalEmployerCost: 0,
          ...resolvedCycle,
        });
        setReviewRecords([]);
      }
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to create payroll run');
    }
  };

  const handleExecuteCalculationForRun = async (run: PayrollRunItem) => {
    try {
      setSelectedRun(run);
      toast.loading(`Calculating payroll for ${run.title}...`);
      const result = await payrollRunsApi.process(run.id);
      toast.dismiss();
      toast.success(`Payroll calculated successfully for ${run.title}.`);
      for (const w of result.warnings ?? []) toast.warning(w, { duration: 12000 });
      await refetchRuns();
      await loadReviewRecordsForRun(run.id);
    } catch (err: any) {
      toast.dismiss();
      toast.error(err?.response?.data?.message || 'Failed to calculate payroll');
    }
  };

  const handleDeleteRun = async (runId: string) => {
    try {
      toast.loading('Deleting payroll run...');
      await payrollRunsApi.remove(runId);
      toast.dismiss();
      toast.success('Payroll run deleted successfully.');
      await refetchRuns();
      if (selectedRun?.id === runId) {
        setSelectedRun(null);
      }
    } catch (err: any) {
      toast.dismiss();
      toast.error(err?.response?.data?.message || 'Failed to delete payroll run');
    }
  };

  // Only the title can change; month, year and run type are fixed once created
  const handleUpdateRun = async (updatedRun: PayrollRunItem) => {
    try {
      await payrollRunsApi.update(updatedRun.id, { title: updatedRun.title });
      toast.success(`Payroll run renamed to "${updatedRun.title}".`);
      await refetchRuns();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to rename payroll run');
    }
  };

  /** Salary register for a run as CSV: one row per employee, one column per component. */
  const handleExportRegister = async (run: PayrollRunItem) => {
    try {
      const reg = await payrollRunsApi.getRegister(run.id);
      const header = [
        'Employee Code', 'Name', 'Department', 'Designation', 'PAN', 'UAN', 'Bank Account', 'IFSC',
        'Total Days', 'Paid Days', 'LOP Days',
        ...reg.earningColumns, 'Gross Earnings',
        ...reg.deductionColumns, 'Total Deductions', 'Net Pay',
        'Employer PF', 'Employer EDLI + Admin', 'Employer ESI', 'Employer LWF', 'Cost to Company', 'Tax Regime', 'On Hold',
      ];
      const rows = reg.rows.map((r) => [
        r.employeeCode, r.name, r.department, r.designation, r.pan, r.uan, r.bankAccount, r.ifsc,
        r.totalDays, r.paidDays, r.lopDays,
        ...reg.earningColumns.map((c) => r.earnings[c] ?? 0), r.grossEarnings,
        ...reg.deductionColumns.map((c) => r.deductions[c] ?? 0), r.totalDeductions, r.netPay,
        r.employerPf, r.employerEdliAdmin, r.employerEsi, r.employerLwf, r.costToCompany, r.taxRegime, r.onHold ? 'Yes' : 'No',
      ]);
      downloadText(`salary-register-${run.runCode}.csv`, toCsv(header, rows));
      toast.success(`Salary register downloaded: ${reg.rows.length} employee(s).`);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to export the salary register');
    }
  };

  /** Moves the run one step back (APPROVED -> CALCULATED, CALCULATED -> DRAFT) with a reason. */
  const handleRevertRun = async (reason: string) => {
    if (!selectedRun?.id) return false;
    const target = selectedRun.status === 'APPROVED' ? 'PROCESSED' : 'DRAFT';
    try {
      await payrollRunsApi.updateStatus(selectedRun.id, target, reason);
      toast.warning(`Payroll run reverted to ${target === 'PROCESSED' ? 'CALCULATED' : 'DRAFT'}.`);
      await refetchRuns();
      return true;
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to revert the payroll run');
      return false;
    }
  };

  const handlePublishRun = async () => {
    if (!selectedRun?.id) return;
    try {
      await payrollRunsApi.publish(selectedRun.id);
      toast.success('Payslips published. Employees can now see them.');
      await refetchRuns();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to publish payslips');
    }
  };

  const handleMarkPaid = async () => {
    if (!selectedRun?.id) return;
    try {
      await payrollRunsApi.updateStatus(selectedRun.id, 'PAID');
      toast.success('Payroll marked as paid. It is now locked.');
      await refetchRuns();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to mark the payroll run as paid');
    }
  };

  const handleReleaseHold = async (payslipId: string) => {
    if (!selectedRun?.id) return;
    try {
      await payrollRunsApi.releaseHold(selectedRun.id, payslipId, 'Released from payroll review');
      toast.success('Held salary released. It now appears in the bank transfer file.');
      await loadReviewRecordsForRun(selectedRun.id);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to release the held salary');
    }
  };

  const handleAdvanceStatus = async (nextStatus: PayrollRunStatus) => {
    if (!selectedRun?.id) return;
    try {
      if (nextStatus === 'APPROVED' || nextStatus === 'PAID') {
        await payrollRunsApi.updateStatus(selectedRun.id, nextStatus);
        toast.success(`Payroll run ${nextStatus === 'PAID' ? 'marked as paid' : 'approved'}.`);
      }
      await refetchRuns();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to update payroll run status');
    }
  };

  const reloadRunInputs = async () => {
    if (!selectedRun?.id) return;
    const runId = selectedRun.id;
    const [att, vars] = await Promise.all([
      payrollRunsApi.getAttendanceLop(runId),
      payrollRunsApi.getVariableInputs(runId),
    ]);
    setAttendanceRecords(att);
    setVariableRecords(vars);
  };

  /** Saves one employee's run inputs; returns false when the backend rejected the change. */
  const handleSaveRunInput = async (employeeId: string, patch: PayrollRunInputPatch) => {
    if (!selectedRun?.id) return false;
    const runId = selectedRun.id;
    try {
      const res = await payrollRunsApi.saveInput(runId, employeeId, patch);
      const isHoldOnly = Object.keys(patch).every((k) => k === 'isHeld' || k === 'holdReason');
      await reloadRunInputs();
      if (isHoldOnly) {
        await loadReviewRecordsForRun(runId);
      } else if (res.requiresRecalculation) {
        toast.info('Inputs changed: the run is back in DRAFT. Recalculate payroll to apply them.');
        await refetchRuns();
      }
      return true;
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to save payroll input');
      await reloadRunInputs().catch(() => undefined);
      return false;
    }
  };

  // A warning can be accepted to proceed; it is never marked resolved locally.
  // Critical items stay blocking until the server finds nothing to fix.
  const handleAcknowledgeCheck = (checkId: string) => {
    setChecklist((prev) =>
      prev.map((c) => (c.id === checkId && c.severity !== 'CRITICAL' ? { ...c, acknowledged: true } : c))
    );
  };

  /** Re-runs the pre-run checks on the server, keeping warnings already accepted this session. */
  const reloadChecklist = async () => {
    if (!selectedRun?.id) return;
    const fresh: PreRunCheckItem[] = await payrollRunsApi.getDiagnostics(selectedRun.id);
    setChecklist((prev) =>
      fresh.map((c) => ({
        ...c,
        acknowledged: !c.isResolved && c.severity !== 'CRITICAL' && !!prev.find((p) => p.id === c.id)?.acknowledged,
      }))
    );
  };

  const handleApproveRun = async () => {
    if (!selectedRun?.id) return;
    try {
      await payrollRunsApi.updateStatus(selectedRun.id, 'APPROVED');
      toast.success('Payroll approved by Checker. Locked against edits and ready for Bank Transfer.');
      await refetchRuns();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to approve payroll run');
    }
  };

  const fallbackCycle = computeCycleDates(10, 2026);
  const fallbackRun: PayrollRunItem = {
    id: '',
    runCode: 'PR-PENDING',
    month: 10,
    monthName: 'October',
    year: 2026,
    runType: 'REGULAR',
    title: 'No Active Payroll Run',
    status: 'DRAFT',
    headcount: 0,
    totalGross: 0,
    totalDeductions: 0,
    totalNet: 0,
    totalEmployerCost: 0,
    startDate: fallbackCycle.startDate,
    endDate: fallbackCycle.endDate,
    payDate: fallbackCycle.payDate,
    cycleScheme: '26_TO_25',
    totalCycleDays: fallbackCycle.totalDays,
  };
  const activeRun = selectedRun || runs[0] || fallbackRun;

  return (
    <div className="space-y-6">
      {/* ── HEADER BANNER ── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border/60 pb-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
            Payroll <span className="text-border">/</span> Sub-Module 2
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground mt-1 flex items-center gap-2.5">
            <Wallet className="h-6 w-6 text-indigo-600 dark:text-indigo-400" />
            Payroll Processing Engine
          </h1>
          <p className="text-xs text-muted-foreground mt-0.5">
            Multi-stage payroll execution: calendar runs, diagnostic checklist, attendance LOP, variable pay, maker-checker sign-off, and F&F settlement.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <Button
            onClick={() => setActiveTab('runs')}
            variant="outline"
            className="text-xs font-semibold gap-1.5 h-9 border-indigo-200 text-indigo-600 hover:bg-indigo-50"
          >
            <Calendar className="h-4 w-4" /> Run Lifecycle
          </Button>
          <Button
            onClick={() => setActiveTab('review')}
            className="bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 text-white shadow-xs font-semibold text-xs gap-1.5 h-9 cursor-pointer"
          >
            <FileText className="h-4 w-4" /> Review Salary Register
          </Button>
        </div>
      </div>

      {/* ── WORKFLOW TABS (LEFT-ALIGNED) ── */}
      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <div className="flex items-center justify-start w-full">
          <TabsList className="bg-muted/60 p-1 rounded-xl h-11 border border-border/60 inline-flex items-center justify-start">
            <TabsTrigger value="runs" className="rounded-lg text-xs font-bold px-4 h-9 gap-2">
              <Calendar className="h-3.5 w-3.5" /> Payroll Runs ({runs.length})
            </TabsTrigger>
            <TabsTrigger value="fnf" className="rounded-lg text-xs font-bold px-4 h-9 gap-2">
              <UserMinus className="h-3.5 w-3.5" /> Full & Final (F&F) Settlement ({fnfRecords.length})
            </TabsTrigger>
          </TabsList>
        </div>

        {/* Tab 1: Run Management */}
        <TabsContent value="runs">
          <RunManagementTab
            runs={runs}
            selectedRun={activeRun}
            onSelectRun={(r) => {
              setSelectedRun(r);
              setWizardRun(r);
            }}
            onUpdateRuns={setRuns}
            onExecuteCalculation={handleExecuteCalculation}
            onExecuteCalculationForRun={handleExecuteCalculationForRun}
            onDeleteRun={handleDeleteRun}
            onUpdateRun={handleUpdateRun}
            onGoToReview={() => handleOpenWizard(activeRun, 4)}
            onNavigateTab={(tab) => {
              if (tab === 'fnf') setActiveTab('fnf');
              else if (tab === 'attendance') handleOpenWizard(activeRun, 1);
              else if (tab === 'checklist') handleOpenWizard(activeRun, 2);
              else if (tab === 'variable') handleOpenWizard(activeRun, 3);
              else if (tab === 'review') handleOpenWizard(activeRun, 4);
            }}
            onCreateRun={handleCreateNewRun}
            onAdvanceStatus={handleAdvanceStatus}
            onOpenWizard={handleOpenWizard}
            onExportRegister={handleExportRegister}
            onRevertRun={handleRevertRun}
          />
        </TabsContent>

        {/* Tab 2: Full & Final Settlement */}
        <TabsContent value="fnf">
          <FnfSettlementTab
            fnfRecords={fnfRecords}
            onUpdateRecords={setFnfRecords}
          />
        </TabsContent>
      </Tabs>

      {/* ── UNIFIED 4-STEP PAYROLL PROCESSING WIZARD MODAL ── */}
      <PayrollRunWizardModal
        isOpen={isWizardOpen}
        onClose={() => setIsWizardOpen(false)}
        run={runs.find((r) => r.id === (wizardRun || activeRun)?.id) || wizardRun || activeRun}
        initialStep={wizardInitialStep}
        attendanceRecords={attendanceRecords}
        onUpdateAttendance={setAttendanceRecords}
        checklist={checklist}
        onAcknowledgeCheck={handleAcknowledgeCheck}
        onReloadChecklist={reloadChecklist}
        onGoToStructure={() => navigate('/payroll/structure')}
        variableRecords={variableRecords}
        onUpdateVariable={setVariableRecords}
        reviewRecords={reviewRecords}
        onUpdateReview={setReviewRecords}
        onExecuteCalculation={async () => {
          const target = wizardRun || activeRun;
          if (target) {
            await handleExecuteCalculationForRun(target);
            const updated = runs.find((r) => r.id === target.id);
            if (updated) setWizardRun(updated);
          }
        }}
        onApproveRun={handleApproveRun}
        onRevertRun={handleRevertRun}
        onPublishRun={handlePublishRun}
        onMarkPaid={handleMarkPaid}
        onReleaseHold={handleReleaseHold}
        onLoadAudit={() => payrollRunsApi.getAudit((wizardRun || activeRun).id)}
        varianceComparedWith={varianceComparedWith}
        onSaveInput={handleSaveRunInput}
        onReloadInputs={reloadRunInputs}
        isCalculating={isLoadingDetails}
      />
    </div>
  );
}
