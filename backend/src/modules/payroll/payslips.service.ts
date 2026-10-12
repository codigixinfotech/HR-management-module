import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';

@Injectable()
export class PayslipsService {
  constructor(private readonly prisma: PrismaService) {}

  private readonly listInclude = {
    employee: {
      select: {
        id: true,
        firstName: true,
        lastName: true,
        employeeCode: true,
        dateOfJoining: true,
        panNumber: true,
        uanNumber: true,
        pfMemberId: true,
        esicNumber: true,
        bankName: true,
        bankAccountNumber: true,
        bankIfscCode: true,
        department: { select: { id: true, name: true } },
        designation: { select: { id: true, title: true } },
        company: {
          select: {
            id: true,
            name: true,
            code: true,
            pan: true,
            registeredAddress: true,
            city: true,
            state: true,
            pincode: true,
            email: true,
            phone: true,
          },
        },
      },
    },
    payrollRun: {
      select: {
        id: true,
        month: true,
        year: true,
        status: true,
        processedAt: true,
        approvedAt: true,
        paidAt: true,
        payslipsPublishedAt: true,
        runType: true,
        title: true,
      },
    },
    components: true,
  };

  /**
   * includeUnpublished: payroll staff see payslips while a run is being prepared;
   * everyone else only sees payslips the payroll team has published.
   */
  list(
    payrollRunId?: string,
    employeeId?: string,
    branchId?: string,
    companyId?: string,
    includeUnpublished = false,
  ) {
    return this.prisma.payslip.findMany({
      where: {
        ...(payrollRunId ? { payrollRunId } : {}),
        ...(employeeId ? { employeeId } : {}),
        ...(branchId || companyId
          ? { employee: { ...(branchId ? { branchId } : {}), ...(companyId ? { companyId } : {}) } }
          : {}),
        ...(includeUnpublished ? {} : { payrollRun: { payslipsPublishedAt: { not: null } } }),
      },
      include: this.listInclude,
      orderBy: { createdAt: 'desc' },
    });
  }

  async findById(id: string, tenantCompanyId?: string, includeUnpublished = false) {
    const payslip = await this.prisma.payslip.findUnique({
      where: { id },
      include: { ...this.listInclude, payrollRun: { select: { ...this.listInclude.payrollRun.select, payslipsPublishedAt: true } } },
    });
    if (
      !payslip ||
      (tenantCompanyId && payslip.employee.company?.id !== tenantCompanyId) ||
      (!includeUnpublished && !payslip.payrollRun.payslipsPublishedAt)
    ) {
      throw new NotFoundException('Payslip not found');
    }
    return { ...payslip, ytd: await this.yearToDate(payslip) };
  }

  /**
   * Financial-year-to-date totals for the payslip's employee: every approved or
   * paid run from April up to and including this payslip's month, plus this payslip.
   */
  private async yearToDate(payslip: { id: string; employeeId: string; payrollRun: { month: number; year: number } }) {
    const { month, year } = payslip.payrollRun;
    const fyStart = month >= 4 ? year : year - 1;
    const months: Array<{ month: number; year: number }> = [];
    for (let i = 0; i < 12; i++) {
      const m = ((3 + i) % 12) + 1;
      const y = m >= 4 ? fyStart : fyStart + 1;
      months.push({ month: m, year: y });
      if (m === month && y === year) break;
    }
    const rows = await this.prisma.payslip.findMany({
      where: {
        employeeId: payslip.employeeId,
        OR: [
          { id: payslip.id },
          { payrollRun: { status: { in: ['APPROVED', 'PAID'] }, OR: months } },
        ],
      },
      select: {
        grossEarnings: true,
        reimbursements: true,
        pf: true,
        esic: true,
        professionalTax: true,
        tds: true,
        netPay: true,
      },
    });
    const sum = (pick: (r: (typeof rows)[number]) => number) => rows.reduce((a, r) => a + (pick(r) || 0), 0);
    return {
      financialYear: `${fyStart}-${fyStart + 1}`,
      payslips: rows.length,
      gross: sum((r) => r.grossEarnings),
      reimbursements: sum((r) => r.reimbursements),
      pf: sum((r) => r.pf),
      esic: sum((r) => r.esic),
      professionalTax: sum((r) => r.professionalTax),
      tds: sum((r) => r.tds),
      netPay: sum((r) => r.netPay),
    };
  }
}

