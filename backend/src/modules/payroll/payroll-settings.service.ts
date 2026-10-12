import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  DEFAULT_PAYROLL_SETTINGS,
  PayrollSettingsDocument,
  mergeDeep,
} from './payroll-settings.defaults';

const SECTIONS = ['statutory', 'taxPolicy', 'taxSlabs', 'salaryCycle', 'processControls'] as const;
type Section = (typeof SECTIONS)[number];

@Injectable()
export class PayrollSettingsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Effective settings for a company: saved values merged over statutory defaults. */
  async get(companyId: string): Promise<PayrollSettingsDocument> {
    const saved = await this.prisma.payrollSettings.findUnique({ where: { companyId } });
    return {
      statutory: mergeDeep(DEFAULT_PAYROLL_SETTINGS.statutory, saved?.statutory),
      taxPolicy: mergeDeep(DEFAULT_PAYROLL_SETTINGS.taxPolicy, saved?.taxPolicy),
      taxSlabs: mergeDeep(DEFAULT_PAYROLL_SETTINGS.taxSlabs, saved?.taxSlabs),
      salaryCycle: mergeDeep(DEFAULT_PAYROLL_SETTINGS.salaryCycle, saved?.salaryCycle),
      processControls: mergeDeep(DEFAULT_PAYROLL_SETTINGS.processControls, saved?.processControls),
    };
  }

  getDefaults(): PayrollSettingsDocument {
    return DEFAULT_PAYROLL_SETTINGS;
  }

  /** Replaces the given sections; omitted sections keep their saved value. */
  async update(
    companyId: string,
    patch: Partial<Record<Section, unknown>>,
    updatedBy?: string,
  ): Promise<PayrollSettingsDocument> {
    const data: Partial<Record<Section, Prisma.InputJsonValue>> = {};
    for (const section of SECTIONS) {
      const value = patch[section];
      if (value === undefined) continue;
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new BadRequestException(`"${section}" must be an object`);
      }
      data[section] = value as Prisma.InputJsonValue;
    }
    this.validate(data);

    await this.prisma.payrollSettings.upsert({
      where: { companyId },
      create: { companyId, ...data, updatedBy },
      update: { ...data, updatedBy },
    });
    return this.get(companyId);
  }

  /** Resets one section (or all) back to the statutory defaults. */
  async reset(companyId: string, section?: Section): Promise<PayrollSettingsDocument> {
    const cleared = section
      ? { [section]: Prisma.DbNull }
      : Object.fromEntries(SECTIONS.map((s) => [s, Prisma.DbNull]));
    await this.prisma.payrollSettings.updateMany({ where: { companyId }, data: cleared });
    return this.get(companyId);
  }

  private validate(data: Partial<Record<Section, any>>) {
    const cycle = data.salaryCycle;
    if (cycle) {
      const day = (v: unknown, allowZero: boolean) =>
        Number.isInteger(v) && (v as number) >= (allowZero ? 0 : 1) && (v as number) <= 31;
      if (!day(cycle.startDay, false) || !day(cycle.endDay, true) || !day(cycle.payDay, true)) {
        throw new BadRequestException('Salary cycle days must be between 1 and 31 (0 = last day for end/pay day)');
      }
    }
    const pf = data.statutory?.pf;
    if (pf && (Number(pf.employeeRate) < 0 || Number(pf.wageCeiling) <= 0)) {
      throw new BadRequestException('PF rates must be non-negative and the wage ceiling positive');
    }
    const states = data.statutory?.professionalTax?.states;
    if (states && !Array.isArray(states)) {
      throw new BadRequestException('professionalTax.states must be a list');
    }
  }
}
