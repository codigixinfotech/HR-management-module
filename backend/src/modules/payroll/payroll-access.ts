import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { CurrentUserPayload } from '../../common/decorators/current-user.decorator';

// Payroll permissions that mean "works on payroll", not just "may view a payslip"
const PAYROLL_STAFF_PERMISSIONS = [
  'payroll.write',
  'payroll.create',
  'payroll.edit',
  'payroll.manage',
  'payroll.approve',
];

/**
 * People who run payroll: super admins, HR / admin roles (matching the global
 * PermissionsGuard) and anyone with a payroll create/edit/manage/approve permission.
 * Everyone else may only see their own published payslips.
 */
export function isPayrollStaff(user?: CurrentUserPayload | null): boolean {
  if (!user) return false;
  if (user.permissions?.includes('*')) return true;
  if (user.roles?.some((r) => r.includes('HR') || r.includes('ADMIN') || r === 'SUPER_ADMIN')) return true;
  return PAYROLL_STAFF_PERMISSIONS.some((p) => user.permissions?.includes(p));
}

/**
 * Restricts a controller to payroll staff. The global PermissionsGuard lets every
 * signed-in user through on `.read` endpoints, which would expose company-wide
 * salaries, so payroll data needs this extra check.
 */
@Injectable()
export class PayrollStaffGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const user: CurrentUserPayload | undefined = context.switchToHttp().getRequest().user;
    if (!isPayrollStaff(user)) {
      throw new ForbiddenException('Only payroll staff can access payroll data');
    }
    return true;
  }
}
