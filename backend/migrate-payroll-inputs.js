const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

// Adds per-run payroll inputs (LOP, variable pay, salary hold) and the payslip
// columns needed for proration, holds and one-time reimbursement payouts.
// Safe to run more than once.
async function migrate() {
  console.log('--- STARTING PAYROLL INPUTS DB MIGRATION ---');

  async function addColumnIfNotExists(table, column, definition) {
    const rows = await prisma.$queryRawUnsafe(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
      table,
      column,
    );
    if (!rows || rows.length === 0) {
      await prisma.$executeRawUnsafe(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
      console.log(`Added column ${column} to ${table}`);
    } else {
      console.log(`Column ${column} already exists in ${table}`);
    }
  }

  async function addIndexIfNotExists(table, indexName, columns) {
    const rows = await prisma.$queryRawUnsafe(
      `SELECT INDEX_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?`,
      table,
      indexName,
    );
    if (!rows || rows.length === 0) {
      await prisma.$executeRawUnsafe(`CREATE INDEX ${indexName} ON ${table} (${columns})`);
      console.log(`Added index ${indexName} on ${table}`);
    }
  }

  // Match the collation of the existing payroll tables so the foreign keys are valid
  const [{ TABLE_COLLATION: collation }] = await prisma.$queryRawUnsafe(
    `SELECT TABLE_COLLATION FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'payroll_runs'`,
  );
  const charset = collation.split('_')[0];

  // 1. payroll_run_inputs
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS payroll_run_inputs (
      id VARCHAR(191) NOT NULL,
      payrollRunId VARCHAR(191) NOT NULL,
      employeeId VARCHAR(191) NOT NULL,
      lopDaysOverride DOUBLE NULL,
      overtimeAmountOverride DOUBLE NULL,
      performanceBonus DOUBLE NOT NULL DEFAULT 0,
      salesIncentive DOUBLE NOT NULL DEFAULT 0,
      revisionArrears DOUBLE NOT NULL DEFAULT 0,
      oneTimeEarnings DOUBLE NOT NULL DEFAULT 0,
      oneTimeDeductions DOUBLE NOT NULL DEFAULT 0,
      loanEmiDeduction DOUBLE NOT NULL DEFAULT 0,
      isHeld TINYINT(1) NOT NULL DEFAULT 0,
      holdReason VARCHAR(191) NULL,
      createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      updatedAt DATETIME(3) NOT NULL,
      PRIMARY KEY (id),
      UNIQUE KEY payroll_run_inputs_payrollRunId_employeeId_key (payrollRunId, employeeId),
      KEY payroll_run_inputs_employeeId_fkey (employeeId),
      CONSTRAINT payroll_run_inputs_payrollRunId_fkey FOREIGN KEY (payrollRunId)
        REFERENCES payroll_runs (id) ON DELETE CASCADE ON UPDATE CASCADE,
      CONSTRAINT payroll_run_inputs_employeeId_fkey FOREIGN KEY (employeeId)
        REFERENCES employees (id) ON DELETE CASCADE ON UPDATE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=${charset} COLLATE=${collation};
  `);
  console.log('✓ payroll_run_inputs table verified');

  // 2. payslips: proration, hold and reimbursement columns
  await addColumnIfNotExists('payslips', 'totalDays', 'DOUBLE NOT NULL DEFAULT 0');
  await addColumnIfNotExists('payslips', 'paidDays', 'DOUBLE NOT NULL DEFAULT 0');
  await addColumnIfNotExists('payslips', 'lopDays', 'DOUBLE NOT NULL DEFAULT 0');
  await addColumnIfNotExists('payslips', 'reimbursements', 'DOUBLE NOT NULL DEFAULT 0');
  await addColumnIfNotExists('payslips', 'isHeld', 'TINYINT(1) NOT NULL DEFAULT 0');
  await addColumnIfNotExists('payslips', 'holdReason', 'VARCHAR(191) NULL');

  // 3. payslip_components: component code and source reference
  await addColumnIfNotExists('payslip_components', 'code', 'VARCHAR(191) NULL');
  await addColumnIfNotExists('payslip_components', 'sourceRef', 'VARCHAR(191) NULL');
  await addIndexIfNotExists('payslip_components', 'payslip_components_sourceRef_idx', 'sourceRef');

  console.log('--- MIGRATION COMPLETED SUCCESSFULLY ---');
}

migrate()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
