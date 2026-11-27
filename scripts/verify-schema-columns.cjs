const { Prisma, PrismaClient } = require('../prisma/generated/client');
const prisma = new PrismaClient();

async function check() {
  const dmmf = Prisma.dmmf.datamodel;
  for (const model of dmmf.models) {
    try {
      const info = await prisma.$queryRawUnsafe(`PRAGMA table_info("${model.name}")`);
      const dbCols = new Set(info.map(c => c.name));
      const modelFields = model.fields.filter(f => f.kind === 'scalar').map(f => f.name);
      const missing = modelFields.filter(f => !dbCols.has(f));
      if (missing.length > 0) {
        console.log(`MODEL ${model.name} IS MISSING IN DB: ${missing.join(', ')}`);
      } else {
        console.log(`Model ${model.name}: OK (${modelFields.length} columns)`);
      }
    } catch(e) {
      console.log(`Error checking ${model.name}: ${e.message}`);
    }
  }
  await prisma.$disconnect();
}
check();
