import { useState, useEffect } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  Clock,
  ClipboardCheck,
  Coins,
  FileText,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  ArrowLeft,
  Play,
  RefreshCw,
  CalendarRange,
  Banknote,
  Sparkles,
  ShieldCheck,
  Check,
  Search,
  PauseCircle,
  PlayCircle,
  FileSpreadsheet,
  History,
  Send,
  Undo2,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  PayrollRunItem,
  PayrollRunStatus,
  AttendanceLopRecord,
  PreRunCheckItem,
  VariableInputRecord,
  EmployeePayrollReviewRecord,
} from './types';
import { formatPrettyDate } from './cycle-utils';
import type { PayrollAuditEntry, PayrollRunInputPatch } from '@/api/payroll';
import { Textarea } from '@/components/ui/textarea';

interface PayrollRunWizardModalProps {
  isOpen: boolean;
  onClose: () => void;
  run: PayrollRunItem | null;
  initialStep?: number;
  attendanceRecords: AttendanceLopRecord[];
  onUpdateAttendance: (records: AttendanceLopRecord[]) => void;
  checklist: PreRunCheckItem[];
  /** Accept a WARNING and proceed; critical items cannot be accepted */
  onAcknowledgeCheck: (checkId: string) => void;
  /** Re-runs the pre-run checks on the server */
  onReloadChecklist?: () => Promise<void>;
  onGoToStructure?: () => void;
  variableRecords: VariableInputRecord[];
  onUpdateVariable: (records: VariableInputRecord[]) => void;
  reviewRecords: EmployeePayrollReviewRecord[];
  onUpdateReview: (records: EmployeePayrollReviewRecord[]) => void;
  onExecuteCalculation: () => Promise<void>;
  onApproveRun?: () => Promise<void>;
  /** Moves the run one step back with a reason; resolves false if rejected */
  onRevertRun?: (reason: string) => Promise<boolean>;
  onPublishRun?: () => Promise<void>;
  onMarkPaid?: () => Promise<void>;
  /** Releases a held salary on an approved / paid run */
  onReleaseHold?: (payslipId: string) => Promise<void>;
  onLoadAudit?: () => Promise<PayrollAuditEntry[]>;
  /** Month the review compares net pay against, e.g. "Sep 2026" */
  varianceComparedWith?: string | null;
  /** Persists one employee's run inputs; resolves false if the backend rejected it. */
  onSaveInput?: (employeeId: string, patch: PayrollRunInputPatch) => Promise<boolean>;
  /** Re-derives attendance/LOP and variable inputs from the backend. */
  onReloadInputs?: () => Promise<void>;
  isCalculating?: boolean;
}

// Variable-input fields the wizard edits, mapped to the backend input field they save to
const VARIABLE_FIELD_TO_INPUT: Partial<Record<keyof VariableInputRecord, keyof PayrollRunInputPatch>> = {
  overtimeAmount: 'overtimeAmountOverride',
  performanceBonus: 'performanceBonus',
  salesIncentive: 'salesIncentive',
  revisionArrears: 'revisionArrears',
  oneTimeEarnings: 'oneTimeEarnings',
  oneTimeDeductions: 'oneTimeDeductions',
  loanEmiDeduction: 'loanEmiDeduction',
};

const LIFECYCLE_STEPS: Array<{ key: PayrollRunStatus; label: string; desc: string }> = [
  { key: 'DRAFT', label: '1. Draft', desc: 'Pre-run inputs' },
  { key: 'CALCULATED', label: '2. Calculated', desc: 'Wages computed' },
  { key: 'APPROVED', label: '3. Approved', desc: 'Signed off & locked' },
  { key: 'PAID', label: '4. Paid', desc: 'Disbursed / Cleared' },
];

const WIZARD_STEPS = [
  { step: 1, label: 'Attendance & LOP', shortDesc: 'Working days & unpaid leaves', icon: Clock },
  { step: 2, label: 'Pre-Run Checklist', shortDesc: 'Master data diagnostics', icon: ClipboardCheck },
  { step: 3, label: 'Variable Inputs', shortDesc: 'Incentives, OT & deductions', icon: Coins },
  { step: 4, label: 'Calculate & Review', shortDesc: 'Wages computed & ledger', icon: FileText },
];

