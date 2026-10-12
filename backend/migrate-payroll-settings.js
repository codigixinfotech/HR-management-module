const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

// Adds company payroll settings, employee tax declarations, and the payslip
// columns for TDS and employer contributions. Safe to run more than once.
async function migrate() {
  console.log('--- STARTING PAYROLL SETTINGS / TDS DB MIGRATION ---');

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

  const [{ TABLE_COLLATION: collation }] = await prisma.$queryRawUnsafe(
    `SELECT TABLE_COLLATION FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'payroll_runs'`,
  );
  const charset = collation.split('_')[0];

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS payroll_settings (
      id VARCHAR(191) NOT NULL,
      companyId VARCHAR(191) NOT NULL,
      statutory JSON NULL,
      taxPolicy JSON NULL,
      taxSlabs JSON NULL,
      salaryCycle JSON NULL,
      updatedBy VARCHAR(191) NULL,
      createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      updatedAt DATETIME(3) NOT NULL,
      PRIMARY KEY (id),
      UNIQUE KEY payroll_settings_companyId_key (companyId),
      CONSTRAINT payroll_settings_companyId_fkey FOREIGN KEY (companyId)
        REFERENCES companies (id) ON DELETE CASCADE ON UPDATE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=${charset} COLLATE=${collation};
  `);
  console.log('✓ payroll_settings table verified');

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS employee_tax_declarations (
      id VARCHAR(191) NOT NULL,
      companyId VARCHAR(191) NOT NULL,
      employeeId VARCHAR(191) NOT NULL,
      financialYear VARCHAR(191) NOT NULL,
      regime VARCHAR(191) NULL,
      sec80C DOUBLE NOT NULL DEFAULT 0,
      sec80D DOUBLE NOT NULL DEFAULT 0,
      hraExemption DOUBLE NOT NULL DEFAULT 0,
      homeLoanInterest DOUBLE NOT NULL DEFAULT 0,
      otherDeductions DOUBLE NOT NULL DEFAULT 0,
      previousEmployerIncome DOUBLE NOT NULL DEFAULT 0,
      previousEmployerTds DOUBLE NOT NULL DEFAULT 0,
      createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      updatedAt DATETIME(3) NOT NULL,
      PRIMARY KEY (id),
      UNIQUE KEY employee_tax_declarations_employeeId_financialYear_key (employeeId, financialYear),
      KEY employee_tax_declarations_companyId_financialYear_idx (companyId, financialYear),
      CONSTRAINT employee_tax_declarations_employeeId_fkey FOREIGN KEY (employeeId)
        REFERENCES employees (id) ON DELETE CASCADE ON UPDATE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=${charset} COLLATE=${collation};
  `);
  console.log('✓ employee_tax_declarations table verified');

  await addColumnIfNotExists('payslips', 'tds', 'DOUBLE NOT NULL DEFAULT 0');
  await addColumnIfNotExists('payslips', 'taxRegime', 'VARCHAR(191) NULL');
  await addColumnIfNotExists('payslips', 'employerEpf', 'DOUBLE NOT NULL DEFAULT 0');
  await addColumnIfNotExists('payslips', 'employerEps', 'DOUBLE NOT NULL DEFAULT 0');
  await addColumnIfNotExists('payslips', 'employerEdli', 'DOUBLE NOT NULL DEFAULT 0');
  await addColumnIfNotExists('payslips', 'employerPfAdmin', 'DOUBLE NOT NULL DEFAULT 0');
  await addColumnIfNotExists('payslips', 'employerEsi', 'DOUBLE NOT NULL DEFAULT 0');
  await addColumnIfNotExists('payslips', 'employerLwf', 'DOUBLE NOT NULL DEFAULT 0');
  await addColumnIfNotExists('employee_tax_declarations', 'openingTaxableIncome', 'DOUBLE NOT NULL DEFAULT 0');
  await addColumnIfNotExists('employee_tax_declarations', 'openingTds', 'DOUBLE NOT NULL DEFAULT 0');
  await addColumnIfNotExists('employee_tax_declarations', 'openingPf', 'DOUBLE NOT NULL DEFAULT 0');
  await addColumnIfNotExists('employee_tax_declarations', 'openingPt', 'DOUBLE NOT NULL DEFAULT 0');

  console.log('--- MIGRATION COMPLETED SUCCESSFULLY ---');
}

migrate()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
