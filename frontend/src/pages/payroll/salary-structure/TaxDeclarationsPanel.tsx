import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Search, Users } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { taxDeclarationsApi, type TaxDeclarationPatch, type TaxDeclarationRow } from '@/api/payroll';

type AmountField = Exclude<keyof TaxDeclarationPatch, 'regime'>;

const AMOUNT_COLUMNS: Array<{ field: AmountField; label: string; title: string; oldOnly?: boolean }> = [
  { field: 'sec80C', label: '80C (₹)', title: 'PPF, ELSS, LIC, etc. Employee PF is added automatically. Old regime only.', oldOnly: true },
  { field: 'sec80D', label: '80D (₹)', title: 'Health insurance premium. Old regime only.', oldOnly: true },
  { field: 'hraExemption', label: 'HRA Exempt (₹)', title: 'Annual HRA exemption under 10(13A). Old regime only.', oldOnly: true },
  { field: 'homeLoanInterest', label: 'Home Loan Int. (₹)', title: 'Section 24(b), capped at ₹2,00,000. Old regime only.', oldOnly: true },
  { field: 'otherDeductions', label: 'Other (₹)', title: 'Other Chapter VI-A deductions. Old regime only.', oldOnly: true },
  { field: 'previousEmployerIncome', label: 'Prev. Employer Income (₹)', title: 'Taxable salary from an earlier employer this financial year.' },
  { field: 'previousEmployerTds', label: 'Prev. Employer TDS (₹)', title: 'TDS already deducted by an earlier employer this financial year.' },
  { field: 'openingTaxableIncome', label: 'Opening Salary (₹)', title: 'Taxable salary this company paid earlier this year outside this system (e.g. before go-live).' },
  { field: 'openingTds', label: 'Opening TDS (₹)', title: 'TDS this company deducted earlier this year outside this system.' },
  { field: 'openingPf', label: 'Opening PF (₹)', title: 'Employee PF deducted earlier this year outside this system (counts towards 80C).' },
  { field: 'openingPt', label: 'Opening PT (₹)', title: 'Professional tax deducted earlier this year outside this system.' },
];

/**
 * Per-employee income-tax regime and declared deductions for one financial year.
 * The payroll engine reads these when it computes monthly TDS.
 */
export function TaxDeclarationsPanel({
  companyId,
  financialYear,
  defaultRegime,
}: {
  companyId?: string;
  financialYear: string;
  defaultRegime: 'NEW' | 'OLD';
}) {
  const [search, setSearch] = useState('');
  const { data, isLoading, refetch } = useQuery({
    queryKey: ['tax-declarations', companyId, financialYear],
    queryFn: () => taxDeclarationsApi.list(financialYear, companyId),
  });
  const [rows, setRows] = useState<TaxDeclarationRow[]>([]);

  useEffect(() => {
    if (data) setRows(data);
  }, [data]);

  const save = async (employeeId: string, patch: TaxDeclarationPatch, label: string) => {
    try {
      await taxDeclarationsApi.save(employeeId, financialYear, patch, companyId);
      toast.success(`${label} saved`);
      await refetch();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to save tax declaration');
      await refetch();
    }
  };

  const setAmount = (employeeId: string, field: AmountField, value: number) => {
    setRows((prev) => prev.map((r) => (r.employeeId === employeeId ? { ...r, [field]: Math.max(0, value) } : r)));
  };

  const filtered = rows.filter((r) =>
    `${r.name} ${r.employeeCode} ${r.department}`.toLowerCase().includes(search.toLowerCase()),
  );
  const missingPan = rows.filter((r) => !r.panNumber).length;

  return (
    <Card className="border-border/80 shadow-2xs overflow-hidden">
      <CardHeader className="bg-muted/30 px-5 py-3.5 border-b border-border/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <CardTitle className="text-xs font-bold text-foreground flex items-center gap-1.5">
            <Users className="h-4 w-4 text-indigo-600" /> Employee Tax Regime & Declarations (FY {financialYear})
          </CardTitle>
          <CardDescription className="text-[11px]">
            Monthly TDS is projected from these values. Deductions apply only under the old regime. Changes save when a field loses focus.
          </CardDescription>
        </div>
        <div className="flex items-center gap-2">
          {missingPan > 0 && (
            <Badge variant="outline" className="text-[10px] bg-amber-50 text-amber-800 border-amber-300 gap-1">
              <AlertTriangle className="h-3 w-3" /> {missingPan} without PAN (TDS at 20% where tax is due)
            </Badge>
          )}
          <div className="relative w-60">
            <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              type="search"
              placeholder="Search employee..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-8 h-8 text-xs"
            />
          </div>
        </div>
      </CardHeader>
      <CardContent className="p-0 overflow-x-auto">
        <Table>
          <TableHeader className="bg-muted/40">
            <TableRow>
              <TableHead className="text-xs font-bold pl-5">Employee</TableHead>
              <TableHead className="text-xs font-bold">Regime</TableHead>
              {AMOUNT_COLUMNS.map((c) => (
                <TableHead key={c.field} className="text-xs font-bold text-right" title={c.title}>
                  {c.label}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow>
                <TableCell colSpan={AMOUNT_COLUMNS.length + 2} className="text-center py-8 text-xs text-muted-foreground">
                  Loading declarations…
                </TableCell>
              </TableRow>
            ) : filtered.length === 0 ? (
              <TableRow>
                <TableCell colSpan={AMOUNT_COLUMNS.length + 2} className="text-center py-8 text-xs text-muted-foreground">
                  No employees found.
                </TableCell>
              </TableRow>
            ) : (
              filtered.map((r) => (
                <TableRow key={r.employeeId} className="hover:bg-muted/20">
                  <TableCell className="pl-5 py-2">
                    <div className="font-semibold text-xs text-foreground">{r.name}</div>
                    <div className="text-[10px] text-muted-foreground font-mono">
                      {r.employeeCode} • {r.panNumber || <span className="text-amber-700">No PAN</span>}
                    </div>
                  </TableCell>
                  <TableCell className="py-2">
                    <Select
                      value={r.regime ?? 'DEFAULT'}
                      onValueChange={(val) =>
                        save(r.employeeId, { regime: val === 'DEFAULT' ? null : (val as 'NEW' | 'OLD') }, `Tax regime for ${r.name}`)
                      }
                    >
                      <SelectTrigger className="h-7 w-36 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="DEFAULT">Company default ({defaultRegime === 'NEW' ? 'New' : 'Old'})</SelectItem>
                        <SelectItem value="NEW">New regime</SelectItem>
                        <SelectItem value="OLD">Old regime</SelectItem>
                      </SelectContent>
                    </Select>
                  </TableCell>
                  {AMOUNT_COLUMNS.map((c) => {
                    const disabled = !!c.oldOnly && r.effectiveRegime === 'NEW';
                    return (
                      <TableCell key={c.field} className="py-2 text-right">
                        <Input
                          type="number"
                          min={0}
                          value={r[c.field] ?? 0}
                          disabled={disabled}
                          title={disabled ? 'Not applicable under the new regime' : c.title}
                          onChange={(e) => setAmount(r.employeeId, c.field, Number(e.target.value))}
                          onBlur={() => {
                            const original = data?.find((d) => d.employeeId === r.employeeId)?.[c.field] ?? 0;
                            if (original !== r[c.field]) {
                              save(r.employeeId, { [c.field]: Number(r[c.field]) || 0 }, `${c.label.replace(' (₹)', '')} for ${r.name}`);
                            }
                          }}
                          className="h-7 w-24 text-xs font-mono text-right ml-auto"
                        />
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
