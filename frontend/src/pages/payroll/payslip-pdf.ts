import { jsPDF } from 'jspdf';
// The package's main entry is a UMD build whose default import resolves to the
// module object under Vite; the "/es" entry is real ESM with autoTable as default.
import autoTableModule from 'jspdf-autotable/es';
import type { Payslip } from '@/api/types';

const autoTable: typeof autoTableModule =
  typeof autoTableModule === 'function' ? autoTableModule : (autoTableModule as any).default;

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

// jsPDF's built-in fonts have no rupee glyph, so amounts use "Rs."
const rs = (n: number | null | undefined) => `Rs. ${Math.round(n || 0).toLocaleString('en-IN')}`;

function amountInWords(num: number): string {
  if (!num || num <= 0) return 'Zero Rupees Only';
  num = Math.round(num);
  const a = [
    '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
    'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen',
  ];
  const b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const below = (n: number) => {
    let s = '';
    if (n >= 100) {
      s += `${a[Math.floor(n / 100)]} Hundred `;
      n %= 100;
    }
    if (n >= 20) s += `${b[Math.floor(n / 10)]}${n % 10 ? ` ${a[n % 10]}` : ''} `;
    else if (n > 0) s += `${a[n]} `;
    return s;
  };
  const parts: Array<[number, string]> = [
    [Math.floor(num / 10000000), 'Crore'],
    [Math.floor((num % 10000000) / 100000), 'Lakh'],
    [Math.floor((num % 100000) / 1000), 'Thousand'],
  ];
  let out = parts.filter(([n]) => n > 0).map(([n, unit]) => `${below(n)}${unit} `).join('');
  out += below(num % 1000);
  return `Rupees ${out.trim()} Only`;
}

export function payslipPeriodLabel(p: Pick<Payslip, 'payrollRun'>): string {
  const run = p.payrollRun;
  if (!run) return '';
  const label = `${MONTH_NAMES[run.month - 1]} ${run.year}`;
  return run.runType && run.runType !== 'REGULAR' ? `${label} (${run.title || run.runType})` : label;
}

/**
 * Builds the payslip as a real A4 PDF (selectable text, no screenshots) and
 * downloads it. Uses only data stored on the payslip.
 */