export function PayrollRunWizardModal({
  isOpen,
  onClose,
  run,
  initialStep = 1,
  attendanceRecords,
  onUpdateAttendance,
  checklist,
  onAcknowledgeCheck,
  onReloadChecklist,
  onGoToStructure,
  variableRecords,
  onUpdateVariable,
  reviewRecords,
  onUpdateReview,
  onExecuteCalculation,
  onApproveRun,
  onRevertRun,
  onPublishRun,
  onMarkPaid,
  onReleaseHold,
  onLoadAudit,
  varianceComparedWith,
  onSaveInput,
  onReloadInputs,
  isCalculating = false,
}: PayrollRunWizardModalProps) {
  const [currentStep, setCurrentStep] = useState(initialStep);
  const [isSyncingAttendance, setIsSyncingAttendance] = useState(false);
  const [reviewSearch, setReviewSearch] = useState('');
  const [attendanceSearch, setAttendanceSearch] = useState('');
  const [variableSearch, setVariableSearch] = useState('');
  const [fixingCheckId, setFixingCheckId] = useState<string | null>(null);
  const [isRevertOpen, setIsRevertOpen] = useState(false);
  const [revertReason, setRevertReason] = useState('');
  const [isActing, setIsActing] = useState(false);
  const [audit, setAudit] = useState<PayrollAuditEntry[] | null>(null);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [isRechecking, setIsRechecking] = useState(false);
  const [localHeldIds, setLocalHeldIds] = useState<Set<string>>(() => {
    const initial = new Set<string>();
    attendanceRecords.forEach((r) => { if (r.isHeld) initial.add(r.employeeId); });
    reviewRecords.forEach((r) => { if (r.isSalaryHeld) initial.add(r.employeeId); });
    return initial;
  });

  // Reset to initialStep whenever modal opens for a new run
  useEffect(() => {
    if (isOpen) {
      setCurrentStep(initialStep || 1);
      const initial = new Set<string>();
      attendanceRecords.forEach((r) => { if (r.isHeld) initial.add(r.employeeId); });
      reviewRecords.forEach((r) => { if (r.isSalaryHeld) initial.add(r.employeeId); });
      setLocalHeldIds(initial);
    }
  }, [isOpen, initialStep, run?.id]);

  if (!run) return null;

  const isEmpOnHold = (empId: string) => {
    if (localHeldIds.has(empId)) return true;
    const fromAtt = attendanceRecords.find((r) => r.employeeId === empId)?.isHeld;
    const fromRev = reviewRecords.find((r) => r.employeeId === empId)?.isSalaryHeld;
    return Boolean(fromAtt || fromRev);
  };

  // ── STEP 1: ATTENDANCE & LOP HANDLERS ──
  // Typing only updates the row; the value is saved when the field loses focus.
  const handleLopChange = (recordId: string, newLop: number) => {
    const updated = attendanceRecords.map((r) => {
      if (r.id === recordId) {
        const employedDays = r.employedDays ?? r.totalCalendarDays;
        const lop = Math.max(0, Math.min(employedDays, newLop));
        const payableDays = Math.max(0, employedDays - lop);
        const proRataFactor = Math.round((payableDays / r.totalCalendarDays) * 1000) / 1000;
        return {
          ...r,
          lopDays: lop,
          payableDays,
          proRataFactor,
        };
      }
      return r;
    });
    onUpdateAttendance(updated);
  };

  const commitLop = async (record: AttendanceLopRecord) => {
    if (!onSaveInput) return;
    const unchanged = record.isLopOverridden
      ? false
      : record.lopDays === (record.lopAutoDays ?? record.lopDays);
    if (unchanged) return;
    const ok = await onSaveInput(record.employeeId, { lopDaysOverride: record.lopDays });
    if (ok) toast.success(`LOP for ${record.name} saved: ${record.lopDays} day(s).`);
  };

  const resetLopToAttendance = async (record: AttendanceLopRecord) => {
    if (!onSaveInput) return;
    const ok = await onSaveInput(record.employeeId, { lopDaysOverride: null });
    if (ok) toast.success(`LOP for ${record.name} reset to attendance (${record.lopAutoDays ?? 0} day(s)).`);
  };

  const handleSyncAttendance = async () => {
    if (!onReloadInputs) return;
    setIsSyncingAttendance(true);
    try {
      await onReloadInputs();
      toast.success(`Attendance, approved leave and overtime refreshed for ${run.monthName} ${run.year}.`);
    } catch {
      toast.error('Failed to refresh attendance for this run.');
    } finally {
      setIsSyncingAttendance(false);
    }
  };

  const totalLopDays = attendanceRecords.reduce((sum, r) => sum + r.lopDays, 0);
  const totalUnmarkedDays = attendanceRecords.reduce((sum, r) => sum + (r.unmarkedDays ?? 0), 0);
  const employeesWithUnmarked = attendanceRecords.filter((r) => (r.unmarkedDays ?? 0) > 0).length;
  const noAttendanceRecorded = attendanceRecords.length > 0 && attendanceRecords.every((r) => r.attendanceTracked === false);
  const unmarkedPolicy = attendanceRecords[0]?.unmarkedPolicy ?? 'PAY';

  // ── STEP 2: CHECKLIST ISSUES ──
  const criticalIssues = checklist.filter((c) => c.severity === 'CRITICAL' && !c.isResolved);
  const openWarnings = checklist.filter((c) => c.severity === 'WARNING' && !c.isResolved && !c.acknowledged);
  const isChecklistReady = criticalIssues.length === 0;
  const fixingCheck = checklist.find((c) => c.id === fixingCheckId) || null;

  const isLocked = run ? run.status === 'APPROVED' || run.status === 'PAID' : false;

  // Runs a lifecycle action once, refreshing the history afterwards if it is open
  const act = async (fn?: () => Promise<unknown>) => {
    if (!fn) return;
    setIsActing(true);
    try {
      await fn();
      if (isHistoryOpen && onLoadAudit) setAudit(await onLoadAudit());
    } finally {
      setIsActing(false);
    }
  };

  const toggleHistory = async () => {
    const next = !isHistoryOpen;
    setIsHistoryOpen(next);
    if (next && onLoadAudit) {
      try {
        setAudit(await onLoadAudit());
      } catch {
        toast.error('Failed to load the run history.');
      }
    }
  };

  const submitRevert = async () => {
    if (revertReason.trim().length < 5) {
      toast.error('Give a reason (at least 5 characters) for reverting.');
      return;
    }
    await act(async () => {
      const ok = await onRevertRun?.(revertReason.trim());
      if (ok) {
        setIsRevertOpen(false);
        setRevertReason('');
      }
    });
  };

  const handleRecheck = async () => {
    if (!onReloadChecklist) return;
    setIsRechecking(true);
    try {
      await onReloadChecklist();
      toast.success('Pre-run checks re-run against current employee data.');
    } catch {
      toast.error('Failed to re-run the pre-run checks.');
    } finally {
      setIsRechecking(false);
    }
  };

  // Fixes happen in the employee profile / leave screens; open them in a new tab
  // so this run stays open, then re-check.
  const openFix = (path?: string) => {
    if (path) window.open(path, '_blank', 'noopener');
  };

  // ── STEP 3: VARIABLE INPUTS HANDLERS ──
  const handleVariableChange = (recordId: string, field: keyof VariableInputRecord, val: number) => {
    const updated = variableRecords.map((r) => {
      if (r.id === recordId) {
        return {
          ...r,
          [field]: Math.max(0, val),
        };
      }
      return r;
    });
    onUpdateVariable(updated);
  };

  const commitVariable = async (record: VariableInputRecord, field: keyof VariableInputRecord) => {
    const inputField = VARIABLE_FIELD_TO_INPUT[field];
    if (!onSaveInput || !inputField) return;
    await onSaveInput(record.employeeId, { [inputField]: Number(record[field]) || 0 });
  };

  const totalOt = variableRecords.reduce((sum, r) => sum + r.overtimeAmount, 0);
  const totalBonuses = variableRecords.reduce((sum, r) => sum + r.performanceBonus + r.salesIncentive, 0);
  const totalEmis = variableRecords.reduce((sum, r) => sum + r.loanEmiDeduction, 0);

  // ── STEP 4 & STEP 1 TWO-WAY SALARY HOLD HANDLER ──
  const handleToggleHold = async (empId: string) => {
    const currentlyHeld = isEmpOnHold(empId);
    const nextHeld = !currentlyHeld;
    let empName = 'Employee';

    if (onSaveInput) {
      const ok = await onSaveInput(empId, {
        isHeld: nextHeld,
        holdReason: nextHeld ? 'Salary held pending administrative/finance review' : null,
      });
      if (!ok) return;
    }

    // Immediate reactive local state update
    setLocalHeldIds((prev) => {
      const next = new Set(prev);
      if (nextHeld) {
        next.add(empId);
      } else {
        next.delete(empId);
      }
      return next;
    });

    // 1. Update attendanceRecords (for Step 1)
    const updatedAttendance = attendanceRecords.map((r) => {
      if (r.employeeId === empId) {
        empName = r.name;
        return {
          ...r,
          isHeld: nextHeld,
        };
      }
      return r;
    });
    onUpdateAttendance(updatedAttendance);

    // 2. Update reviewRecords (for Step 4)
    const updatedReview = reviewRecords.map((r) => {
      if (r.employeeId === empId) {
        empName = r.name;
        return {
          ...r,
          isSalaryHeld: nextHeld,
          holdReason: nextHeld ? 'Salary held pending administrative/finance review' : undefined,
        };
      }
      return r;
    });
    onUpdateReview(updatedReview);

    if (nextHeld) {
      toast.warning(`Salary for ${empName} placed ON HOLD.`);
    } else {
      toast.success(`Salary for ${empName} RELEASED from hold.`);
    }
  };

  const heldRecords = reviewRecords.filter((r) => isEmpOnHold(r.employeeId));
  const totalHeldAmount = heldRecords.reduce((sum, r) => sum + r.netPay, 0);
  const actualDisbursementNet = Math.max(0, run.totalNet - totalHeldAmount);
  const totalHeldCount = attendanceRecords.filter((r) => isEmpOnHold(r.employeeId)).length || localHeldIds.size;

  const filteredAttendanceRecords = attendanceRecords.filter(
    (r) =>
      r.name.toLowerCase().includes(attendanceSearch.toLowerCase()) ||
      r.employeeCode.toLowerCase().includes(attendanceSearch.toLowerCase()) ||
      r.department.toLowerCase().includes(attendanceSearch.toLowerCase())
  );

  const filteredVariableRecords = variableRecords.filter(
    (r) =>
      r.name.toLowerCase().includes(variableSearch.toLowerCase()) ||
      r.employeeCode.toLowerCase().includes(variableSearch.toLowerCase()) ||
      r.department.toLowerCase().includes(variableSearch.toLowerCase())
  );

  const filteredReviewRecords = reviewRecords.filter(
    (r) =>
      r.name.toLowerCase().includes(reviewSearch.toLowerCase()) ||
      r.employeeCode.toLowerCase().includes(reviewSearch.toLowerCase()) ||
      r.department.toLowerCase().includes(reviewSearch.toLowerCase())
  );

  const normalizedStatus = run.status === 'UNDER_REVIEW' ? 'CALCULATED' : run.status;
  const lifecycleIndex = LIFECYCLE_STEPS.findIndex((s) => s.key === normalizedStatus);

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-5xl! w-[95vw]! h-[92vh] max-h-[92vh] flex flex-col p-0 gap-0 overflow-hidden bg-background">
        {/* ── MODAL HEADER WITH RUN IDENTIFIERS ── */}
        <DialogHeader className="px-6 py-4 border-b border-border/80 bg-muted/20 shrink-0">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <DialogTitle className="text-base font-bold text-foreground">
                  {run.title}
                </DialogTitle>
                <Badge
                  variant={run.status === 'DRAFT' ? 'outline' : 'default'}
                  className={`text-[10px] font-bold ${
                    run.status === 'DRAFT'
                      ? 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950 dark:text-amber-200'
                      : run.status === 'CALCULATED'
                      ? 'bg-indigo-600 text-white'
                      : 'bg-emerald-600 text-white'
                  }`}
                >
                  {run.status}
                </Badge>
                <Badge variant="outline" className="text-[10px] font-mono text-muted-foreground">
                  {run.runCode}
                </Badge>
              </div>
              <DialogDescription className="text-xs text-muted-foreground mt-1 flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 font-medium text-foreground">
                  <CalendarRange className="h-3.5 w-3.5 text-indigo-600" />
                  Cycle: {formatPrettyDate(run.startDate)} – {formatPrettyDate(run.endDate)} ({run.totalCycleDays || 30} Days)
                </span>
                <span>•</span>
                <span>Payout Date: <strong>{formatPrettyDate(run.payDate)}</strong></span>
                <span>•</span>
                <span>Headcount: <strong>{run.headcount || attendanceRecords.length} Staff</strong></span>
              </DialogDescription>
            </div>
          </div>

          {/* ── 5-PHASE RUN LIFECYCLE PIPELINE ── */}
          <div className="grid grid-cols-5 gap-1.5 pt-3 pb-1 border-t border-border/60 mt-3">
            {LIFECYCLE_STEPS.map((s, idx) => {
              const isPast = idx < lifecycleIndex;
              const isCurrent = idx === lifecycleIndex;
              return (
                <div
                  key={s.key}
                  className={`px-2 py-1.5 rounded-lg border text-left transition-all ${
                    isCurrent
                      ? 'border-indigo-600 bg-indigo-50/80 dark:bg-indigo-950/40 text-foreground'
                      : isPast
                      ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/30 dark:bg-emerald-950/20 text-muted-foreground'
                      : 'border-border/60 bg-muted/20 opacity-60'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-foreground flex items-center gap-1">
                      {isPast ? <Check className="h-3 w-3 text-emerald-600" /> : null}
                      {s.label}
                    </span>
                  </div>
                  <p className="text-[9px] text-muted-foreground leading-tight mt-0.5">{s.desc}</p>
                </div>
              );
            })}
          </div>

          {/* ── 4-STEP WIZARD PROGRESS BAR ── */}
          <div className="grid grid-cols-4 gap-2 pt-2">
            {WIZARD_STEPS.map((st) => {
              const Icon = st.icon;
              const isActive = currentStep === st.step;
              const isPast = currentStep > st.step;

              return (
                <button
                  key={st.step}
                  type="button"
                  onClick={() => setCurrentStep(st.step)}
                  className={`flex items-center gap-2 p-2 rounded-xl text-left transition-all border text-xs cursor-pointer ${
                    isActive
                      ? 'bg-indigo-50/80 dark:bg-indigo-950/40 border-indigo-300 dark:border-indigo-800 text-indigo-900 dark:text-indigo-200 shadow-2xs'
                      : isPast
                      ? 'bg-muted/40 border-border text-foreground hover:bg-muted/60'
                      : 'bg-muted/20 border-border/40 text-muted-foreground hover:bg-muted/40'
                  }`}
                >
                  <div
                    className={`h-7 w-7 rounded-lg flex items-center justify-center shrink-0 ${
                      isActive
                        ? 'bg-indigo-600 text-white font-bold'
                        : isPast
                        ? 'bg-emerald-500/20 text-emerald-600'
                        : 'bg-muted text-muted-foreground'
                    }`}
                  >
                    {isPast ? <Check className="h-4 w-4" /> : <Icon className="h-4 w-4" />}
                  </div>
                  <div className="min-w-0">
                    <p className={`font-bold truncate text-[11px] ${isActive ? 'text-indigo-600 dark:text-indigo-400' : ''}`}>
                      {st.step}. {st.label}
                    </p>
                    <p className="text-[10px] text-muted-foreground truncate hidden md:block">
                      {st.shortDesc}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </DialogHeader>

        {/* ── STEP CONTENT AREA (SINGLE MODAL SCROLLBAR) ── */}
        <div className="flex-1 overflow-y-auto px-5 pb-5 pt-0 relative space-y-4">
          {/* ═════════ STEP 1: ATTENDANCE & LOP ═════════ */}
          {currentStep === 1 && (
            <div className="pt-4 space-y-4">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 bg-indigo-50/50 dark:bg-indigo-950/20 p-3.5 rounded-xl border border-indigo-200/80 dark:border-indigo-900/60">
                <div className="flex items-center gap-3">
                  <div className="p-2 rounded-xl bg-indigo-600 text-white">
                    <Clock className="h-5 w-5" />
                  </div>
                  <div>
                    <h4 className="text-xs font-bold text-foreground">
                      {run.monthName} {run.year} Attendance & Working Days Register
                    </h4>
                    <p className="text-[11px] text-muted-foreground">
                      Attendance cut-off: <strong>{formatPrettyDate(run.startDate)}</strong> to <strong>{formatPrettyDate(run.endDate)}</strong>. Edit LOP days directly in the table below to adjust pro-rata salaries.
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleSyncAttendance}
                    disabled={isSyncingAttendance}
                    className="h-8 text-xs font-semibold gap-1.5 border-indigo-200 text-indigo-700 hover:bg-indigo-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${isSyncingAttendance ? 'animate-spin' : ''}`} />
                    Sync Biometrics
                  </Button>
                  <Badge variant="outline" className="h-8 px-2.5 text-xs font-mono font-bold bg-background">
                    Total LOP: {totalLopDays} Days
                  </Badge>
                </div>
              </div>

              {/* Attendance coverage: make missing attendance impossible to miss */}
              {totalUnmarkedDays > 0 && (
                <div
                  className={`rounded-xl border p-3 flex items-start gap-2.5 text-xs ${
                    unmarkedPolicy === 'LOP'
                      ? 'border-rose-200 bg-rose-50/60 dark:bg-rose-950/20 text-rose-900 dark:text-rose-200'
                      : 'border-amber-200 bg-amber-50/60 dark:bg-amber-950/20 text-amber-900 dark:text-amber-200'
                  }`}
                >
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold">
                      {noAttendanceRecorded
                        ? `No attendance has been recorded for ${run.monthName} ${run.year}.`
                        : `${employeesWithUnmarked} employee(s) have ${totalUnmarkedDays} working day(s) with no attendance or leave.`}
                    </p>
                    <p className="text-[11px] opacity-90 mt-0.5">
                      {unmarkedPolicy === 'LOP'
                        ? 'Company policy: unmarked working days are deducted as Loss of Pay. Mark attendance or approve leave before calculating, or override LOP per employee.'
                        : 'Company policy: unmarked working days are paid as if present. If you track attendance, mark it in Attendance → Register (or switch the policy to LOP in Pay Cycle Policy → Payroll controls).'}
                    </p>
                  </div>
                </div>
              )}

              {/* Search & Hold Filter Bar */}
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div className="relative w-72">
                  <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                  <Input
                    type="search"
                    placeholder="Search employee by name, code, dept..."
                    value={attendanceSearch}
                    onChange={(e) => setAttendanceSearch(e.target.value)}
                    className="pl-8 h-8 text-xs bg-background"
                  />
                </div>

                <div className="flex items-center gap-2">
                  {totalHeldCount > 0 && (
                    <Badge variant="outline" className="h-7 px-2.5 text-xs bg-amber-50 text-amber-800 border-amber-300 font-bold flex items-center gap-1.5 shadow-2xs">
                      <PauseCircle className="h-3.5 w-3.5 text-amber-600" />
                      {totalHeldCount} Salary on Hold
                    </Badge>
                  )}
                  <span className="text-[11px] text-muted-foreground">
                    Showing {filteredAttendanceRecords.length} of {attendanceRecords.length} Employees
                  </span>
                </div>
              </div>

              <div className="rounded-xl border border-border/80 shadow-2xs">
                <Table containerClassName="overflow-visible">
                  <TableHeader className="sticky top-0 z-30 bg-muted border-b border-border shadow-xs">
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="text-xs font-bold pl-4 sticky top-0 z-30 bg-muted">Employee</TableHead>
                      <TableHead className="text-xs font-bold sticky top-0 z-30 bg-muted">Department</TableHead>
                      <TableHead className="text-center text-xs font-bold sticky top-0 z-30 bg-muted">Cycle Days</TableHead>
                      <TableHead className="text-center text-xs font-bold sticky top-0 z-30 bg-muted" title="Cycle days minus weekly offs and holidays">Working Days</TableHead>
                      <TableHead className="text-center text-xs font-bold sticky top-0 z-30 bg-muted">Present</TableHead>
                      <TableHead className="text-center text-xs font-bold sticky top-0 z-30 bg-muted">Paid Leave</TableHead>
                      <TableHead className="text-center text-xs font-bold text-amber-700 sticky top-0 z-30 bg-muted" title="Working days with no attendance record and no approved leave">Not Marked</TableHead>
                      <TableHead className="text-center text-xs font-bold text-rose-600 sticky top-0 z-30 bg-muted">Loss of Pay (LOP)</TableHead>
                      <TableHead className="text-center text-xs font-bold text-indigo-600 sticky top-0 z-30 bg-muted">Payable Days</TableHead>
                      <TableHead className="text-center text-xs font-bold sticky top-0 z-30 bg-muted">Pro-Rata %</TableHead>
                      <TableHead className="text-center text-xs font-bold sticky top-0 z-30 bg-muted">Status</TableHead>
                      <TableHead className="text-center text-xs font-bold pr-4 sticky top-0 z-30 bg-muted">Hold Salary</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredAttendanceRecords.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={12} className="text-center py-8 text-muted-foreground text-xs">
                          {attendanceSearch
                            ? `No employee records match "${attendanceSearch}".`
                            : run.runType !== 'REGULAR'
                              ? 'Attendance and LOP do not apply to off-cycle or Full & Final runs. Go to Variable Inputs (off-cycle) or Calculate (F&F).'
                              : 'No attendance records loaded for this cycle. Click "Sync Biometrics" to fetch punch logs.'}
                        </TableCell>
                      </TableRow>
                    ) : (
                      filteredAttendanceRecords.map((r) => {
                        const isHeld = isEmpOnHold(r.employeeId);
                        return (
                          <TableRow key={r.id} className={isHeld ? 'bg-amber-500/10 hover:bg-amber-500/15' : 'hover:bg-muted/20'}>
                            <TableCell className="pl-4 py-2.5">
                              <div className="flex items-center gap-1.5">
                                <span className="font-semibold text-xs text-foreground block">{r.name}</span>
                                {isHeld && (
                                  <Badge variant="outline" className="text-[9px] px-1 py-0 bg-amber-100 text-amber-800 border-amber-300 font-bold">
                                    HELD
                                  </Badge>
                                )}
                              </div>
                              <span className="text-[10px] text-muted-foreground font-mono">{r.employeeCode}</span>
                            </TableCell>
                            <TableCell className="text-xs text-muted-foreground py-2.5">{r.department}</TableCell>
                            <TableCell className="text-center text-xs font-mono py-2.5">{r.totalCalendarDays}</TableCell>
                            <TableCell className="text-center text-xs font-mono py-2.5" title={`${r.weeklyOffs} weekly off(s), ${r.holidays} holiday(s)`}>
                              {r.workingDays ?? '-'}
                            </TableCell>
                            <TableCell className="text-center text-xs font-mono py-2.5 text-emerald-600 font-semibold">
                              {r.presentDays}
                            </TableCell>
                            <TableCell className="text-center text-xs font-mono py-2.5 text-blue-600">
                              {r.paidLeaves}
                            </TableCell>
                            <TableCell
                              className={`text-center text-xs font-mono py-2.5 ${(r.unmarkedDays ?? 0) > 0 ? 'text-amber-700 font-bold' : 'text-muted-foreground'}`}
                              title={(r.unmarkedDays ?? 0) > 0 ? (r.unmarkedPolicy === 'LOP' ? 'Counted as LOP' : 'Paid as present') : 'All working days accounted for'}
                            >
                              {r.unmarkedDays ?? 0}
                            </TableCell>
                            <TableCell className="text-center py-2.5">
                              <div className="flex flex-col items-center justify-center gap-0.5">
                                <Input
                                  type="number"
                                  min={0}
                                  step={0.5}
                                  max={r.employedDays ?? r.totalCalendarDays}
                                  value={r.lopDays}
                                  onChange={(e) => handleLopChange(r.id, Number(e.target.value))}
                                  onBlur={() => commitLop(r)}
                                  className="w-14 h-7 text-xs font-mono text-center font-bold bg-background text-rose-600 border-rose-200 focus-visible:ring-rose-400"
                                />
                                {r.isLopOverridden ? (
                                  <button
                                    type="button"
                                    onClick={() => resetLopToAttendance(r)}
                                    className="text-[9px] text-indigo-600 hover:underline cursor-pointer"
                                    title={`Attendance shows ${r.lopAutoDays ?? 0} LOP day(s)`}
                                  >
                                    Manual · reset
                                  </button>
                                ) : (r.notEmployedDays ?? 0) > 0 ? (
                                  <span className="text-[9px] text-muted-foreground" title="Days before joining or after last working day are not paid">
                                    +{r.notEmployedDays} not employed
                                  </span>
                                ) : null}
                              </div>
                            </TableCell>
                            <TableCell className="text-center text-xs font-mono font-bold text-indigo-600 py-2.5">
                              {r.payableDays}
                            </TableCell>
                            <TableCell className="text-center text-xs font-mono py-2.5">
                              <Badge
                                variant="outline"
                                className={`text-[10px] font-mono ${
                                  r.proRataFactor === 1
                                    ? 'text-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200'
                                    : 'text-amber-700 bg-amber-50 dark:bg-amber-950/40 border-amber-200'
                                }`}
                              >
                                {(r.proRataFactor * 100).toFixed(1)}%
                              </Badge>
                            </TableCell>
                            <TableCell className="text-center text-xs py-2.5">
                              <Badge
                                variant="outline"
                                className={`text-[10px] ${
                                  isHeld
                                    ? 'bg-amber-100 text-amber-800 border-amber-300 font-bold'
                                    : 'border-border text-muted-foreground'
                                }`}
                              >
                                {isHeld ? 'ON HOLD' : 'Active'}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-center py-2.5 pr-4">
                              <Button
                                size="sm"
                                variant={isHeld ? 'default' : 'outline'}
                                onClick={() => handleToggleHold(r.employeeId)}
                                className={`h-6 text-[10px] px-2 font-semibold cursor-pointer ${
                                  isHeld
                                    ? 'bg-amber-600 hover:bg-amber-700 text-white'
                                    : 'text-muted-foreground hover:text-amber-700 hover:border-amber-300'
                                }`}
                                title={isHeld ? 'Click to release salary for bank disbursement' : 'Click to hold salary from bank disbursement'}
                              >
                                {isHeld ? (
                                  <>
                                    <PlayCircle className="h-3 w-3 mr-1 inline" /> Release
                                  </>
                                ) : (
                                  <>
                                    <PauseCircle className="h-3 w-3 mr-1 inline" /> Hold
                                  </>
                                )}
                              </Button>
                            </TableCell>
                          </TableRow>
                        );
                      })
                    )}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}

          {/* ═════════ STEP 2: PRE-RUN CHECKLIST ═════════ */}
          {currentStep === 2 && (
            <div className="pt-4 space-y-4">
              <div
                className={`p-4 rounded-xl border flex items-center justify-between gap-3 ${
                  isChecklistReady
                    ? 'border-emerald-200 bg-emerald-50/60 dark:bg-emerald-950/20 text-emerald-900 dark:text-emerald-200'
                    : 'border-rose-200 bg-rose-50/60 dark:bg-rose-950/20 text-rose-900 dark:text-rose-200'
                }`}
              >
                <div className="flex items-center gap-3">
                  <div
                    className={`h-9 w-9 rounded-xl flex items-center justify-center shrink-0 ${
                      isChecklistReady ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'
                    }`}
                  >
                    {isChecklistReady ? <CheckCircle2 className="h-5 w-5" /> : <AlertTriangle className="h-5 w-5" />}
                  </div>
                  <div>
                    <h4 className="text-xs font-bold">
                      {!isChecklistReady
                        ? `${criticalIssues.length} critical issue(s) block calculation`
                        : openWarnings.length > 0
                          ? `No blocking issues • ${openWarnings.length} warning(s) to review`
                          : 'All pre-run checks passed'}
                    </h4>
                    <p className="text-[11px] opacity-90">
                      {!isChecklistReady
                        ? 'Fix the affected employees, then Re-check. Critical issues cannot be skipped.'
                        : 'Fix warnings where you can, or accept them to proceed. Use Re-check after making changes.'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {onReloadChecklist && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={handleRecheck}
                      disabled={isRechecking}
                      className="h-7 text-xs font-semibold bg-background gap-1"
                    >
                      <RefreshCw className={`h-3 w-3 ${isRechecking ? 'animate-spin' : ''}`} /> Re-check
                    </Button>
                  )}
                  {onGoToStructure && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={onGoToStructure}
                      className="h-7 text-xs font-semibold bg-background"
                    >
                      Open Salary Structures
                    </Button>
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-border/80 shadow-2xs">
                <Table containerClassName="overflow-visible">
                  <TableHeader className="sticky top-0 z-30 bg-muted border-b border-border shadow-xs">
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="text-xs font-bold pl-4 sticky top-0 z-30 bg-muted">Severity</TableHead>
                      <TableHead className="text-xs font-bold sticky top-0 z-30 bg-muted">Category</TableHead>
                      <TableHead className="text-xs font-bold sticky top-0 z-30 bg-muted">Diagnostic Item</TableHead>
                      <TableHead className="text-center text-xs font-bold sticky top-0 z-30 bg-muted">Affected</TableHead>
                      <TableHead className="text-center text-xs font-bold sticky top-0 z-30 bg-muted">Status</TableHead>
                      <TableHead className="text-right text-xs font-bold pr-4 sticky top-0 z-30 bg-muted">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {checklist.map((item) => (
                      <TableRow key={item.id} className="hover:bg-muted/20">
                        <TableCell className="pl-4 py-3">
                          <Badge
                            variant={item.severity === 'CRITICAL' ? 'destructive' : 'secondary'}
                            className="text-[10px] font-bold"
                          >
                            {item.severity}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs font-medium text-muted-foreground py-3">
                          {item.category}
                        </TableCell>
                        <TableCell className="py-3">
                          <span className="font-semibold text-xs text-foreground block">{item.title}</span>
                          <span className="text-[11px] text-muted-foreground leading-tight block">
                            {item.description}
                          </span>
                        </TableCell>
                        <TableCell className="text-center text-xs font-mono font-semibold py-3">
                          {item.affectedCount} Employees
                        </TableCell>
                        <TableCell className="text-center py-3">
                          {item.isResolved ? (
                            <Badge variant="outline" className="text-[10px] text-emerald-600 border-emerald-300 bg-emerald-50">
                              Resolved
                            </Badge>
                          ) : item.acknowledged ? (
                            <Badge variant="outline" className="text-[10px] text-sky-700 border-sky-300 bg-sky-50" title="Accepted to proceed; the data is still not fixed">
                              Accepted
                            </Badge>
                          ) : (
                            <Badge variant="outline" className={`text-[10px] ${item.severity === 'CRITICAL' ? 'text-rose-600 border-rose-300 bg-rose-50' : 'text-amber-600 border-amber-300 bg-amber-50'}`}>
                              {item.severity === 'CRITICAL' ? 'Blocking' : 'Action Needed'}
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell className="text-right py-3 pr-4">
                          {!item.isResolved ? (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => setFixingCheckId(item.id)}
                              className="h-6 text-[11px] px-2 font-semibold text-indigo-600 border-indigo-200 hover:bg-indigo-50"
                            >
                              {item.acknowledged ? 'View' : 'Resolve'}
                            </Button>
                          ) : (
                            <span className="text-xs text-emerald-600 font-medium">✓ Done</span>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}

          {/* Fix dialog: who is affected and where to fix it */}
          <Dialog open={!!fixingCheck} onOpenChange={(open) => !open && setFixingCheckId(null)}>
            <DialogContent className="max-w-2xl">
              <DialogHeader>
                <DialogTitle className="text-sm flex items-center gap-2">
                  <Badge variant={fixingCheck?.severity === 'CRITICAL' ? 'destructive' : 'secondary'} className="text-[10px]">
                    {fixingCheck?.severity}
                  </Badge>
                  {fixingCheck?.title}
                </DialogTitle>
                <DialogDescription className="text-xs">
                  {fixingCheck?.description} Open each record in a new tab, correct it, then Re-check.
                </DialogDescription>
              </DialogHeader>

              <div className="max-h-80 overflow-y-auto rounded-md border divide-y">
                {fixingCheck?.affectedEmployees.length === 0 ? (
                  <p className="p-4 text-xs text-muted-foreground">Nothing left to fix. Re-check to confirm.</p>
                ) : (
                  fixingCheck?.affectedEmployees.map((emp) => (
                    <div key={emp.id} className="flex items-center justify-between gap-3 px-3 py-2">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-foreground">
                          {emp.name} <span className="font-mono text-[10px] text-muted-foreground">{emp.code}</span>
                        </p>
                        <p className="text-[11px] text-muted-foreground">{emp.detail}</p>
                      </div>
                      {emp.fixPath && (
                        <Button size="sm" variant="outline" className="h-7 text-[11px] shrink-0" onClick={() => openFix(emp.fixPath)}>
                          {fixingCheck?.fixLabel || 'Fix'} ↗
                        </Button>
                      )}
                    </div>
                  ))
                )}
              </div>

              {fixingCheck?.severity === 'CRITICAL' ? (
                <p className="text-[11px] text-rose-700">
                  Critical issues cannot be skipped: payroll will not calculate until these records are corrected.
                </p>
              ) : (
                <p className="text-[11px] text-muted-foreground">
                  If you proceed without fixing, {fixingCheck?.affectedCount} employee(s) stay affected
                  {fixingCheck?.category === 'BANK' ? ' and are left out of the bank transfer file' : ''}
                  {fixingCheck?.category === 'PAN' ? ' and TDS is deducted at 20% where tax is due' : ''}
                  {fixingCheck?.category === 'SALARY' ? ' and get no payslip this month' : ''}.
                </p>
              )}

              <DialogFooter className="gap-2">
                {onReloadChecklist && (
                  <Button variant="outline" size="sm" className="text-xs gap-1" onClick={handleRecheck} disabled={isRechecking}>
                    <RefreshCw className={`h-3 w-3 ${isRechecking ? 'animate-spin' : ''}`} /> Re-check
                  </Button>
                )}
                {fixingCheck && fixingCheck.severity !== 'CRITICAL' && !fixingCheck.acknowledged && (
                  <Button
                    size="sm"
                    className="text-xs bg-amber-600 hover:bg-amber-700 text-white"
                    onClick={() => {
                      onAcknowledgeCheck(fixingCheck.id);
                      toast.warning(`Proceeding with "${fixingCheck.title}" unresolved for ${fixingCheck.affectedCount} employee(s).`);
                      setFixingCheckId(null);
                    }}
                  >
                    Proceed without fixing
                  </Button>
                )}
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {/* ═════════ STEP 3: VARIABLE PAY & CLAIMS ═════════ */}
          {currentStep === 3 && (
            <div className="pt-4 space-y-4">
              <div className="grid grid-cols-3 gap-3">
                <Card className="border-border/80 shadow-2xs">
                  <CardContent className="p-3">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                      Overtime Payout
                    </span>
                    <p className="text-base font-bold text-foreground font-mono mt-0.5">
                      ₹{totalOt.toLocaleString('en-IN')}
                    </p>
                  </CardContent>
                </Card>
                <Card className="border-border/80 shadow-2xs">
                  <CardContent className="p-3">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                      Bonuses & Incentives
                    </span>
                    <p className="text-base font-bold text-purple-600 font-mono mt-0.5">
                      ₹{totalBonuses.toLocaleString('en-IN')}
                    </p>
                  </CardContent>
                </Card>
                <Card className="border-border/80 shadow-2xs">
                  <CardContent className="p-3">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                      Active Loan EMIs
                    </span>
                    <p className="text-base font-bold text-rose-600 font-mono mt-0.5">
                      ₹{totalEmis.toLocaleString('en-IN')}
                    </p>
                  </CardContent>
                </Card>
              </div>

              {/* Search Variable Records */}
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div className="relative w-72">
                  <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                  <Input
                    type="search"
                    placeholder="Search employee for bonus, OT, EMI..."
                    value={variableSearch}
                    onChange={(e) => setVariableSearch(e.target.value)}
                    className="pl-8 h-8 text-xs bg-background"
                  />
                </div>
                <span className="text-[11px] text-muted-foreground">
                  Showing {filteredVariableRecords.length} of {variableRecords.length} Staff
                </span>
              </div>

              <div className="rounded-xl border border-border/80 shadow-2xs">
                <Table containerClassName="overflow-visible">
                  <TableHeader className="sticky top-0 z-30 bg-muted border-b border-border shadow-xs">
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="text-xs font-bold pl-4 sticky top-0 z-30 bg-muted">Employee</TableHead>
                      <TableHead className="text-xs font-bold sticky top-0 z-30 bg-muted">Department</TableHead>
                      <TableHead className="text-center text-xs font-bold sticky top-0 z-30 bg-muted">OT Amount (₹)</TableHead>
                      <TableHead className="text-center text-xs font-bold sticky top-0 z-30 bg-muted">Bonus (₹)</TableHead>
                      <TableHead className="text-center text-xs font-bold sticky top-0 z-30 bg-muted">Sales Incentive (₹)</TableHead>
                      <TableHead className="text-center text-xs font-bold text-rose-600 sticky top-0 z-30 bg-muted">Loan EMI (₹)</TableHead>
                      <TableHead className="text-center text-xs font-bold pr-4 sticky top-0 z-30 bg-muted">Reimbursements (₹)</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredVariableRecords.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={7} className="text-center py-8 text-muted-foreground text-xs">
                          {variableSearch ? `No staff records match "${variableSearch}".` : 'No variable pay records found.'}
                        </TableCell>
                      </TableRow>
                    ) : (
                      filteredVariableRecords.map((r) => (
                        <TableRow key={r.id} className="hover:bg-muted/20">
                          <TableCell className="pl-4 py-2.5">
                            <span className="font-semibold text-xs text-foreground block">{r.name}</span>
                            <span className="text-[10px] text-muted-foreground font-mono">{r.employeeCode}</span>
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground py-2.5">{r.department}</TableCell>
                          <TableCell className="text-center py-2.5">
                            <Input
                              type="number"
                              min={0}
                              value={r.overtimeAmount}
                              onChange={(e) => handleVariableChange(r.id, 'overtimeAmount', Number(e.target.value))}
                              onBlur={() => commitVariable(r, 'overtimeAmount')}
                              className="w-20 h-7 text-xs font-mono text-center mx-auto bg-background"
                            />
                          </TableCell>
                          <TableCell className="text-center py-2.5">
                            <Input
                              type="number"
                              min={0}
                              value={r.performanceBonus}
                              onChange={(e) => handleVariableChange(r.id, 'performanceBonus', Number(e.target.value))}
                              onBlur={() => commitVariable(r, 'performanceBonus')}
                              className="w-20 h-7 text-xs font-mono text-center mx-auto bg-background"
                            />
                          </TableCell>
                          <TableCell className="text-center py-2.5">
                            <Input
                              type="number"
                              min={0}
                              value={r.salesIncentive}
                              onChange={(e) => handleVariableChange(r.id, 'salesIncentive', Number(e.target.value))}
                              onBlur={() => commitVariable(r, 'salesIncentive')}
                              className="w-20 h-7 text-xs font-mono text-center mx-auto bg-background"
                            />
                          </TableCell>
                          <TableCell className="text-center py-2.5">
                            <Input
                              type="number"
                              min={0}
                              value={r.loanEmiDeduction}
                              onChange={(e) => handleVariableChange(r.id, 'loanEmiDeduction', Number(e.target.value))}
                              onBlur={() => commitVariable(r, 'loanEmiDeduction')}
                              className="w-20 h-7 text-xs font-mono text-center mx-auto text-rose-600 bg-background"
                            />
                          </TableCell>
                          <TableCell
                            className="text-center py-2.5 pr-4 text-xs font-mono font-semibold text-emerald-600"
                            title={
                              r.reimbursementClaims && r.reimbursementClaims.length > 0
                                ? r.reimbursementClaims.map((c) => `${c.claimCode}: ${c.title} (₹${c.amount.toLocaleString('en-IN')})`).join(', ')
                                : 'No approved expense claims pending payout'
                            }
                          >
                            {r.reimbursementPayout > 0 ? `+₹${r.reimbursementPayout.toLocaleString('en-IN')}` : '₹0'}
                            {r.reimbursementClaims && r.reimbursementClaims.length > 0 && (
                              <span className="block text-[9px] text-muted-foreground font-normal">
                                {r.reimbursementClaims.length} approved claim(s)
                              </span>
                            )}
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}

          {/* ═════════ STEP 4: CALCULATE & REVIEW ═════════ */}
          {currentStep === 4 && (
            <div className="pt-4 space-y-4">
              {/* Financial KPI Banner */}
              <div className="grid grid-cols-3 gap-3">
                <Card className="border-border/80 shadow-2xs">
                  <CardContent className="p-3">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                      Gross Wages
                    </span>
                    <p className="text-xl font-bold text-foreground font-mono mt-0.5">
                      ₹{(run.totalGross ?? 0).toLocaleString('en-IN')}
                    </p>
                    <span className="text-[10px] text-muted-foreground">Headcount: {run.headcount} Staff</span>
                  </CardContent>
                </Card>

                <Card className="border-border/80 shadow-2xs">
                  <CardContent className="p-3">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                      Total Deductions
                    </span>
                    <p className="text-xl font-bold text-rose-600 font-mono mt-0.5">
                      -₹{(run.totalDeductions ?? 0).toLocaleString('en-IN')}
                    </p>
                    <span className="text-[10px] text-rose-600 font-medium">PF, ESIC, PT, TDS</span>
                  </CardContent>
                </Card>

                <Card className={`border-border/80 shadow-2xs ${heldRecords.length > 0 ? 'bg-amber-50/40 dark:bg-amber-950/20 border-amber-200' : 'bg-emerald-50/40 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-900'}`}>
                  <CardContent className="p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                        Disbursement Net
                      </span>
                      {heldRecords.length > 0 && (
                        <Badge variant="outline" className="text-[10px] bg-amber-100 text-amber-800 border-amber-300 font-bold">
                          {heldRecords.length} on Hold
                        </Badge>
                      )}
                    </div>
                    <p className="text-xl font-bold text-emerald-600 font-mono mt-0.5">
                      ₹{(actualDisbursementNet ?? 0).toLocaleString('en-IN')}
                    </p>
                    <span className="text-[10px] text-muted-foreground">
                      {heldRecords.length > 0
                        ? `₹${(totalHeldAmount ?? 0).toLocaleString('en-IN')} withheld from bank batch`
                        : 'Ready for Bank Transfer'}
                    </span>
                  </CardContent>
                </Card>
              </div>

              {/* Search & Actions Bar */}
              <div className="flex items-center justify-between gap-3">
                <div className="relative w-64">
                  <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                  <Input
                    type="search"
                    placeholder="Search employee or code..."
                    value={reviewSearch}
                    onChange={(e) => setReviewSearch(e.target.value)}
                    className="pl-8 h-8 text-xs bg-background"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2">
                  {!isLocked && (
                    <Button
                      size="sm"
                      disabled={isCalculating || isActing}
                      onClick={onExecuteCalculation}
                      className="h-8 text-xs font-semibold gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer shadow-xs"
                    >
                      {isCalculating ? (
                        <>
                          <RefreshCw className="h-3.5 w-3.5 animate-spin" /> Calculating Wages...
                        </>
                      ) : (
                        <>
                          <Play className="h-3.5 w-3.5 fill-current" />
                          {run.status === 'DRAFT' ? 'Confirm & Calculate Salary' : 'Recalculate Salary'}
                        </>
                      )}
                    </Button>
                  )}

                  {run.status === 'CALCULATED' && onApproveRun && (
                    <Button
                      size="sm"
                      disabled={isActing}
                      onClick={() => act(onApproveRun)}
                      title="A different person from the one who calculated the run must approve it"
                      className="h-8 text-xs font-semibold gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer"
                    >
                      <Check className="h-3.5 w-3.5" /> Approve Payroll
                    </Button>
                  )}

                  {isLocked && !run.payslipsPublishedAt && onPublishRun && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={isActing}
                      onClick={() => act(onPublishRun)}
                      className="h-8 text-xs font-semibold gap-1.5 border-indigo-300 text-indigo-700"
                    >
                      <Send className="h-3.5 w-3.5" /> Publish Payslips
                    </Button>
                  )}

                  {run.status === 'APPROVED' && onMarkPaid && (
                    <Button
                      size="sm"
                      disabled={isActing}
                      onClick={() => act(onMarkPaid)}
                      className="h-8 text-xs font-semibold gap-1.5 bg-emerald-700 hover:bg-emerald-800 text-white"
                    >
                      <Banknote className="h-3.5 w-3.5" /> Mark as Paid
                    </Button>
                  )}

                  {(run.status === 'CALCULATED' || run.status === 'APPROVED') && onRevertRun && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={isActing}
                      onClick={() => setIsRevertOpen(true)}
                      className="h-8 text-xs font-semibold gap-1.5 text-rose-700 border-rose-200 hover:bg-rose-50"
                    >
                      <Undo2 className="h-3.5 w-3.5" /> Revert
                    </Button>
                  )}

                  {onLoadAudit && (
                    <Button size="sm" variant="ghost" onClick={toggleHistory} className="h-8 text-xs gap-1.5">
                      <History className="h-3.5 w-3.5" /> {isHistoryOpen ? 'Hide history' : 'History'}
                    </Button>
                  )}
                </div>
              </div>

              {/* Who did what: maker-checker and publication */}
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
                {run.calculatedBy && <span>Calculated by <strong className="text-foreground">{run.calculatedBy}</strong></span>}
                {run.approvedBy && <span>Approved by <strong className="text-foreground">{run.approvedBy}</strong></span>}
                {run.paidBy && <span>Marked paid by <strong className="text-foreground">{run.paidBy}</strong></span>}
                <span>
                  Payslips:{' '}
                  {run.payslipsPublishedAt ? (
                    <strong className="text-emerald-700">published {formatPrettyDate(run.payslipsPublishedAt)}</strong>
                  ) : (
                    <strong className="text-amber-700">not visible to employees yet</strong>
                  )}
                </span>
                {varianceComparedWith && <span>Compared with <strong className="text-foreground">{varianceComparedWith}</strong></span>}
              </div>

              {/* Revert with a mandatory reason */}
              {isRevertOpen && (
                <div className="rounded-xl border border-rose-200 bg-rose-50/50 dark:bg-rose-950/20 p-3 space-y-2">
                  <p className="text-xs font-semibold text-rose-800 dark:text-rose-300">
                    Revert to {run.status === 'APPROVED' ? 'CALCULATED' : 'DRAFT'}: the approval and publication are cleared and the reason is kept in the run history.
                  </p>
                  <Textarea
                    value={revertReason}
                    onChange={(e) => setRevertReason(e.target.value)}
                    placeholder="Why is this run being reverted?"
                    className="text-xs min-h-[60px] bg-background"
                  />
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setIsRevertOpen(false)}>
                      Cancel
                    </Button>
                    <Button size="sm" className="h-7 text-xs bg-rose-600 hover:bg-rose-700 text-white" disabled={isActing} onClick={submitRevert}>
                      Confirm revert
                    </Button>
                  </div>
                </div>
              )}

              {/* Run history (audit trail) */}
              {isHistoryOpen && (
                <div className="rounded-xl border border-border/80 bg-muted/20 p-3 max-h-56 overflow-y-auto">
                  {!audit ? (
                    <p className="text-xs text-muted-foreground">Loading history…</p>
                  ) : audit.length === 0 ? (
                    <p className="text-xs text-muted-foreground">No history recorded for this run.</p>
                  ) : (
                    <ul className="space-y-1.5">
                      {audit.map((a) => (
                        <li key={a.id} className="text-[11px] leading-snug">
                          <span className="font-mono text-muted-foreground">{new Date(a.createdAt).toLocaleString('en-IN')}</span>{' '}
                          <strong>{a.action.replace(/_/g, ' ').toLowerCase()}</strong>
                          {a.fromStatus && a.toStatus && a.fromStatus !== a.toStatus && ` ${a.fromStatus} → ${a.toStatus}`}
                          {a.actor && <span className="text-muted-foreground"> by {a.actor}</span>}
                          {a.reason && <span className="block pl-4 text-rose-700">Reason: {a.reason}</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {/* Employee Wages Review Table */}
              <div className="rounded-xl border border-border/80 shadow-2xs">
                <Table containerClassName="overflow-visible">
                  <TableHeader className="sticky top-0 z-30 bg-muted border-b border-border shadow-xs">
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="text-xs font-bold pl-4 sticky top-0 z-30 bg-muted">Employee</TableHead>
                      <TableHead className="text-xs font-bold sticky top-0 z-30 bg-muted">Department</TableHead>
                      <TableHead className="text-center text-xs font-bold sticky top-0 z-30 bg-muted">Paid Days</TableHead>
                      <TableHead className="text-right text-xs font-bold sticky top-0 z-30 bg-muted">Basic</TableHead>
                      <TableHead className="text-right text-xs font-bold sticky top-0 z-30 bg-muted">Gross</TableHead>
                      <TableHead className="text-right text-xs font-bold text-rose-600 sticky top-0 z-30 bg-muted">Deductions</TableHead>
                      <TableHead className="text-right text-xs font-bold text-emerald-600 sticky top-0 z-30 bg-muted">Net Pay</TableHead>
                      <TableHead className="text-right text-xs font-bold sticky top-0 z-30 bg-muted">
                        {varianceComparedWith ? `vs ${varianceComparedWith}` : 'vs Last Month'}
                      </TableHead>
                      <TableHead className="text-center text-xs font-bold pr-4 sticky top-0 z-30 bg-muted">Hold Salary</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredReviewRecords.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={9} className="text-center py-8 text-muted-foreground text-xs">
                          {run.status === 'DRAFT'
                            ? 'Run is in DRAFT mode (₹0 wages). Click "Confirm & Calculate Salary" above to calculate employee wages.'
                            : 'No employee review records match your query.'}
                        </TableCell>
                      </TableRow>
                    ) : (
                      filteredReviewRecords.map((r) => {
                        const isHeld = isEmpOnHold(r.employeeId);
                        return (
                          <TableRow key={r.id} className={isHeld ? 'bg-amber-500/10' : 'hover:bg-muted/20'}>
                            <TableCell className="pl-4 py-2.5">
                              <span className="font-semibold text-xs text-foreground block">{r.name}</span>
                              <span className="text-[10px] text-muted-foreground font-mono">{r.employeeCode}</span>
                            </TableCell>
                            <TableCell className="text-xs text-muted-foreground py-2.5">{r.department}</TableCell>
                            <TableCell className="text-center text-xs font-mono py-2.5">{r.paidDays}</TableCell>
                            <TableCell className="text-right text-xs font-mono py-2.5">
                              ₹{(r.basicSalary ?? 0).toLocaleString('en-IN')}
                            </TableCell>
                            <TableCell className="text-right text-xs font-mono font-semibold py-2.5">
                              ₹{(r.grossPay ?? (r as any).grossSalary ?? 0).toLocaleString('en-IN')}
                            </TableCell>
                            <TableCell className="text-right text-xs font-mono text-rose-600 py-2.5">
                              -₹{(r.totalDeductions ?? 0).toLocaleString('en-IN')}
                            </TableCell>
                            <TableCell className="text-right text-xs font-mono font-bold text-emerald-600 py-2.5">
                              <div className="flex items-center justify-end gap-1.5">
                                {isHeld && (
                                  <Badge variant="outline" className="text-[9px] px-1 py-0 bg-amber-100 text-amber-800 border-amber-300 font-bold">
                                    HELD
                                  </Badge>
                                )}
                                <span>₹{(r.netPay ?? 0).toLocaleString('en-IN')}</span>
                              </div>
                            </TableCell>
                            <TableCell className="text-right text-[11px] font-mono py-2.5" title={r.exceptionReason}>
                              {(r.varianceFlags ?? []).includes('NEW_IN_PAYROLL') ? (
                                <Badge variant="outline" className="text-[9px] bg-sky-50 text-sky-700 border-sky-300">NEW</Badge>
                              ) : !varianceComparedWith ? (
                                <span className="text-muted-foreground">—</span>
                              ) : (
                                <span className={(r.varianceFlags ?? []).includes('VARIANCE') ? 'font-bold text-amber-700' : 'text-muted-foreground'}>
                                  {r.variancePercentage > 0 ? '+' : ''}{r.variancePercentage}%
                                </span>
                              )}
                            </TableCell>
                            <TableCell className="text-center py-2.5 pr-4">
                              <Button
                                size="sm"
                                variant={isHeld ? 'default' : 'outline'}
                                disabled={isLocked && (!isHeld || !onReleaseHold)}
                                onClick={() =>
                                  isLocked
                                    ? onReleaseHold && act(() => onReleaseHold(r.id))
                                    : handleToggleHold(r.employeeId)
                                }
                                className={`h-6 text-[10px] px-2 font-semibold cursor-pointer ${
                                  isHeld
                                    ? 'bg-amber-600 hover:bg-amber-700 text-white'
                                    : 'text-muted-foreground hover:text-amber-700 hover:border-amber-300'
                                }`}
                                title={isHeld ? 'Click to release salary for bank disbursement' : 'Click to hold salary from bank disbursement'}
                              >
                                {isHeld ? (
                                  <>
                                    <PlayCircle className="h-3 w-3 mr-1 inline" /> Release
                                  </>
                                ) : (
                                  <>
                                    <PauseCircle className="h-3 w-3 mr-1 inline" /> Hold
                                  </>
                                )}
                              </Button>
                            </TableCell>
                          </TableRow>
                        );
                      })
                    )}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}
        </div>

        {/* ── MODAL FOOTER WITH PREV / NEXT NAVIGATION ── */}
        <DialogFooter className="px-6 py-3.5 border-t border-border/80 bg-muted/20 shrink-0 flex items-center justify-between sm:justify-between w-full">
          <Button variant="outline" size="sm" onClick={onClose} className="text-xs cursor-pointer">
            Close
          </Button>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={currentStep === 1}
              onClick={() => setCurrentStep((prev) => Math.max(1, prev - 1))}
              className="text-xs gap-1 cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Previous
            </Button>

            {currentStep < 4 ? (
              <Button
                type="button"
                size="sm"
                onClick={() => setCurrentStep((prev) => Math.min(4, prev + 1))}
                className="text-xs font-semibold gap-1 bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer"
              >
                Next Step <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            ) : isLocked ? null : (
              <Button
                type="button"
                size="sm"
                disabled={isCalculating}
                onClick={onExecuteCalculation}
                className="text-xs font-semibold gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer"
              >
                {isCalculating ? (
                  <>
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" /> Calculating...
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5 fill-current" />
                    {run.status === 'DRAFT' ? 'Confirm & Calculate Payroll' : 'Recalculate Payroll'}
                  </>
                )}
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
