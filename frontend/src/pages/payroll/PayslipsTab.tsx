import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Eye, Printer, Search, FileText, BadgeCheck, EyeOff, PauseCircle, Download } from 'lucide-react';
import { downloadPayslipPdf } from './payslip-pdf';
import { toast } from 'sonner';
import { payrollRunsApi, payslipsApi } from '@/api/payroll';
import type { Payslip, PayslipComponent } from '@/api/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const ALL_RUNS = 'ALL';
const inr = (n: number | null | undefined) => `₹${Math.round(n || 0).toLocaleString('en-IN')}`;

function numberToIndianWords(num: number): string {
  if (!num || num <= 0) return 'Zero Rupees Only';
  num = Math.round(num);
  const a = [
    '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
    'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen',
  ];
  const b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const belowThousand = (n: number): string => {
    let str = '';
    if (n >= 100) {
      str += a[Math.floor(n / 100)] + ' Hundred ';
      n %= 100;
    }
    if (n >= 20) str += b[Math.floor(n / 10)] + (n % 10 !== 0 ? ' ' + a[n % 10] : '') + ' ';
    else if (n > 0) str += a[n] + ' ';
    return str;
  };
  let result = '';
  const crore = Math.floor(num / 10000000);
  num %= 10000000;
  const lakh = Math.floor(num / 100000);
  num %= 100000;
  const thousand = Math.floor(num / 1000);
  num %= 1000;
  if (crore > 0) result += belowThousand(crore) + 'Crore ';
  if (lakh > 0) result += belowThousand(lakh) + 'Lakh ';
  if (thousand > 0) result += belowThousand(thousand) + 'Thousand ';
  if (num > 0) result += belowThousand(num);
  return result.trim() ? `Rupees ${result.trim()} Only` : 'Zero Rupees Only';
}

const periodOf = (p: Pick<Payslip, 'payrollRun'>) => {
  const run = p.payrollRun;
  if (!run) return '-';
  const label = `${MONTH_NAMES[run.month - 1]} ${run.year}`;
  return run.runType && run.runType !== 'REGULAR' ? `${label} · ${run.title || run.runType}` : label;
};

const totalDeductionsOf = (p: Payslip) => p.pf + p.esic + p.professionalTax + p.otherDeductions + (p.tds || 0);

/**
 * Prints just the payslip through a hidden iframe (no pop-up needed). The
 * app's styles are copied in and resolved against this site's address.
 */
