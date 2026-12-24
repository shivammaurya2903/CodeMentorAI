-- V2 extensions: snapshot coverage fields, finding history, patch approvals/executions,
-- audit log and usage budgets.

ALTER TABLE `RepositorySnapshot`
    ADD COLUMN `filesFailed` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `filesUnsupported` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `durationMs` INTEGER NULL;

ALTER TABLE `PatchProposal`
    ADD COLUMN `approvedAt` DATETIME(3) NULL,
    ADD COLUMN `approvedByUserId` VARCHAR(191) NULL,
    ADD COLUMN `rejectedAt` DATETIME(3) NULL;

ALTER TABLE `Finding`
    ADD COLUMN `cwe` VARCHAR(191) NULL,
    ADD COLUMN `owasp` VARCHAR(191) NULL;

CREATE INDEX `Finding_repositoryId_cwe_idx` ON `Finding`(`repositoryId`, `cwe`);
CREATE INDEX `Finding_repositoryId_owasp_idx` ON `Finding`(`repositoryId`, `owasp`);

-- General-knowledge chat sessions have no repository binding.
ALTER TABLE `ChatSession` MODIFY COLUMN `repositoryId` VARCHAR(191) NULL;

CREATE TABLE `FindingEvent` (
    `id` VARCHAR(191) NOT NULL,
    `findingId` VARCHAR(191) NOT NULL,
    `fromStatus` VARCHAR(191) NULL,
    `toStatus` VARCHAR(191) NOT NULL,
    `note` TEXT NULL,
    `actorUserId` VARCHAR(191) NULL,
    `metadata` JSON NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `FindingEvent_findingId_createdAt_idx`(`findingId`, `createdAt`),
    INDEX `FindingEvent_actorUserId_createdAt_idx`(`actorUserId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `PatchExecution` (
    `id` VARCHAR(191) NOT NULL,
    `patchId` VARCHAR(191) NOT NULL,
    `runner` VARCHAR(191) NOT NULL,
    `status` ENUM('PASSED', 'FAILED', 'NOT_RUN', 'UNSUPPORTED', 'NOT_VALIDATED') NOT NULL DEFAULT 'NOT_RUN',
    `exitCode` INTEGER NULL,
    `timedOut` BOOLEAN NOT NULL DEFAULT false,
    `durationMs` INTEGER NULL,
    `output` TEXT NULL,
    `metadata` JSON NULL,
    `startedAt` DATETIME(3) NULL,
    `finishedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `PatchExecution_patchId_createdAt_idx`(`patchId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `AuditLog` (
    `id` VARCHAR(191) NOT NULL,
    `actorUserId` VARCHAR(191) NULL,
    `action` VARCHAR(191) NOT NULL,
    `resourceType` VARCHAR(191) NOT NULL,
    `resourceId` VARCHAR(191) NULL,
    `requestId` VARCHAR(191) NULL,
    `ipHash` VARCHAR(191) NULL,
    `metadata` JSON NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `AuditLog_resourceType_resourceId_idx`(`resourceType`, `resourceId`),
    INDEX `AuditLog_actorUserId_createdAt_idx`(`actorUserId`, `createdAt`),
    INDEX `AuditLog_action_createdAt_idx`(`action`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `UsageBudget` (
    `id` VARCHAR(191) NOT NULL,
    `scopeType` VARCHAR(191) NOT NULL,
    `scopeId` VARCHAR(191) NOT NULL,
    `period` VARCHAR(191) NOT NULL DEFAULT 'MONTHLY',
    `maxRequests` INTEGER NULL,
    `maxTokens` INTEGER NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `createdBy` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `UsageBudget_scopeType_scopeId_period_key`(`scopeType`, `scopeId`, `period`),
    INDEX `UsageBudget_scopeType_scopeId_idx`(`scopeType`, `scopeId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `FindingEvent` ADD CONSTRAINT `FindingEvent_findingId_fkey` FOREIGN KEY (`findingId`) REFERENCES `Finding`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `PatchExecution` ADD CONSTRAINT `PatchExecution_patchId_fkey` FOREIGN KEY (`patchId`) REFERENCES `PatchProposal`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
