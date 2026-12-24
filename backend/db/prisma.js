const { PrismaClient } = require('@prisma/client');
const config = require('../config');
const { logger } = require('../lib/logger');
const { AppError } = require('../lib/errors');

let prisma;

function getPrisma() {
  if (!config.databaseUrl) {
    throw new AppError('Database is not configured. Set DATABASE_URL for V2 repository intelligence features.', 503, 'DATABASE_NOT_CONFIGURED');
  }
  if (!prisma) {
    prisma = new PrismaClient({
      log: config.isDevelopment ? ['warn', 'error'] : ['error'],
    });
  }
  return prisma;
}

async function connectPrisma() {
  if (!config.databaseUrl) return null;
  const client = getPrisma();
  await client.$connect();
  logger.info('Prisma connected');
  return client;
}

async function disconnectPrisma() {
  if (prisma) {
    await prisma.$disconnect();
    prisma = undefined;
  }
}

module.exports = { getPrisma, connectPrisma, disconnectPrisma };