function printElement(node: HTMLElement, title: string) {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  Object.assign(iframe.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0' });
  document.body.appendChild(iframe);
  const doc = iframe.contentDocument;
  const win = iframe.contentWindow;
  if (!doc || !win) {
    iframe.remove();
    toast.error('Printing is not available in this browser.');
    return;
  }
  const styles = Array.from(document.querySelectorAll('link[rel="stylesheet"], style'))
    .map((el) => el.outerHTML)
    .join('\n');
  doc.open();
  doc.write(`<!doctype html><html><head><base href="${window.location.origin}/"><title>${title}</title>${styles}
    <style>@page{size:A4;margin:12mm} body{background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}</style>
    </head><body>${node.outerHTML}</body></html>`);
  doc.close();
  // Give linked stylesheets a moment to load before printing
  setTimeout(() => {
    win.focus();
    win.print();
    setTimeout(() => iframe.remove(), 1000);
  }, 500);
}

function Field({ label, value, mono, tone }: { label: string; value: React.ReactNode; mono?: boolean; tone?: string }) {
  return (
    <div>
      <span className="text-[10px] uppercase font-semibold text-muted-foreground block">{label}</span>
      <span className={`font-medium ${mono ? 'font-mono' : ''} ${tone || 'text-foreground'}`}>{value}</span>
    </div>
  );
}

export function PayslipsTab({ companyId }: { companyId?: string }) {
  const [payrollRunId, setPayrollRunId] = useState<string>(ALL_RUNS);
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [viewingId, setViewingId] = useState<string | null>(null);
  const printableRef = useRef<HTMLDivElement>(null);

  const { data: runs } = useQuery({
    queryKey: ['payroll-runs', companyId],
    queryFn: () => payrollRunsApi.list(companyId),
    enabled: !!companyId,
  });

  const { data: payslips, isLoading } = useQuery({
    queryKey: ['payslips', payrollRunId, companyId],
    queryFn: () => payslipsApi.list({ payrollRunId: payrollRunId === ALL_RUNS ? undefined : payrollRunId, companyId }),
    enabled: !!companyId,
  });

  // The single-payslip endpoint adds year-to-date totals
  const { data: viewing, isLoading: isLoadingSlip } = useQuery({
    queryKey: ['payslip', viewingId],
    queryFn: () => payslipsApi.get(viewingId as string),
    enabled: !!viewingId,
  });

  const filteredPayslips = (payslips || []).filter((p) => {
    if (!searchTerm.trim()) return true;
    const term = searchTerm.toLowerCase();
    const fullName = `${p.employee?.firstName || ''} ${p.employee?.lastName || ''}`.toLowerCase();
    return fullName.includes(term) || (p.employee?.employeeCode || '').toLowerCase().includes(term);
  });

  const totalGross = filteredPayslips.reduce((sum, p) => sum + p.grossEarnings, 0);
  const totalDeductions = filteredPayslips.reduce((sum, p) => sum + totalDeductionsOf(p), 0);
  const totalNet = filteredPayslips.reduce((sum, p) => sum + p.netPay, 0);

  const earningComponents = viewing?.components?.filter((c) => c.type === 'EARNING') || [];
  const deductionComponents = viewing?.components?.filter((c) => c.type === 'DEDUCTION') || [];
  // Older payslips may lack itemised statutory lines; show the stored totals for those
  const hasCode = (codes: string[]) =>
    deductionComponents.some((c: PayslipComponent) => codes.includes((c.code || '').toUpperCase()));
  const fallbackDeductions: Array<[string, number]> = viewing
    ? ([
        ['Provident Fund (Employee)', hasCode(['PF', 'PF_EE', 'EPF', 'EPF_EE', 'PROVIDENT_FUND']) ? 0 : viewing.pf],
        ['ESIC (Employee)', hasCode(['ESI', 'ESI_EE', 'ESIC', 'ESIC_EE']) ? 0 : viewing.esic],
        ['Professional Tax', hasCode(['PT', 'PROF_TAX', 'PROFESSIONAL_TAX']) ? 0 : viewing.professionalTax],
        ['Income Tax (TDS)', hasCode(['TDS']) ? 0 : viewing.tds || 0],
        ['Other Deductions', deductionComponents.length > 0 ? 0 : viewing.otherDeductions],
      ] as Array<[string, number]>).filter(([, amount]) => amount > 0)
    : [];

  const company = viewing?.employee?.company;
  const companyAddress = company
    ? [company.registeredAddress, company.city, company.state, company.pincode].filter(Boolean).join(', ')
    : '';
  const employerContributions: Array<[string, number]> = viewing
    ? ([
        ['Employer PF (EPF)', viewing.employerEpf || 0],
        ['Pension (EPS)', viewing.employerEps || 0],
        ['EDLI + PF admin', (viewing.employerEdli || 0) + (viewing.employerPfAdmin || 0)],
        ['Employer ESI', viewing.employerEsi || 0],
        ['Employer LWF', viewing.employerLwf || 0],
      ] as Array<[string, number]>).filter(([, amount]) => amount > 0)
    : [];
  const paymentMode = !viewing
    ? '-'
    : viewing.isHeld
      ? 'On hold'
      : viewing.employee?.bankAccountNumber
        ? 'Bank transfer'
        : 'Cash / cheque (no bank account on record)';
  const notProvided = <span className="text-muted-foreground italic">Not provided</span>;

  const handlePrint = () => {
    if (!printableRef.current || !viewing) return;
    printElement(
      printableRef.current,
      `Payslip ${viewing.employee?.employeeCode || ''} ${periodOf(viewing)}`,
    );
  };

  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  // Fetches the full payslip (with year-to-date) and downloads it as a PDF file
  const handleDownloadPdf = async (id: string) => {
    setDownloadingId(id);
    try {
      const full = viewing?.id === id ? viewing : await payslipsApi.get(id);
      downloadPayslipPdf(full);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || err?.message || 'Could not create the payslip PDF');
    } finally {
      setDownloadingId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* ── SUMMARY KPIS ── */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        <Card className="border-border/70 shadow-2xs">
          <CardContent className="p-3.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Payslips</span>
            <p className="text-xl font-bold text-foreground mt-0.5">{filteredPayslips.length}</p>
            <span className="text-[10px] text-muted-foreground">For the selected run</span>
          </CardContent>
        </Card>
        <Card className="border-border/70 shadow-2xs">
          <CardContent className="p-3.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Gross Earnings</span>
            <p className="text-xl font-bold text-foreground mt-0.5 font-mono">{inr(totalGross)}</p>
            <span className="text-[10px] text-muted-foreground">Including reimbursements</span>
          </CardContent>
        </Card>
        <Card className="border-border/70 shadow-2xs">
          <CardContent className="p-3.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Deductions</span>
            <p className="text-xl font-bold text-rose-600 mt-0.5 font-mono">-{inr(totalDeductions)}</p>
            <span className="text-[10px] text-rose-500/80">PF, ESIC, PT, TDS & other</span>
          </CardContent>
        </Card>
        <Card className="border-border/70 shadow-2xs">
          <CardContent className="p-3.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Net Payout</span>
            <p className="text-xl font-bold text-emerald-600 mt-0.5 font-mono">{inr(totalNet)}</p>
            <span className="text-[10px] text-emerald-600/80">Take-home total</span>
          </CardContent>
        </Card>
      </div>

      {/* ── MAIN TABLE CARD ── */}
      <Card className="shadow-2xs border-border/80">
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3">
          <div>
            <CardTitle className="text-base font-semibold flex items-center gap-2">
              <FileText className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              Employee Payslips
            </CardTitle>
            <CardDescription className="text-xs">
              Payslips from calculated runs. Employees see theirs only after the run is published.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative w-56">
              <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                placeholder="Search employee..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="pl-8 h-8 text-xs"
              />
            </div>
            <div className="w-64">
              <Select value={payrollRunId} onValueChange={setPayrollRunId}>
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue placeholder="All payroll runs" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL_RUNS}>All payroll runs</SelectItem>
                  {runs?.map((r) => (
                    <SelectItem key={r.id} value={r.id}>
                      {r.title || `${MONTH_NAMES[r.month - 1]} ${r.year}`} ({r.status})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>

        <CardContent>
          <div className="rounded-md border border-border/60 overflow-x-auto">
            <Table>
              <TableHeader className="bg-muted/40">
                <TableRow>
                  <TableHead className="text-xs font-semibold">Employee</TableHead>
                  <TableHead className="text-xs font-semibold">Period</TableHead>
                  <TableHead className="text-xs font-semibold text-center">Paid Days</TableHead>
                  <TableHead className="text-xs font-semibold">Gross</TableHead>
                  <TableHead className="text-xs font-semibold text-rose-600">PF</TableHead>
                  <TableHead className="text-xs font-semibold text-rose-600">ESIC</TableHead>
                  <TableHead className="text-xs font-semibold text-rose-600">PT</TableHead>
                  <TableHead className="text-xs font-semibold text-rose-600">TDS</TableHead>
                  <TableHead className="text-xs font-semibold text-emerald-600">Net Pay</TableHead>
                  <TableHead className="text-xs font-semibold text-right pr-4">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading && (
                  <TableRow>
                    <TableCell colSpan={10} className="text-center py-8 text-xs text-muted-foreground">
                      Loading payslips...
                    </TableCell>
                  </TableRow>
                )}
                {!isLoading && filteredPayslips.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={10} className="text-center py-10 text-xs text-muted-foreground">
                      No payslips found. Calculate a payroll run in Payroll Processing to generate payslips.
                    </TableCell>
                  </TableRow>
                )}
                {filteredPayslips.map((p) => (
                  <TableRow key={p.id} className="hover:bg-muted/30 transition-colors">
                    <TableCell className="text-xs font-medium py-2.5">
                      <div className="font-semibold text-foreground flex items-center gap-1.5">
                        {p.employee ? `${p.employee.firstName} ${p.employee.lastName}` : 'Employee'}
                        {p.isHeld && (
                          <Badge variant="outline" className="text-[9px] px-1 py-0 bg-amber-50 text-amber-800 border-amber-300 gap-0.5">
                            <PauseCircle className="h-2.5 w-2.5" /> HELD
                          </Badge>
                        )}
                      </div>
                      <span className="text-[10px] text-muted-foreground font-mono">
                        {p.employee?.employeeCode || '-'} {p.employee?.designation?.title ? `• ${p.employee.designation.title}` : ''}
                      </span>
                    </TableCell>
                    <TableCell className="text-xs py-2.5">
                      <div className="flex flex-col gap-1 items-start">
                        <Badge variant="outline" className="text-[10px] font-medium border-border/60">
                          {periodOf(p)}
                        </Badge>
                        {!p.payrollRun?.payslipsPublishedAt && (
                          <span className="text-[10px] text-amber-700 flex items-center gap-1" title="Employees cannot see this payslip until the run is published">
                            <EyeOff className="h-3 w-3" /> Not published
                          </span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="text-xs font-mono text-center py-2.5">
                      {p.totalDays ? `${p.paidDays}/${p.totalDays}` : '-'}
                    </TableCell>
                    <TableCell className="text-xs font-medium font-mono py-2.5">{inr(p.grossEarnings)}</TableCell>
                    <TableCell className="text-xs font-mono text-rose-600 py-2.5">{inr(p.pf)}</TableCell>
                    <TableCell className="text-xs font-mono text-rose-600 py-2.5">{inr(p.esic)}</TableCell>
                    <TableCell className="text-xs font-mono text-rose-600 py-2.5">{inr(p.professionalTax)}</TableCell>
                    <TableCell className="text-xs font-mono text-rose-600 py-2.5">{inr(p.tds)}</TableCell>
                    <TableCell className="text-xs font-bold text-emerald-600 font-mono py-2.5">{inr(p.netPay)}</TableCell>
                    <TableCell className="text-right py-2.5 pr-3">
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-7 text-xs gap-1.5 border-border/80 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 text-foreground"
                          onClick={() => setViewingId(p.id)}
                        >
                          <Eye className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                          View
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          title="Download PDF"
                          disabled={downloadingId === p.id}
                          className="h-7 w-7 p-0 border-border/80"
                          onClick={() => handleDownloadPdf(p.id)}
                        >
                          <Download className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* ── PAYSLIP ── */}
      <Dialog open={!!viewingId} onOpenChange={(v) => !v && setViewingId(null)}>
        <DialogContent className="max-w-3xl max-h-[92vh] overflow-y-auto p-0 border-border/80">
          <DialogHeader className="p-4 border-b border-border/60 bg-muted/20 flex flex-row items-center justify-between">
            <div className="flex items-center gap-2">
              <BadgeCheck className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
              <div>
                <DialogTitle className="text-base font-bold">Salary Slip</DialogTitle>
                <p className="text-[11px] text-muted-foreground">
                  {viewing ? periodOf(viewing) : 'Loading…'} • Confidential
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 mr-6">
              <Button
                size="sm"
                disabled={!viewing || downloadingId === viewing?.id}
                className="h-8 gap-1.5 text-xs bg-indigo-600 hover:bg-indigo-700 text-white"
                onClick={() => viewing && handleDownloadPdf(viewing.id)}
              >
                <Download className="h-3.5 w-3.5" />
                Download PDF
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={!viewing}
                className="h-8 gap-1.5 text-xs border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/60"
                onClick={handlePrint}
              >
                <Printer className="h-3.5 w-3.5" />
                Print
              </Button>
            </div>
          </DialogHeader>

          {isLoadingSlip && <p className="p-6 text-xs text-muted-foreground">Loading payslip…</p>}

          {viewing && (
            <div ref={printableRef} className="p-6 space-y-5 bg-background text-foreground">
              {!viewing.payrollRun?.payslipsPublishedAt && (
                <div className="rounded-md border border-amber-300 bg-amber-50 text-amber-900 px-3 py-2 text-[11px]">
                  Draft: this payslip has not been published to the employee yet.
                </div>
              )}

              {/* Company header */}
              <div className="border-b-2 border-primary/20 pb-4 text-center">
                <h2 className="text-xl font-black tracking-tight uppercase">{company?.name || '-'}</h2>
                {companyAddress && <p className="text-xs text-muted-foreground mt-0.5">{companyAddress}</p>}
                <div className="flex items-center justify-center gap-3 text-[11px] text-muted-foreground mt-1">
                  {company?.pan && <span>PAN: {company.pan}</span>}
                  {company?.pan && company?.code && <span>•</span>}
                  {company?.code && <span>Company code: {company.code}</span>}
                </div>
                <div className="mt-2.5 inline-block bg-primary/10 text-primary font-bold text-xs uppercase px-3 py-1 rounded-sm tracking-wider">
                  Payslip for {periodOf(viewing)}
                </div>
              </div>

              {/* Employee details */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-muted/30 border border-border/70 rounded-md p-3.5 text-xs">
                <Field label="Employee Name" value={<strong>{viewing.employee?.firstName} {viewing.employee?.lastName}</strong>} />
                <Field label="Employee ID" value={viewing.employee?.employeeCode || '-'} mono />
                <Field label="Designation" value={viewing.employee?.designation?.title || notProvided} />
                <Field label="Department" value={viewing.employee?.department?.name || notProvided} />
                <Field label="PAN" value={viewing.employee?.panNumber || notProvided} mono />
                <Field label="UAN / PF No." value={viewing.employee?.uanNumber || viewing.employee?.pfMemberId || notProvided} mono />
                <Field label="ESIC IP No." value={viewing.employee?.esicNumber || notProvided} mono />
                <Field label="Date of Joining" value={viewing.employee?.dateOfJoining ? new Date(viewing.employee.dateOfJoining).toLocaleDateString('en-IN') : notProvided} />
                <Field label="Bank" value={viewing.employee?.bankName || notProvided} />
                <Field
                  label="Bank A/C No."
                  value={viewing.employee?.bankAccountNumber ? `••••${viewing.employee.bankAccountNumber.slice(-4)}` : notProvided}
                  mono
                />
                <Field label="Payment Mode" value={paymentMode} tone={viewing.isHeld ? 'text-amber-700 font-semibold' : 'text-foreground'} />
                <Field label="Tax Regime" value={viewing.taxRegime === 'OLD' ? 'Old regime' : viewing.taxRegime === 'NEW' ? 'New regime (115BAC)' : '-'} />
                {viewing.totalDays ? (
                  <>
                    <Field label="Days in Period" value={viewing.totalDays} />
                    <Field label="Paid Days" value={<strong>{viewing.paidDays}</strong>} />
                    <Field label="LOP Days" value={viewing.lopDays || 0} tone={(viewing.lopDays || 0) > 0 ? 'text-rose-600' : 'text-foreground'} />
                  </>
                ) : null}
              </div>

              {/* Earnings and deductions */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="border border-border/80 rounded-md overflow-hidden flex flex-col justify-between">
                  <div>
                    <div className="bg-emerald-500/10 border-b border-border/60 px-3.5 py-2 font-bold text-xs text-emerald-700 dark:text-emerald-400 uppercase tracking-wider flex justify-between">
                      <span>Earnings</span>
                      <span>Amount</span>
                    </div>
                    <div className="divide-y divide-border/40 text-xs">
                      {earningComponents.map((c) => (
                        <div key={c.id} className="flex justify-between px-3.5 py-1.5">
                          <span className="text-muted-foreground">{c.name}</span>
                          <span className="font-mono font-medium">{inr(c.amount)}</span>
                        </div>
                      ))}
                      {earningComponents.length === 0 && (
                        <div className="flex justify-between px-3.5 py-1.5">
                          <span className="text-muted-foreground">Gross earnings (not itemised)</span>
                          <span className="font-mono font-medium">{inr(viewing.grossEarnings)}</span>
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="bg-emerald-50/50 dark:bg-emerald-950/20 border-t border-border/70 px-3.5 py-2 flex justify-between font-bold text-xs text-emerald-700 dark:text-emerald-400">
                    <span>Gross Earnings (A)</span>
                    <span className="font-mono">{inr(viewing.grossEarnings)}</span>
                  </div>
                </div>

                <div className="border border-border/80 rounded-md overflow-hidden flex flex-col justify-between">
                  <div>
                    <div className="bg-rose-500/10 border-b border-border/60 px-3.5 py-2 font-bold text-xs text-rose-700 dark:text-rose-400 uppercase tracking-wider flex justify-between">
                      <span>Deductions</span>
                      <span>Amount</span>
                    </div>
                    <div className="divide-y divide-border/40 text-xs">
                      {deductionComponents.map((c) => (
                        <div key={c.id} className="flex justify-between px-3.5 py-1.5">
                          <span className="text-muted-foreground">{c.name}</span>
                          <span className="font-mono font-medium text-rose-600">{inr(c.amount)}</span>
                        </div>
                      ))}
                      {fallbackDeductions.map(([label, amount]) => (
                        <div key={label} className="flex justify-between px-3.5 py-1.5">
                          <span className="text-muted-foreground">{label}</span>
                          <span className="font-mono font-medium text-rose-600">{inr(amount)}</span>
                        </div>
                      ))}
                      {deductionComponents.length === 0 && fallbackDeductions.length === 0 && (
                        <div className="px-3.5 py-1.5 text-muted-foreground">No deductions</div>
                      )}
                    </div>
                  </div>
                  <div className="bg-rose-50/50 dark:bg-rose-950/20 border-t border-border/70 px-3.5 py-2 flex justify-between font-bold text-xs text-rose-700 dark:text-rose-400">
                    <span>Total Deductions (B)</span>
                    <span className="font-mono">-{inr(totalDeductionsOf(viewing))}</span>
                  </div>
                </div>
              </div>

              {/* Net pay */}
              <div className="bg-primary/5 border border-primary/20 rounded-md p-4 space-y-1.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Net Pay (A − B)</span>
                  <div className="text-2xl font-black text-emerald-600 font-mono">{inr(viewing.netPay)}</div>
                </div>
                <div className="border-t border-primary/10 pt-1.5 text-xs text-foreground/80 italic">
                  <span className="font-semibold not-italic text-muted-foreground mr-1">In words:</span>
                  {numberToIndianWords(viewing.netPay)}
                </div>
                {viewing.isHeld && (
                  <p className="text-[11px] text-amber-700 not-italic">
                    Payment on hold{viewing.holdReason ? `: ${viewing.holdReason}` : ''}.
                  </p>
                )}
              </div>

              {/* Year to date */}
              {viewing.ytd && (
                <div className="border border-border/60 rounded-md p-3 text-xs">
                  <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider block mb-2">
                    Year to date (FY {viewing.ytd.financialYear})
                  </span>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    {([
                      ['Gross earnings', viewing.ytd.gross],
                      ['Provident Fund', viewing.ytd.pf],
                      ['Professional Tax', viewing.ytd.professionalTax],
                      ['Income Tax (TDS)', viewing.ytd.tds],
                      ['Net pay', viewing.ytd.netPay],
                    ] as Array<[string, number]>).map(([label, amount]) => (
                      <div key={label} className="bg-background border border-border/50 p-2 rounded">
                        <span className="text-[10px] text-muted-foreground block">{label}</span>
                        <span className="font-mono font-semibold">{inr(amount)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Employer contributions */}
              {employerContributions.length > 0 && (
                <div className="border border-border/60 rounded-md p-3 bg-muted/20 text-xs">
                  <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider block mb-2">
                    Employer contributions (part of CTC, not deducted from pay)
                  </span>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    {employerContributions.map(([label, amount]) => (
                      <div key={label} className="bg-background border border-border/50 p-2 rounded">
                        <span className="text-[10px] text-muted-foreground block">{label}</span>
                        <span className="font-mono font-semibold">{inr(amount)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Footer */}
              <div className="pt-4 flex flex-col sm:flex-row items-center justify-between text-xs text-muted-foreground border-t border-border/40 gap-4">
                <div className="text-center sm:text-left">
                  <p className="font-medium text-foreground">For {company?.name || '-'}</p>
                  <p className="text-[10px]">Authorised signatory</p>
                </div>
                <div className="text-center text-[10px] max-w-sm">
                  This is a computer-generated payslip and does not require a signature.
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