export function downloadPayslipPdf(p: Payslip) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;
  const emp = p.employee;
  const company = emp?.company;
  const period = payslipPeriodLabel(p);
  const lastY = () => (doc as any).lastAutoTable.finalY as number;
  const tableStyle = {
    styles: { fontSize: 8.5, cellPadding: 1.8, lineColor: [210, 214, 220] as [number, number, number], lineWidth: 0.2 },
    headStyles: { fillColor: [238, 242, 255] as [number, number, number], textColor: [55, 48, 163] as [number, number, number], fontStyle: 'bold' as const },
    margin: { left: margin, right: margin },
  };

  // Draft watermark until the run is published
  if (!p.payrollRun?.payslipsPublishedAt) {
    doc.setTextColor(235, 235, 235);
    doc.setFontSize(60);
    doc.text('DRAFT', pageWidth / 2, 160, { align: 'center', angle: 35 });
    doc.setTextColor(0, 0, 0);
  }

  // Company header
  let y = 16;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text((company?.name || '').toUpperCase(), pageWidth / 2, y, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  const address = [company?.registeredAddress, company?.city, company?.state, company?.pincode].filter(Boolean).join(', ');
  if (address) {
    y += 5;
    doc.text(doc.splitTextToSize(address, contentWidth), pageWidth / 2, y, { align: 'center' });
  }
  const ids = [company?.pan && `PAN: ${company.pan}`, company?.code && `Company code: ${company.code}`].filter(Boolean).join('    ');
  if (ids) {
    y += 4.5;
    doc.text(ids, pageWidth / 2, y, { align: 'center' });
  }
  y += 6;
  doc.setFillColor(238, 242, 255);
  doc.rect(margin, y - 4.2, contentWidth, 6.5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(55, 48, 163);
  doc.text(`PAYSLIP FOR ${period.toUpperCase()}`, pageWidth / 2, y, { align: 'center' });
  doc.setTextColor(0, 0, 0);

  // Employee details (two label/value pairs per row)
  const na = '-';
  const details: Array<[string, string]> = [
    ['Employee name', `${emp?.firstName || ''} ${emp?.lastName || ''}`.trim() || na],
    ['Employee ID', emp?.employeeCode || na],
    ['Designation', emp?.designation?.title || na],
    ['Department', emp?.department?.name || na],
    ['PAN', emp?.panNumber || na],
    ['UAN / PF no.', emp?.uanNumber || emp?.pfMemberId || na],
    ['ESIC IP no.', emp?.esicNumber || na],
    ['Date of joining', emp?.dateOfJoining ? new Date(emp.dateOfJoining).toLocaleDateString('en-IN') : na],
    ['Bank', emp?.bankName || na],
    ['Bank A/C no.', emp?.bankAccountNumber ? `XXXX${emp.bankAccountNumber.slice(-4)}` : na],
    ['Tax regime', p.taxRegime === 'OLD' ? 'Old regime' : p.taxRegime === 'NEW' ? 'New regime (115BAC)' : na],
    ['Payment mode', p.isHeld ? 'On hold' : emp?.bankAccountNumber ? 'Bank transfer' : 'Cash / cheque'],
  ];
  if (p.totalDays) {
    details.push(['Days in period', String(p.totalDays)], ['Paid days', String(p.paidDays ?? p.totalDays)], ['LOP days', String(p.lopDays || 0)]);
  }
  const detailRows: string[][] = [];
  for (let i = 0; i < details.length; i += 2) {
    detailRows.push([details[i][0], details[i][1], details[i + 1]?.[0] ?? '', details[i + 1]?.[1] ?? '']);
  }
  autoTable(doc, {
    ...tableStyle,
    startY: y + 5,
    body: detailRows,
    theme: 'grid',
    columnStyles: {
      0: { fontStyle: 'bold', textColor: [90, 90, 90], cellWidth: 32 },
      2: { fontStyle: 'bold', textColor: [90, 90, 90], cellWidth: 32 },
    },
  });

  // Earnings and deductions side by side
  const earnings = (p.components || []).filter((c) => c.type === 'EARNING');
  const deductions = (p.components || []).filter((c) => c.type === 'DEDUCTION');
  const earningRows: Array<[string, string]> = earnings.length
    ? earnings.map((c) => [c.name, rs(c.amount)])
    : [['Gross earnings (not itemised)', rs(p.grossEarnings)]];
  const deductionRows: Array<[string, string]> = deductions.length
    ? deductions.map((c) => [c.name, rs(c.amount)])
    : ([
        ['Provident Fund', p.pf],
        ['ESIC', p.esic],
        ['Professional Tax', p.professionalTax],
        ['Income Tax (TDS)', p.tds || 0],
        ['Other deductions', p.otherDeductions],
      ] as Array<[string, number]>)
        .filter(([, amount]) => amount > 0)
        .map(([label, amount]) => [label, rs(amount)] as [string, string]);
  const totalDeductions = p.pf + p.esic + p.professionalTax + p.otherDeductions + (p.tds || 0);
  const rows = Math.max(earningRows.length, deductionRows.length, 1);
  const body: string[][] = Array.from({ length: rows }, (_, i) => [
    earningRows[i]?.[0] ?? '',
    earningRows[i]?.[1] ?? '',
    deductionRows[i]?.[0] ?? '',
    deductionRows[i]?.[1] ?? '',
  ]);
  autoTable(doc, {
    ...tableStyle,
    startY: lastY() + 5,
    head: [['Earnings', 'Amount', 'Deductions', 'Amount']],
    body,
    foot: [['Gross earnings (A)', rs(p.grossEarnings), 'Total deductions (B)', rs(totalDeductions)]],
    theme: 'grid',
    footStyles: { fillColor: [248, 250, 252], textColor: [20, 20, 20], fontStyle: 'bold' },
    columnStyles: { 1: { halign: 'right', cellWidth: 30 }, 3: { halign: 'right', cellWidth: 30 } },
  });

  // Net pay
  y = lastY() + 6;
  doc.setDrawColor(55, 48, 163);
  doc.setLineWidth(0.4);
  doc.rect(margin, y, contentWidth, 15);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('NET PAY (A - B)', margin + 3, y + 6);
  doc.setTextColor(4, 120, 87);
  doc.text(rs(p.netPay), pageWidth - margin - 3, y + 6, { align: 'right' });
  doc.setTextColor(60, 60, 60);
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(8.5);
  doc.text(amountInWords(p.netPay), margin + 3, y + 11.5);
  doc.setTextColor(0, 0, 0);
  y += 15;
  if (p.isHeld) {
    y += 4;
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(180, 83, 9);
    doc.text(`Payment on hold${p.holdReason ? `: ${p.holdReason}` : ''}.`, margin, y);
    doc.setTextColor(0, 0, 0);
  }

  // Year to date
  if (p.ytd) {
    autoTable(doc, {
      ...tableStyle,
      startY: y + 5,
      head: [[`Year to date (FY ${p.ytd.financialYear})`, 'Gross', 'Provident Fund', 'Professional Tax', 'Income Tax (TDS)', 'Net pay']],
      body: [['Total', rs(p.ytd.gross), rs(p.ytd.pf), rs(p.ytd.professionalTax), rs(p.ytd.tds), rs(p.ytd.netPay)]],
      theme: 'grid',
      columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' } },
    });
    y = lastY();
  }

  // Employer contributions
  const employer = ([
    ['Employer PF (EPF)', p.employerEpf || 0],
    ['Pension (EPS)', p.employerEps || 0],
    ['EDLI + PF admin', (p.employerEdli || 0) + (p.employerPfAdmin || 0)],
    ['Employer ESI', p.employerEsi || 0],
    ['Employer LWF', p.employerLwf || 0],
  ] as Array<[string, number]>).filter(([, amount]) => amount > 0);
  if (employer.length > 0) {
    autoTable(doc, {
      ...tableStyle,
      startY: y + 5,
      head: [['Employer contributions (part of CTC, not deducted)', 'Amount']],
      body: employer.map(([label, amount]) => [label, rs(amount)]),
      theme: 'grid',
      columnStyles: { 1: { halign: 'right', cellWidth: 35 } },
    });
    y = lastY();
  }

  // Footer
  y += 12;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text(`For ${company?.name || ''}`, margin, y);
  doc.setFont('helvetica', 'normal');
  doc.text('Authorised signatory', margin, y + 4.5);
  doc.setFontSize(7.5);
  doc.setTextColor(120, 120, 120);
  doc.text(
    `This is a computer-generated payslip and does not require a signature. Generated on ${new Date().toLocaleDateString('en-IN')}.`,
    pageWidth / 2,
    doc.internal.pageSize.getHeight() - 10,
    { align: 'center' },
  );

  const file = `Payslip_${emp?.employeeCode || 'employee'}_${period.replace(/[^A-Za-z0-9]+/g, '-').replace(/-+$/, '')}.pdf`;
  doc.save(file);
}
