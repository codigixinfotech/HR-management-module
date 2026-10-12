const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

// Payroll process controls: run types and sequence (off-cycle / FNF runs),
// maker-checker and publish stamps, audit trail, payslip PF/ESI wages and
// held-salary release. Safe to run more than once.
async function migrate() {
  console.log('--- STARTING PAYROLL CONTROLS DB MIGRATION ---');

  async function addColumnIfNotExists(table, column, definition) {
    const rows = await prisma.$queryRawUnsafe(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
      table,
      column,
    );
    if (!rows || rows.length === 0) {
      await prisma.$executeRawUnsafe(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
      console.log(`Added column ${column} to ${table}`);
    }
  }
  async function indexExists(table, name) {
    const rows = await prisma.$queryRawUnsafe(
      `SELECT INDEX_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?`,
      table,
      name,
    );
    return rows && rows.length > 0;
  }

  const [{ TABLE_COLLATION: collation }] = await prisma.$queryRawUnsafe(
    `SELECT TABLE_COLLATION FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'payroll_runs'`,
  );
  const charset = collation.split('_')[0];

  // 1. payroll_runs: run type, sequence, maker-checker and publish stamps
  await addColumnIfNotExists('payroll_runs', 'runType', "VARCHAR(191) NOT NULL DEFAULT 'REGULAR'");
  await addColumnIfNotExists('payroll_runs', 'sequence', 'INT NOT NULL DEFAULT 1');
  await addColumnIfNotExists('payroll_runs', 'title', 'VARCHAR(191) NULL');
  await addColumnIfNotExists('payroll_runs', 'calculatedBy', 'VARCHAR(191) NULL');
  await addColumnIfNotExists('payroll_runs', 'approvedBy', 'VARCHAR(191) NULL');
  await addColumnIfNotExists('payroll_runs', 'paidBy', 'VARCHAR(191) NULL');
  await addColumnIfNotExists('payroll_runs', 'payslipsPublishedAt', 'DATETIME(3) NULL');
  await addColumnIfNotExists('payroll_runs', 'payslipsPublishedBy', 'VARCHAR(191) NULL');

  // Existing paid runs: their payslips were already visible, so treat them as published
  await prisma.$executeRawUnsafe(
    `UPDATE payroll_runs SET payslipsPublishedAt = COALESCE(paidAt, updatedAt) WHERE status = 'PAID' AND payslipsPublishedAt IS NULL`,
  );

  // One regular run per month, but several off-cycle / FNF runs. Create the new
  // key first: the company foreign key needs an index that starts with companyId.
  if (!(await indexExists('payroll_runs', 'payroll_runs_companyId_month_year_runType_sequence_key'))) {
    await prisma.$executeRawUnsafe(
      `CREATE UNIQUE INDEX payroll_runs_companyId_month_year_runType_sequence_key ON payroll_runs (companyId, month, year, runType, sequence)`,
    );
    console.log('Added unique key (companyId, month, year, runType, sequence)');
  }
  if (await indexExists('payroll_runs', 'payroll_runs_companyId_month_year_key')) {
    await prisma.$executeRawUnsafe(`DROP INDEX payroll_runs_companyId_month_year_key ON payroll_runs`);
    console.log('Dropped unique key (companyId, month, year)');
  }

  // 2. audit trail
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS payroll_run_audits (
      id VARCHAR(191) NOT NULL,
      companyId VARCHAR(191) NOT NULL,
      payrollRunId VARCHAR(191) NOT NULL,
      action VARCHAR(191) NOT NULL,
      fromStatus VARCHAR(191) NULL,
      toStatus VARCHAR(191) NULL,
      actor VARCHAR(191) NULL,
      reason TEXT NULL,
      details JSON NULL,
      createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      PRIMARY KEY (id),
      KEY payroll_run_audits_payrollRunId_idx (payrollRunId),
      KEY payroll_run_audits_companyId_createdAt_idx (companyId, createdAt)
    ) ENGINE=InnoDB DEFAULT CHARSET=${charset} COLLATE=${collation};
  `);
  console.log('✓ payroll_run_audits table verified');

  // 3. payslips: contribution wages and held-salary release
  await addColumnIfNotExists('payslips', 'pfWage', 'DOUBLE NOT NULL DEFAULT 0');
  await addColumnIfNotExists('payslips', 'esiWage', 'DOUBLE NOT NULL DEFAULT 0');
  await addColumnIfNotExists('payslips', 'holdReleasedAt', 'DATETIME(3) NULL');
  await addColumnIfNotExists('payslips', 'holdReleasedBy', 'VARCHAR(191) NULL');

  // 4. settings: process controls section
  await addColumnIfNotExists('payroll_settings', 'processControls', 'JSON NULL');

  console.log('--- MIGRATION COMPLETED SUCCESSFULLY ---');
}

migrate()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
