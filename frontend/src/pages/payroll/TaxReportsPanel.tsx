import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, FileDown, FileText, Printer } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { payslipsApi, taxReportsApi, type Form16Data, type Form24QData } from '@/api/payroll';

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

function currentFinancialYear(): string {
  const now = new Date();
  const start = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  return `${start}-${start + 1}`;
}

function currentQuarter(): number {
  const m = new Date().getMonth() + 1;
  return m >= 4 && m <= 6 ? 1 : m >= 7 && m <= 9 ? 2 : m >= 10 ? 3 : 4;
}

const csvField = (value: string | number | null) => {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

function download24QCsv(data: Form24QData) {
  const header = ['Employee Code', 'Name', 'PAN', 'Month', 'Date of Payment', 'Amount Paid', 'TDS Deducted', 'Higher Rate Reason'];
  const lines = data.entries.map((e) =>
    [e.employeeCode, e.name, e.pan, e.period, e.paymentDate, e.amountPaid.toFixed(2), e.tdsDeducted.toFixed(2), e.higherRateReason]
      .map(csvField)
      .join(','),
  );
  const blob = new Blob([[header.join(','), ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `form24q-annexure1-FY${data.financialYear}-Q${data.quarter}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function Form16View({ data }: { data: Form16Data }) {
  const b = data.partB;
  const line = (label: string, value: number, opts: { strong?: boolean; minus?: boolean } = {}) => (
    <TableRow>
      <TableCell className={`text-xs ${opts.strong ? 'font-bold' : 'text-muted-foreground'}`}>{label}</TableCell>
      <TableCell className={`text-xs text-right font-mono ${opts.strong ? 'font-bold' : ''}`}>
        {opts.minus && value > 0 ? `(${inr(value)})` : inr(value)}
      </TableCell>
    </TableRow>
  );
  return (
    <div className="space-y-3 print:text-black">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
        <div className="border rounded-md p-3 space-y-0.5">
          <p className="font-bold">Employer (deductor)</p>
          <p>{data.deductor.name}</p>
          <p>TAN: {data.deductor.tan || <span className="text-amber-700">not set</span>} • PAN: {data.deductor.pan || '-'}</p>
          <p className="text-muted-foreground">{[data.deductor.registeredAddress, data.deductor.city, data.deductor.state, data.deductor.pincode].filter(Boolean).join(', ')}</p>
        </div>
        <div className="border rounded-md p-3 space-y-0.5">
          <p className="font-bold">Employee (deductee)</p>
          <p>{data.employee.name} ({data.employee.code})</p>
          <p>PAN: {data.employee.pan || <span className="text-amber-700">not provided</span>} • {data.employee.designation || ''}</p>
          <p className="text-muted-foreground">
            FY {data.financialYear} • AY {data.assessmentYear} • {data.regime === 'NEW' ? 'New regime (115BAC)' : 'Old regime'} • {data.monthsIncluded} month(s) of payslips
          </p>
        </div>
      </div>
      <Table>
        <TableBody>
          {line('Salary paid by this employer', b.salaryThisEmployer)}
          {b.previousEmployerSalary > 0 && line('Salary from previous employer', b.previousEmployerSalary)}
          {line('Gross salary', b.grossSalary, { strong: true })}
          {b.hraExemption > 0 && line('Less: HRA exemption u/s 10(13A)', b.hraExemption, { minus: true })}
          {line('Less: Standard deduction u/s 16(ia)', b.standardDeduction, { minus: true })}
          {b.professionalTax > 0 && line('Less: Professional tax u/s 16(iii)', b.professionalTax, { minus: true })}
          {line('Income chargeable under "Salaries"', b.incomeChargeable, { strong: true })}
          {b.homeLoanInterest > 0 && line('Less: Interest on housing loan u/s 24(b)', b.homeLoanInterest, { minus: true })}
          {b.chapterVIA.sec80C > 0 && line('Less: Section 80C (incl. employee PF)', b.chapterVIA.sec80C, { minus: true })}
          {b.chapterVIA.sec80D > 0 && line('Less: Section 80D', b.chapterVIA.sec80D, { minus: true })}
          {b.chapterVIA.other > 0 && line('Less: Other Chapter VI-A deductions', b.chapterVIA.other, { minus: true })}
          {line('Total taxable income (rounded u/s 288A)', b.totalIncome, { strong: true })}
          {line('Tax on total income', b.taxOnTotalIncome)}
          {b.rebate87A > 0 && line('Less: Rebate u/s 87A', b.rebate87A, { minus: true })}
          {b.surcharge > 0 && line('Add: Surcharge', b.surcharge)}
          {line('Add: Health & education cess', b.cess)}
          {line('Tax payable', b.taxPayable, { strong: true })}
          {line('TDS deducted by this employer', b.tdsThisEmployer, { minus: true })}
          {b.tdsPreviousEmployer > 0 && line('TDS deducted by previous employer', b.tdsPreviousEmployer, { minus: true })}
          {line(b.balance >= 0 ? 'Balance tax payable' : 'Excess TDS (refundable)', Math.abs(b.balance), { strong: true })}
        </TableBody>
      </Table>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="text-xs">Quarter</TableHead>
            <TableHead className="text-xs text-right">Salary paid</TableHead>
            <TableHead className="text-xs text-right">TDS deducted</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.quarters.map((q) => (
            <TableRow key={q.quarter}>
              <TableCell className="text-xs">Q{q.quarter}</TableCell>
              <TableCell className="text-xs text-right font-mono">{inr(q.amountPaid)}</TableCell>
              <TableCell className="text-xs text-right font-mono">{inr(q.tdsDeducted)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/**
 * Statutory income-tax outputs built from APPROVED / PAID payroll runs: Form 24Q
 * Annexure I per quarter and Form 16 Part B per employee. Challan (BSR code,
 * challan serial) details are added in the NSDL RPU utility when filing.
 */
export function TaxReportsPanel({ companyId }: { companyId?: string }) {
  const [financialYear, setFinancialYear] = useState(currentFinancialYear());
  const [quarter, setQuarter] = useState(currentQuarter());
  const [form16EmployeeId, setForm16EmployeeId] = useState('');

  const fyOptions = useMemo(() => {
    const start = Number(currentFinancialYear().slice(0, 4));
    return [start - 1, start].map((y) => `${y}-${y + 1}`);
  }, []);

  const q24 = useQuery({
    queryKey: ['tax-24q', companyId, financialYear, quarter],
    queryFn: () => taxReportsApi.form24Q(financialYear, quarter, companyId),
    enabled: !!companyId,
  });

  // Anyone paid in the year can need a Form 16, including employees who have left
  const { data: payslips } = useQuery({
    queryKey: ['payslips', companyId, 'tax-reports'],
    queryFn: () => payslipsApi.list({ companyId }),
    enabled: !!companyId,
  });
  const fyStart = Number(financialYear.slice(0, 4));
  const paidEmployees = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of payslips || []) {
      const run = p.payrollRun;
      if (!run || !['APPROVED', 'PAID'].includes(run.status)) continue;
      const fy = run.month >= 4 ? run.year : run.year - 1;
      if (fy !== fyStart || !p.employee) continue;
      map.set(p.employeeId, `${p.employee.firstName} ${p.employee.lastName} (${p.employee.employeeCode})`);
    }
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [payslips, fyStart]);

  const f16 = useQuery({
    queryKey: ['tax-form16', companyId, financialYear, form16EmployeeId],
    queryFn: () => taxReportsApi.form16(form16EmployeeId, financialYear, companyId),
    enabled: !!companyId && !!form16EmployeeId,
  });

  const data = q24.data;

  return (
    <div className="space-y-6">
      <Card className="shadow-2xs">
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base font-semibold flex items-center gap-2">
              <FileText className="h-4 w-4 text-primary" /> Form 24Q – TDS on salaries
            </CardTitle>
            <CardDescription>
              Annexure I deductee details from approved and paid runs. Add challan details in the NSDL RPU utility when filing.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Select value={financialYear} onValueChange={setFinancialYear}>
              <SelectTrigger className="h-8 w-36 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                {fyOptions.map((fy) => <SelectItem key={fy} value={fy}>FY {fy}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={String(quarter)} onValueChange={(v) => setQuarter(Number(v))}>
              <SelectTrigger className="h-8 w-40 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="1">Q1 (Apr–Jun)</SelectItem>
                <SelectItem value="2">Q2 (Jul–Sep)</SelectItem>
                <SelectItem value="3">Q3 (Oct–Dec)</SelectItem>
                <SelectItem value="4">Q4 (Jan–Mar)</SelectItem>
              </SelectContent>
            </Select>
            <Button
              size="sm"
              className="h-8 text-xs gap-1"
              disabled={!data || data.entries.length === 0}
              onClick={() => {
                if (!data) return;
                download24QCsv(data);
                toast.success(`Form 24Q Annexure I downloaded: ${data.entries.length} entries.`);
              }}
            >
              <FileDown className="h-3.5 w-3.5" /> Download (.CSV)
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3 overflow-x-auto">
          {q24.isLoading ? (
            <p className="text-xs text-muted-foreground">Loading…</p>
          ) : q24.error ? (
            <p className="text-xs text-rose-600">{(q24.error as any)?.response?.data?.message || 'Failed to load Form 24Q data.'}</p>
          ) : data ? (
            <>
              <div className="flex flex-wrap gap-2 text-xs">
                <Badge variant="outline">TAN: {data.deductor.tan || 'not set'}</Badge>
                <Badge variant="outline">{data.totals.employees} employee(s)</Badge>
                <Badge variant="outline">Salary paid {inr(data.totals.amountPaid)}</Badge>
                <Badge variant="outline">TDS {inr(data.totals.tdsDeducted)}</Badge>
                {!data.deductor.tan && (
                  <Badge variant="outline" className="bg-amber-50 text-amber-800 border-amber-300 gap-1">
                    <AlertTriangle className="h-3 w-3" /> Company TAN is required to file
                  </Badge>
                )}
                {data.totals.withoutPan > 0 && (
                  <Badge variant="outline" className="bg-amber-50 text-amber-800 border-amber-300">
                    {data.totals.withoutPan} without PAN
                  </Badge>
                )}
                {data.monthsWithoutFinalRun.length > 0 && (
                  <Badge variant="outline" className="bg-amber-50 text-amber-800 border-amber-300">
                    No approved run: {data.monthsWithoutFinalRun.join(', ')}
                  </Badge>
                )}
              </div>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-xs">Employee</TableHead>
                    <TableHead className="text-xs">PAN</TableHead>
                    <TableHead className="text-xs text-right">Salary paid</TableHead>
                    <TableHead className="text-xs text-right">TDS deducted</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.employees.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={4} className="text-center text-xs text-muted-foreground py-6">
                        No approved or paid payroll in this quarter.
                      </TableCell>
                    </TableRow>
                  ) : (
                    data.employees.map((e) => (
                      <TableRow key={e.employeeId}>
                        <TableCell className="text-xs font-medium">
                          {e.name} <span className="text-[10px] font-mono text-muted-foreground">{e.employeeCode}</span>
                        </TableCell>
                        <TableCell className={`text-xs font-mono ${e.pan === 'PANNOTAVBL' ? 'text-amber-700' : ''}`}>{e.pan}</TableCell>
                        <TableCell className="text-xs text-right font-mono">{inr(e.amountPaid)}</TableCell>
                        <TableCell className="text-xs text-right font-mono">{inr(e.tdsDeducted)}</TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </>
          ) : null}
        </CardContent>
      </Card>

      <Card className="shadow-2xs">
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base font-semibold flex items-center gap-2">
              <FileText className="h-4 w-4 text-primary" /> Form 16 – Part B
            </CardTitle>
            <CardDescription>
              Salary and tax computation for FY {financialYear}. Part A is downloaded from TRACES.
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Select value={form16EmployeeId} onValueChange={setForm16EmployeeId}>
              <SelectTrigger className="h-8 w-72 text-xs"><SelectValue placeholder="Select an employee paid this year" /></SelectTrigger>
              <SelectContent>
                {paidEmployees.map(([id, label]) => <SelectItem key={id} value={id}>{label}</SelectItem>)}
              </SelectContent>
            </Select>
            <Button size="sm" variant="outline" className="h-8 text-xs gap-1" disabled={!f16.data} onClick={() => window.print()}>
              <Printer className="h-3.5 w-3.5" /> Print
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {!form16EmployeeId ? (
            <p className="text-xs text-muted-foreground">
              {paidEmployees.length === 0 ? 'No employee has an approved or paid payslip in this financial year.' : 'Choose an employee to see their Form 16 Part B.'}
            </p>
          ) : f16.isLoading ? (
            <p className="text-xs text-muted-foreground">Loading…</p>
          ) : f16.error ? (
            <p className="text-xs text-rose-600">{(f16.error as any)?.response?.data?.message || 'Failed to load Form 16.'}</p>
          ) : f16.data ? (
            <Form16View data={f16.data} />
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
