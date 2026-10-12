import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, BookOpen, FileDown, Landmark } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { payrollRunsApi } from '@/api/payroll';
import { downloadText, toCsv } from './download-utils';

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

/**
 * Post-payroll statutory outputs for one run: PF ECR file and challan, ESI
 * contribution file, PT / TDS / LWF summaries, and the accounting journal.
 */
export function StatutoryOutputsPanel({ companyId }: { companyId?: string }) {
  const [runId, setRunId] = useState('');

  const { data: runs } = useQuery({
    queryKey: ['payroll-runs', companyId],
    queryFn: () => payrollRunsApi.list(companyId),
    enabled: !!companyId,
  });
  const calculatedRuns = useMemo(
    () => (runs || []).filter((r) => r.status !== 'DRAFT' && (r._count?.payslips ?? 0) > 0),
    [runs],
  );
  useEffect(() => {
    if (!runId && calculatedRuns.length > 0) setRunId(calculatedRuns[0].id);
  }, [calculatedRuns, runId]);

  const statutory = useQuery({
    queryKey: ['payroll-statutory', runId],
    queryFn: () => payrollRunsApi.getStatutory(runId),
    enabled: !!runId,
  });
  const journal = useQuery({
    queryKey: ['payroll-journal', runId],
    queryFn: () => payrollRunsApi.getJournal(runId),
    enabled: !!runId,
  });

  const s = statutory.data;
  const j = journal.data;
  const selected = calculatedRuns.find((r) => r.id === runId);
  const fileTag = selected ? `${selected.year}-${String(selected.month).padStart(2, '0')}${selected.runType && selected.runType !== 'REGULAR' ? `-${selected.runType}-${selected.sequence}` : ''}` : '';

  const downloadEcr = () => {
    if (!s?.pf.ecrText) {
      toast.error('No PF members with a UAN in this run.');
      return;
    }
    downloadText(`pf-ecr-${fileTag}.txt`, s.pf.ecrText, 'text/plain;charset=utf-8');
    toast.success(`PF ECR downloaded: ${s.pf.ecrRows.filter((r) => r.uan).length} member(s).`);
  };

  const downloadEsi = () => {
    if (!s || s.esi.rows.length === 0) {
      toast.error('No ESI contributions in this run.');
      return;
    }
    downloadText(
      `esi-contribution-${fileTag}.csv`,
      toCsv(
        ['IP Number', 'IP Name', 'No. of Days for which wages paid', 'Total Monthly Wages', 'Reason Code for Zero Working Days', 'Employee Contribution', 'Employer Contribution'],
        s.esi.rows.map((r) => [r.ipNumber, r.name, r.daysPaid, r.wages, r.reasonCode, r.employeeContribution, r.employerContribution]),
      ),
    );
    toast.success(`ESI contribution file downloaded: ${s.esi.rows.length} member(s).`);
  };

  const downloadJournal = () => {
    if (!j) return;
    downloadText(
      `payroll-journal-${fileTag}.csv`,
      toCsv(
        ['Date', 'Account', 'Debit', 'Credit', 'Narration'],
        j.lines.map((l) => [selected?.paidAt?.slice(0, 10) || '', l.account, l.debit || '', l.credit || '', j.narration]),
      ),
    );
    toast.success('Payroll journal downloaded.');
  };

  return (
    <Card className="shadow-2xs">
      <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <CardTitle className="text-base font-semibold flex items-center gap-2">
            <Landmark className="h-4 w-4 text-primary" /> Statutory filings & accounting
          </CardTitle>
          <CardDescription>PF ECR, ESI contributions, PT / TDS / LWF challans and the journal entry for a calculated run.</CardDescription>
        </div>
        <Select value={runId} onValueChange={setRunId}>
          <SelectTrigger className="h-8 w-72 text-xs">
            <SelectValue placeholder="Select a calculated run" />
          </SelectTrigger>
          <SelectContent>
            {calculatedRuns.map((r) => (
              <SelectItem key={r.id} value={r.id}>
                {r.title || `${MONTH_NAMES[r.month - 1]} ${r.year}`} ({r.status})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </CardHeader>
      <CardContent className="space-y-5">
        {calculatedRuns.length === 0 ? (
          <p className="text-xs text-muted-foreground">No calculated payroll runs yet.</p>
        ) : statutory.isLoading ? (
          <p className="text-xs text-muted-foreground">Loading…</p>
        ) : statutory.error ? (
          <p className="text-xs text-rose-600">{(statutory.error as any)?.response?.data?.message || 'Failed to load statutory data.'}</p>
        ) : s ? (
          <>
            {selected && selected.status !== 'APPROVED' && selected.status !== 'PAID' && (
              <p className="text-[11px] text-amber-700 flex items-center gap-1">
                <AlertTriangle className="h-3 w-3" /> This run is not approved yet; figures may still change.
              </p>
            )}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* PF */}
              <div className="border rounded-md p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold">Provident Fund (due {s.pf.dueDate})</p>
                  <Button size="sm" variant="outline" className="h-7 text-[11px] gap-1" onClick={downloadEcr}>
                    <FileDown className="h-3 w-3" /> ECR (.txt)
                  </Button>
                </div>
                <Table>
                  <TableBody>
                    {[
                      ['A/c 1 – EPF (employee share)', s.pf.challan.ac1EmployeeShare],
                      ['A/c 1 – EPF (employer share)', s.pf.challan.ac1EmployerShare],
                      ['A/c 10 – Pension (EPS)', s.pf.challan.ac10Pension],
                      ['A/c 21 – EDLI', s.pf.challan.ac21Edli],
                      ['A/c 2 – Admin charges', s.pf.challan.ac2AdminCharges],
                    ].map(([label, amount]) => (
                      <TableRow key={label as string}>
                        <TableCell className="text-xs py-1.5">{label}</TableCell>
                        <TableCell className="text-xs py-1.5 text-right font-mono">{inr(amount as number)}</TableCell>
                      </TableRow>
                    ))}
                    <TableRow>
                      <TableCell className="text-xs py-1.5 font-bold">Total ({s.pf.members} members)</TableCell>
                      <TableCell className="text-xs py-1.5 text-right font-mono font-bold">{inr(s.pf.challan.total)}</TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
                {s.pf.missingUan.length > 0 && (
                  <p className="text-[11px] text-amber-700">Missing UAN (left out of the ECR): {s.pf.missingUan.join(', ')}</p>
                )}
                <p className="text-[10px] text-muted-foreground">EPFO charges a minimum of ₹500 admin per establishment; check the challan total on the portal.</p>
              </div>

              {/* ESI */}
              <div className="border rounded-md p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold">ESI (due {s.esi.dueDate})</p>
                  <Button size="sm" variant="outline" className="h-7 text-[11px] gap-1" onClick={downloadEsi}>
                    <FileDown className="h-3 w-3" /> Contribution file (.csv)
                  </Button>
                </div>
                <div className="flex flex-wrap gap-2 text-xs">
                  <Badge variant="outline">{s.esi.members} member(s)</Badge>
                  <Badge variant="outline">Employee {inr(s.esi.totals.employee)}</Badge>
                  <Badge variant="outline">Employer {inr(s.esi.totals.employer)}</Badge>
                  <Badge variant="outline">Total {inr(s.esi.totals.total)}</Badge>
                </div>
                {s.esi.missingIpNumber.length > 0 && (
                  <p className="text-[11px] text-amber-700">Missing ESI IP number: {s.esi.missingIpNumber.join(', ')}</p>
                )}
              </div>

              {/* TDS, PT, LWF */}
              <div className="border rounded-md p-3 space-y-1.5 text-xs">
                <p className="font-bold">Income tax (TDS)</p>
                <p>
                  {s.tds.challan}, section {s.tds.section}: <strong>{inr(s.tds.total)}</strong> for {s.tds.employees} employee(s), due{' '}
                  <strong>{s.tds.dueDate}</strong>
                </p>
                {!s.company.tan && <p className="text-[11px] text-amber-700">Company TAN is not set.</p>}
              </div>
              <div className="border rounded-md p-3 space-y-1.5 text-xs">
                <p className="font-bold">Professional tax & LWF</p>
                {s.professionalTax.byState.length === 0 ? (
                  <p className="text-muted-foreground">No PT deducted.</p>
                ) : (
                  s.professionalTax.byState.map((st) => (
                    <p key={st.state}>
                      PT {st.state}: <strong>{inr(st.amount)}</strong> ({st.employees} employee(s))
                    </p>
                  ))
                )}
                <p>
                  LWF: employee {inr(s.lwf.employee)} + employer {inr(s.lwf.employer)} = <strong>{inr(s.lwf.total)}</strong>
                </p>
                <p className="text-[10px] text-muted-foreground">{s.professionalTax.note}</p>
              </div>
            </div>

            {/* Journal */}
            {j && (
              <div className="border rounded-md p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold flex items-center gap-1.5">
                    <BookOpen className="h-3.5 w-3.5" /> Journal entry — {j.narration}
                    {!j.balanced && <Badge variant="destructive" className="text-[10px]">Not balanced</Badge>}
                  </p>
                  <Button size="sm" variant="outline" className="h-7 text-[11px] gap-1" onClick={downloadJournal}>
                    <FileDown className="h-3 w-3" /> Journal (.csv)
                  </Button>
                </div>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="text-xs">Account</TableHead>
                      <TableHead className="text-xs text-right">Debit</TableHead>
                      <TableHead className="text-xs text-right">Credit</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {j.lines.map((l) => (
                      <TableRow key={l.account}>
                        <TableCell className="text-xs py-1.5">{l.account}</TableCell>
                        <TableCell className="text-xs py-1.5 text-right font-mono">{l.debit ? inr(l.debit) : ''}</TableCell>
                        <TableCell className="text-xs py-1.5 text-right font-mono">{l.credit ? inr(l.credit) : ''}</TableCell>
                      </TableRow>
                    ))}
                    <TableRow>
                      <TableCell className="text-xs py-1.5 font-bold">Total</TableCell>
                      <TableCell className="text-xs py-1.5 text-right font-mono font-bold">{inr(j.totalDebit)}</TableCell>
                      <TableCell className="text-xs py-1.5 text-right font-mono font-bold">{inr(j.totalCredit)}</TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </div>
            )}
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
