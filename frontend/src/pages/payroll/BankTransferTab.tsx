import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Switch } from '@/components/ui/switch';
import { toast } from 'sonner';
import {
  FileDown,
  Building2,
  AlertTriangle,
  Users,
  Search,
  DollarSign,
  Briefcase,
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { payrollRunsApi, type BankTransferData } from '@/api/payroll';

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const formatInr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

/** Quotes a CSV field when it contains a comma, quote or line break. */
const csvField = (value: string | number) => {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

function downloadBankFile(data: BankTransferData, rows = data.rows, suffix = '') {
  const header = ['Sr No', 'Beneficiary Name', 'Account Number', 'IFSC', 'Bank Name', 'Amount', 'Employee Code', 'Narration'];
  const lines = rows.map((r, i) =>
    [i + 1, r.beneficiaryName, r.accountNumber, r.ifsc, r.bankName, r.netPay.toFixed(2), r.employeeCode, r.narration]
      .map(csvField)
      .join(','),
  );
  const csv = [header.join(','), ...lines].join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `salary-bank-transfer-${data.year}-${String(data.month).padStart(2, '0')}${suffix}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/**
 * Salary disbursement file for an approved or paid payroll run, built from the
 * run's payslips. Held salaries and employees without bank details are listed
 * as exceptions to be paid another way.
 */
export function BankTransferTab({ companyId }: { companyId?: string }) {
  const [searchQuery, setSearchQuery] = useState('');
  const [runId, setRunId] = useState<string>('');
  // Released holds are paid separately once the main file has gone to the bank
  const [onlyReleased, setOnlyReleased] = useState(false);
  const [releasingId, setReleasingId] = useState<string | null>(null);

  const { data: runs } = useQuery({
    queryKey: ['payroll-runs', companyId],
    queryFn: () => payrollRunsApi.list(companyId),
    enabled: !!companyId,
  });
  const payableRuns = useMemo(
    () => (runs || []).filter((r) => r.status === 'APPROVED' || r.status === 'PAID'),
    [runs],
  );

  useEffect(() => {
    if (!runId && payableRuns.length > 0) setRunId(payableRuns[0].id);
  }, [payableRuns, runId]);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['payroll-bank-transfer', runId],
    queryFn: () => payrollRunsApi.getBankTransfer(runId),
    enabled: !!runId,
  });

  const releasedRows = (data?.rows || []).filter((r) => r.releasedHold);
  const filteredRows = (onlyReleased ? releasedRows : data?.rows || []).filter(
    (r) =>
      r.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      r.bankName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      r.accountNumber.includes(searchQuery) ||
      r.employeeCode.toLowerCase().includes(searchQuery.toLowerCase()),
  );

  const handleDownload = () => {
    const rows = onlyReleased ? releasedRows : data?.rows || [];
    if (!data || rows.length === 0) {
      toast.error(onlyReleased ? 'No salaries have been released from hold in this run.' : 'There are no payable salaries in this run.');
      return;
    }
    downloadBankFile(data, rows, onlyReleased ? '-released-holds' : '');
    toast.success(`Bank transfer file downloaded: ${rows.length} payments, ${formatInr(rows.reduce((s, r) => s + r.netPay, 0))}.`);
  };

  const handleRelease = async (payslipId: string, name: string) => {
    setReleasingId(payslipId);
    try {
      await payrollRunsApi.releaseHold(runId, payslipId, 'Released from bank transfer');
      toast.success(`${name}'s salary released. Download "released holds only" to pay it.`);
      await refetch();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to release the held salary');
    } finally {
      setReleasingId(null);
    }
  };

  const runLabel = (r: { month: number; year: number; status: string; title?: string | null }) =>
    `${r.title || `${MONTH_NAMES[r.month - 1]} ${r.year}`} (${r.status})`;

  return (
    <div className="space-y-6">
      {/* ── 1. Summary Cards ── */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        <Card className="shadow-2xs border-border/80">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Total Net Disbursement</p>
              <p className="text-2xl font-semibold text-foreground mt-0.5">{formatInr(data?.totalAmount ?? 0)}</p>
              <p className="text-[10px] text-muted-foreground font-semibold mt-1">Held and unpayable salaries excluded</p>
            </div>
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-600 shrink-0">
              <DollarSign className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card className="shadow-2xs border-border/80">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Payments</p>
              <p className="text-2xl font-semibold text-foreground mt-0.5">{data?.rows.length ?? 0}</p>
              <p className="text-[10px] text-primary font-semibold mt-1">Valid account number and IFSC</p>
            </div>
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary shrink-0">
              <Users className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card className="shadow-2xs border-border/80">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Exceptions</p>
              <p className={`text-2xl font-semibold mt-0.5 ${(data?.exceptions.length ?? 0) > 0 ? 'text-amber-600' : 'text-foreground'}`}>
                {data?.exceptions.length ?? 0}
              </p>
              <p className="text-[10px] text-amber-600 font-semibold mt-1">Held, zero pay or missing bank details</p>
            </div>
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/10 text-amber-600 shrink-0">
              <AlertTriangle className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* ── 2. Bank Advice Table ── */}
      <Card className="shadow-xs border-border/80">
        <CardHeader className="pb-3 border-b border-border/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base font-semibold flex items-center gap-2">
              <Building2 className="h-4 w-4 text-primary" /> Salary bank transfer file
            </CardTitle>
            <CardDescription className="text-xs">
              Built from the approved run's payslips. The CSV lists beneficiary, account, IFSC and amount for your bank's bulk upload.
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Select value={runId} onValueChange={setRunId}>
              <SelectTrigger className="h-8 w-56 text-xs">
                <SelectValue placeholder="Select an approved run" />
              </SelectTrigger>
              <SelectContent>
                {payableRuns.map((r) => (
                  <SelectItem key={r.id} value={r.id}>
                    {runLabel(r)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="relative w-40 sm:w-52">
              <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                type="text"
                placeholder="Search payments..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="h-8 pl-8 text-xs bg-background"
              />
            </div>
            <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground" title="Salaries released from hold after the run was approved">
              <Switch checked={onlyReleased} onCheckedChange={setOnlyReleased} />
              Released holds only ({releasedRows.length})
            </label>
            <Button size="sm" className="h-8 text-xs gap-1" onClick={handleDownload} disabled={!data || data.rows.length === 0}>
              <FileDown className="h-3.5 w-3.5" /> Download bank file (.CSV)
            </Button>
          </div>
        </CardHeader>
        <CardContent className="p-4 sm:p-5 overflow-x-auto">
          {payableRuns.length === 0 ? (
            <p className="text-center py-10 text-xs text-muted-foreground">
              No approved payroll runs yet. Approve a run in Payroll Processing to generate its bank file.
            </p>
          ) : isLoading ? (
            <p className="text-center py-10 text-xs text-muted-foreground">Loading payments…</p>
          ) : error ? (
            <p className="text-center py-10 text-xs text-rose-600">
              {(error as any)?.response?.data?.message || 'Failed to load the bank transfer file.'}
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-xs">Employee</TableHead>
                  <TableHead className="text-xs">Beneficiary</TableHead>
                  <TableHead className="text-xs">Bank</TableHead>
                  <TableHead className="text-xs">Account Number</TableHead>
                  <TableHead className="text-xs">IFSC</TableHead>
                  <TableHead className="text-right text-xs">Net Pay</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredRows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="text-center py-8 text-xs text-muted-foreground">
                      No payments match.
                    </TableCell>
                  </TableRow>
                ) : (
                  filteredRows.map((r) => (
                    <TableRow key={r.payslipId} className="hover:bg-muted/40 transition-colors">
                      <TableCell className="font-semibold text-xs text-foreground">
                        <div className="flex items-center gap-1.5">
                          <Briefcase className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                          {r.name}
                          {r.releasedHold && (
                            <Badge variant="outline" className="text-[9px] bg-sky-50 text-sky-700 border-sky-300">RELEASED HOLD</Badge>
                          )}
                        </div>
                        <span className="text-[10px] font-mono text-muted-foreground">{r.employeeCode}</span>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">{r.beneficiaryName}</TableCell>
                      <TableCell className="text-xs font-semibold text-muted-foreground">{r.bankName || '-'}</TableCell>
                      <TableCell className="text-xs font-mono font-medium text-foreground">{r.accountNumber}</TableCell>
                      <TableCell className="text-xs font-mono font-semibold text-primary">{r.ifsc}</TableCell>
                      <TableCell className="text-right text-xs font-mono font-semibold text-emerald-600">{formatInr(r.netPay)}</TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* ── 3. Exceptions ── */}
      {data && data.exceptions.length > 0 && (
        <Card className="shadow-2xs border-amber-200">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold flex items-center gap-2 text-amber-800">
              <AlertTriangle className="h-4 w-4" /> Not in the bank file ({data.exceptions.length})
            </CardTitle>
            <CardDescription className="text-xs">These salaries must be paid separately once the issue is resolved.</CardDescription>
          </CardHeader>
          <CardContent className="p-4 pt-0">
            <Table>
              <TableBody>
                {data.exceptions.map((e) => (
                  <TableRow key={e.payslipId}>
                    <TableCell className="text-xs font-semibold">
                      {e.name} <span className="text-[10px] font-mono text-muted-foreground">{e.employeeCode}</span>
                    </TableCell>
                    <TableCell className="text-xs">
                      <Badge variant="outline" className="text-[10px] bg-amber-50 text-amber-800 border-amber-300">
                        {e.reason}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right text-xs font-mono">{formatInr(e.netPay)}</TableCell>
                    <TableCell className="text-right w-24">
                      {/^salary on hold/i.test(e.reason) && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 text-[11px]"
                          disabled={releasingId === e.payslipId}
                          onClick={() => handleRelease(e.payslipId, e.name)}
                        >
                          Release
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
