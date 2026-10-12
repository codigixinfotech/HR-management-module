import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';

export type PayrollAuditAction =
  | 'CREATED'
  | 'EDITED'
  | 'INPUT_CHANGED'
  | 'CALCULATED'
  | 'STATUS_CHANGED'
  | 'PUBLISHED'
  | 'HOLD_RELEASED'
  | 'DELETED';

/** Append-only history of who did what to a payroll run, and why. */
@Injectable()
export class PayrollAuditService {
  private readonly logger = new Logger(PayrollAuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  async log(
    run: { id: string; companyId: string },
    action: PayrollAuditAction,
    entry: {
      actor?: string | null;
      fromStatus?: string | null;
      toStatus?: string | null;
      reason?: string | null;
      details?: Prisma.InputJsonValue;
    } = {},
  ) {
    try {
      await this.prisma.payrollRunAudit.create({
        data: {
          companyId: run.companyId,
          payrollRunId: run.id,
          action,
          actor: entry.actor ?? null,
          fromStatus: entry.fromStatus ?? null,
          toStatus: entry.toStatus ?? null,
          reason: entry.reason ?? null,
          details: entry.details,
        },
      });
    } catch (err) {
      // The audit trail must never block payroll, but a failure is worth knowing about
      this.logger.error(`Failed to write payroll audit ${action} for run ${run.id}`, err as Error);
    }
  }

  list(payrollRunId: string) {
    return this.prisma.payrollRunAudit.findMany({
      where: { payrollRunId },
      orderBy: { createdAt: 'desc' },
    });
  }
}
