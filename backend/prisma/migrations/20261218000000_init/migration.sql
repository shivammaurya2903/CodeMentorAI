-- CreateTable
CREATE TABLE `User` (
    `id` VARCHAR(191) NOT NULL,
    `githubUserId` BIGINT NOT NULL,
    `login` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NULL,
    `email` VARCHAR(191) NULL,
    `avatarUrl` VARCHAR(191) NULL,
    `htmlUrl` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `lastLoginAt` DATETIME(3) NULL,

    UNIQUE INDEX `User_githubUserId_key`(`githubUserId`),
    INDEX `User_login_idx`(`login`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `AuthAccount` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `provider` VARCHAR(191) NOT NULL,
    `providerAccountId` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `AuthAccount_userId_idx`(`userId`),
    UNIQUE INDEX `AuthAccount_provider_providerAccountId_key`(`provider`, `providerAccountId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Session` (
    `id` VARCHAR(191) NOT NULL,
    `sessionKeyHash` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `expiresAt` DATETIME(3) NOT NULL,
    `revokedAt` DATETIME(3) NULL,
    `lastSeenAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `authTime` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `ipHash` VARCHAR(191) NULL,
    `userAgentHash` VARCHAR(191) NULL,

    UNIQUE INDEX `Session_sessionKeyHash_key`(`sessionKeyHash`),
    INDEX `Session_userId_idx`(`userId`),
    INDEX `Session_expiresAt_idx`(`expiresAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `GithubInstallation` (
    `id` VARCHAR(191) NOT NULL,
    `installationId` BIGINT NOT NULL,
    `accountLogin` VARCHAR(191) NOT NULL,
    `accountType` VARCHAR(191) NOT NULL,
    `accountId` BIGINT NULL,
    `installedByUserId` VARCHAR(191) NULL,
    `status` ENUM('ACTIVE', 'SUSPENDED', 'DISCONNECTED', 'UNINSTALLED') NOT NULL DEFAULT 'ACTIVE',
    `permissions` JSON NULL,
    `repositorySelection` VARCHAR(191) NULL,
    `suspendedAt` DATETIME(3) NULL,
    `disconnectedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `GithubInstallation_installationId_key`(`installationId`),
    INDEX `GithubInstallation_installedByUserId_idx`(`installedByUserId`),
    INDEX `GithubInstallation_status_idx`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Repository` (
    `id` VARCHAR(191) NOT NULL,
    `installationId` VARCHAR(191) NOT NULL,
    `githubRepoId` BIGINT NOT NULL,
    `owner` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `fullName` VARCHAR(191) NOT NULL,
    `description` TEXT NULL,
    `private` BOOLEAN NOT NULL DEFAULT true,
    `defaultBranch` VARCHAR(191) NOT NULL DEFAULT 'main',
    `language` VARCHAR(191) NULL,
    `htmlUrl` VARCHAR(191) NULL,
    `dataVersion` INTEGER NOT NULL DEFAULT 1,
    `archived` BOOLEAN NOT NULL DEFAULT false,
    `disabled` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `Repository_owner_name_idx`(`owner`, `name`),
    INDEX `Repository_dataVersion_idx`(`dataVersion`),
    UNIQUE INDEX `Repository_installationId_githubRepoId_key`(`installationId`, `githubRepoId`),
    UNIQUE INDEX `Repository_installationId_fullName_key`(`installationId`, `fullName`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `RepositoryGrant` (
    `id` VARCHAR(191) NOT NULL,
    `repositoryId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `role` ENUM('MANAGER', 'GRANTEE') NOT NULL DEFAULT 'GRANTEE',
    `grantedBy` VARCHAR(191) NULL,
    `grantedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `revokedAt` DATETIME(3) NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `RepositoryGrant_userId_revokedAt_idx`(`userId`, `revokedAt`),
    INDEX `RepositoryGrant_repositoryId_role_idx`(`repositoryId`, `role`),
    UNIQUE INDEX `RepositoryGrant_repositoryId_userId_key`(`repositoryId`, `userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `RepositorySnapshot` (
    `id` VARCHAR(191) NOT NULL,
    `repositoryId` VARCHAR(191) NOT NULL,
    `commitSha` VARCHAR(191) NOT NULL,
    `ref` VARCHAR(191) NOT NULL,
    `treeSha` VARCHAR(191) NULL,
    `status` ENUM('QUEUED', 'RUNNING', 'COMPLETED', 'COMPLETED_TRUNCATED', 'FAILED') NOT NULL DEFAULT 'QUEUED',
    `filesTotal` INTEGER NOT NULL DEFAULT 0,
    `filesProcessed` INTEGER NOT NULL DEFAULT 0,
    `filesSkipped` INTEGER NOT NULL DEFAULT 0,
    `truncated` BOOLEAN NOT NULL DEFAULT false,
    `reason` TEXT NULL,
    `coverage` JSON NULL,
    `createdByUserId` VARCHAR(191) NULL,
    `indexedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `RepositorySnapshot_repositoryId_status_idx`(`repositoryId`, `status`),
    UNIQUE INDEX `RepositorySnapshot_repositoryId_commitSha_ref_key`(`repositoryId`, `commitSha`, `ref`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `IndexedFile` (
    `id` VARCHAR(191) NOT NULL,
    `snapshotId` VARCHAR(191) NOT NULL,
    `path` VARCHAR(512) NOT NULL,
    `language` VARCHAR(191) NULL,
    `contentHash` VARCHAR(191) NOT NULL,
    `blobSha` VARCHAR(191) NULL,
    `size` INTEGER NOT NULL DEFAULT 0,
    `lineCount` INTEGER NOT NULL DEFAULT 0,
    `isBinary` BOOLEAN NOT NULL DEFAULT false,
    `isTest` BOOLEAN NOT NULL DEFAULT false,
    `indexStatus` ENUM('INDEXED', 'SKIPPED', 'BINARY', 'SENSITIVE', 'ERROR') NOT NULL DEFAULT 'INDEXED',
    `skipReason` TEXT NULL,
    `excerpt` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `IndexedFile_snapshotId_language_idx`(`snapshotId`, `language`),
    INDEX `IndexedFile_contentHash_idx`(`contentHash`),
    UNIQUE INDEX `IndexedFile_snapshotId_path_key`(`snapshotId`, `path`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CodeSymbol` (
    `id` VARCHAR(191) NOT NULL,
    `snapshotId` VARCHAR(191) NOT NULL,
    `fileId` VARCHAR(191) NULL,
    `name` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(191) NOT NULL,
    `startLine` INTEGER NOT NULL DEFAULT 1,
    `endLine` INTEGER NOT NULL DEFAULT 1,
    `signature` TEXT NULL,
    `exported` BOOLEAN NOT NULL DEFAULT false,
    `metadata` JSON NULL,

    INDEX `CodeSymbol_snapshotId_name_idx`(`snapshotId`, `name`),
    INDEX `CodeSymbol_fileId_startLine_idx`(`fileId`, `startLine`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `DependencyEdge` (
    `id` VARCHAR(191) NOT NULL,
    `snapshotId` VARCHAR(191) NOT NULL,
    `fromPath` VARCHAR(512) NOT NULL,
    `toPath` VARCHAR(512) NULL,
    `toModule` VARCHAR(512) NULL,
    `kind` VARCHAR(191) NOT NULL,
    `symbol` VARCHAR(191) NULL,
    `metadata` JSON NULL,

    INDEX `DependencyEdge_snapshotId_fromPath_idx`(`snapshotId`, `fromPath`),
    INDEX `DependencyEdge_snapshotId_toPath_idx`(`snapshotId`, `toPath`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ScanRun` (
    `id` VARCHAR(191) NOT NULL,
    `repositoryId` VARCHAR(191) NOT NULL,
    `snapshotId` VARCHAR(191) NULL,
    `type` ENUM('SECURITY', 'PERFORMANCE', 'QUALITY', 'TESTS', 'ARCHITECTURE', 'DEPENDENCIES', 'REVIEW', 'PR_REVIEW', 'INDEX') NOT NULL,
    `tool` VARCHAR(191) NOT NULL,
    `status` ENUM('QUEUED', 'RUNNING', 'COMPLETED', 'PARTIAL', 'FAILED', 'NOT_RUN', 'UNSUPPORTED') NOT NULL DEFAULT 'QUEUED',
    `coverage` JSON NULL,
    `summary` JSON NULL,
    `error` TEXT NULL,
    `startedAt` DATETIME(3) NULL,
    `finishedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ScanRun_repositoryId_type_createdAt_idx`(`repositoryId`, `type`, `createdAt`),
    INDEX `ScanRun_snapshotId_idx`(`snapshotId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `AnalyzerRun` (
    `id` VARCHAR(191) NOT NULL,
    `scanRunId` VARCHAR(191) NULL,
    `snapshotId` VARCHAR(191) NULL,
    `analyzer` VARCHAR(191) NOT NULL,
    `status` ENUM('QUEUED', 'RUNNING', 'COMPLETED', 'PARTIAL', 'FAILED', 'NOT_RUN', 'UNSUPPORTED') NOT NULL DEFAULT 'QUEUED',
    `summary` JSON NULL,
    `coverage` JSON NULL,
    `error` TEXT NULL,
    `startedAt` DATETIME(3) NULL,
    `finishedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `AnalyzerRun_scanRunId_analyzer_idx`(`scanRunId`, `analyzer`),
    INDEX `AnalyzerRun_snapshotId_idx`(`snapshotId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Finding` (
    `id` VARCHAR(191) NOT NULL,
    `findingKey` VARCHAR(191) NOT NULL,
    `repositoryId` VARCHAR(191) NOT NULL,
    `snapshotId` VARCHAR(191) NULL,
    `scanRunId` VARCHAR(191) NULL,
    `analyzerRunId` VARCHAR(191) NULL,
    `severity` VARCHAR(191) NOT NULL,
    `category` VARCHAR(191) NOT NULL,
    `title` VARCHAR(191) NOT NULL,
    `filePath` VARCHAR(512) NULL,
    `startLine` INTEGER NULL,
    `endLine` INTEGER NULL,
    `evidence` TEXT NULL,
    `rootCause` TEXT NULL,
    `impact` TEXT NULL,
    `recommendation` TEXT NULL,
    `confidence` VARCHAR(191) NOT NULL DEFAULT 'medium',
    `verificationStatus` ENUM('PASSED', 'FAILED', 'NOT_RUN', 'UNSUPPORTED', 'NOT_VALIDATED') NOT NULL DEFAULT 'NOT_VALIDATED',
    `status` ENUM('OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'FALSE_POSITIVE', 'DEFERRED') NOT NULL DEFAULT 'OPEN',
    `provenance` JSON NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `Finding_repositoryId_severity_status_idx`(`repositoryId`, `severity`, `status`),
    INDEX `Finding_snapshotId_category_idx`(`snapshotId`, `category`),
    INDEX `Finding_filePath_idx`(`filePath`),
    UNIQUE INDEX `Finding_repositoryId_findingKey_key`(`repositoryId`, `findingKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FindingEvidence` (
    `id` VARCHAR(191) NOT NULL,
    `findingId` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(191) NOT NULL,
    `filePath` VARCHAR(512) NULL,
    `startLine` INTEGER NULL,
    `endLine` INTEGER NULL,
    `excerpt` TEXT NULL,
    `metadata` JSON NULL,

    INDEX `FindingEvidence_findingId_idx`(`findingId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `PatchProposal` (
    `id` VARCHAR(191) NOT NULL,
    `repositoryId` VARCHAR(191) NOT NULL,
    `snapshotId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `findingId` VARCHAR(191) NULL,
    `filePath` VARCHAR(512) NOT NULL,
    `diff` LONGTEXT NOT NULL,
    `originalHash` VARCHAR(191) NOT NULL,
    `proposedHash` VARCHAR(191) NULL,
    `proposedCode` LONGTEXT NOT NULL,
    `reason` TEXT NULL,
    `risk` VARCHAR(191) NOT NULL DEFAULT 'medium',
    `confidence` VARCHAR(191) NOT NULL DEFAULT 'medium',
    `status` ENUM('PROPOSED', 'ACCEPTED', 'REJECTED', 'APPLIED', 'EXPORTED') NOT NULL DEFAULT 'PROPOSED',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `appliedAt` DATETIME(3) NULL,

    INDEX `PatchProposal_repositoryId_status_idx`(`repositoryId`, `status`),
    INDEX `PatchProposal_snapshotId_filePath_idx`(`snapshotId`, `filePath`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `PatchCheck` (
    `id` VARCHAR(191) NOT NULL,
    `patchId` VARCHAR(191) NOT NULL,
    `checkType` ENUM('SYNTAX', 'LINT', 'UNIT_TEST', 'TARGETED_TEST', 'PATH_VALIDATION', 'SNAPSHOT_BINDING') NOT NULL,
    `status` ENUM('PASSED', 'FAILED', 'NOT_RUN', 'UNSUPPORTED', 'NOT_VALIDATED') NOT NULL,
    `output` TEXT NULL,
    `durationMs` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `PatchCheck_patchId_checkType_idx`(`patchId`, `checkType`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ChatSession` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `repositoryId` VARCHAR(191) NOT NULL,
    `snapshotId` VARCHAR(191) NULL,
    `title` VARCHAR(191) NULL,
    `mode` VARCHAR(191) NOT NULL DEFAULT 'practical',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `deletedAt` DATETIME(3) NULL,

    INDEX `ChatSession_userId_updatedAt_idx`(`userId`, `updatedAt`),
    INDEX `ChatSession_repositoryId_idx`(`repositoryId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ChatMessage` (
    `id` VARCHAR(191) NOT NULL,
    `chatSessionId` VARCHAR(191) NOT NULL,
    `role` VARCHAR(191) NOT NULL,
    `content` LONGTEXT NOT NULL,
    `citations` JSON NULL,
    `tokenCount` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ChatMessage_chatSessionId_createdAt_idx`(`chatSessionId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `DeveloperPattern` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `category` VARCHAR(191) NOT NULL,
    `concept` VARCHAR(191) NOT NULL,
    `occurrences` INTEGER NOT NULL DEFAULT 1,
    `confidence` VARCHAR(191) NOT NULL DEFAULT 'medium',
    `status` ENUM('ACTIVE', 'IMPROVING', 'RESOLVED') NOT NULL DEFAULT 'ACTIVE',
    `firstSeenAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `lastSeenAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `metadata` JSON NULL,

    INDEX `DeveloperPattern_userId_status_idx`(`userId`, `status`),
    UNIQUE INDEX `DeveloperPattern_userId_category_concept_key`(`userId`, `category`, `concept`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `LearningTask` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `patternId` VARCHAR(191) NULL,
    `title` VARCHAR(191) NOT NULL,
    `description` TEXT NULL,
    `type` VARCHAR(191) NOT NULL,
    `difficulty` VARCHAR(191) NOT NULL DEFAULT 'medium',
    `status` ENUM('PENDING', 'IN_PROGRESS', 'COMPLETED', 'SKIPPED') NOT NULL DEFAULT 'PENDING',
    `dueAt` DATETIME(3) NULL,
    `completedAt` DATETIME(3) NULL,
    `metadata` JSON NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `LearningTask_userId_status_idx`(`userId`, `status`),
    INDEX `LearningTask_patternId_idx`(`patternId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `AIUsage` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NULL,
    `repositoryId` VARCHAR(191) NULL,
    `provider` VARCHAR(191) NOT NULL,
    `model` VARCHAR(191) NOT NULL,
    `taskType` VARCHAR(191) NOT NULL,
    `inputTokens` INTEGER NOT NULL DEFAULT 0,
    `outputTokens` INTEGER NOT NULL DEFAULT 0,
    `estimatedCost` DECIMAL(12, 6) NOT NULL DEFAULT 0,
    `latencyMs` INTEGER NOT NULL DEFAULT 0,
    `status` VARCHAR(191) NOT NULL DEFAULT 'ok',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `AIUsage_userId_createdAt_idx`(`userId`, `createdAt`),
    INDEX `AIUsage_repositoryId_createdAt_idx`(`repositoryId`, `createdAt`),
    INDEX `AIUsage_provider_model_taskType_idx`(`provider`, `model`, `taskType`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `WebhookDelivery` (
    `id` VARCHAR(191) NOT NULL,
    `deliveryId` VARCHAR(191) NOT NULL,
    `event` VARCHAR(191) NOT NULL,
    `action` VARCHAR(191) NULL,
    `payloadHash` VARCHAR(191) NOT NULL,
    `status` ENUM('RECEIVED', 'PROCESSED', 'IGNORED', 'FAILED') NOT NULL DEFAULT 'RECEIVED',
    `receivedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `processedAt` DATETIME(3) NULL,
    `error` TEXT NULL,

    UNIQUE INDEX `WebhookDelivery_deliveryId_key`(`deliveryId`),
    INDEX `WebhookDelivery_event_receivedAt_idx`(`event`, `receivedAt`),
    INDEX `WebhookDelivery_status_idx`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `AiPolicy` (
    `id` VARCHAR(191) NOT NULL,
    `scopeType` VARCHAR(191) NOT NULL,
    `scopeId` VARCHAR(191) NOT NULL,
    `decision` ENUM('ALLOW', 'DENY') NOT NULL DEFAULT 'DENY',
    `version` INTEGER NOT NULL DEFAULT 1,
    `updatedBy` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `AiPolicy_decision_idx`(`decision`),
    UNIQUE INDEX `AiPolicy_scopeType_scopeId_key`(`scopeType`, `scopeId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `AiConsent` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `scopeType` VARCHAR(191) NOT NULL,
    `scopeId` VARCHAR(191) NOT NULL,
    `policyVersion` INTEGER NOT NULL,
    `status` ENUM('GRANTED', 'REVOKED') NOT NULL DEFAULT 'GRANTED',
    `grantedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `revokedAt` DATETIME(3) NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `AiConsent_userId_status_idx`(`userId`, `status`),
    UNIQUE INDEX `AiConsent_userId_scopeType_scopeId_key`(`userId`, `scopeType`, `scopeId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `DataDeletionRecord` (
    `id` VARCHAR(191) NOT NULL,
    `operation` VARCHAR(191) NOT NULL,
    `actorUserId` VARCHAR(191) NOT NULL,
    `repositoryId` VARCHAR(191) NULL,
    `installationId` VARCHAR(191) NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `status` ENUM('PENDING', 'COMPLETED', 'FAILED') NOT NULL DEFAULT 'PENDING',
    `counts` JSON NULL,
    `requestId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `completedAt` DATETIME(3) NULL,

    UNIQUE INDEX `DataDeletionRecord_idempotencyKey_key`(`idempotencyKey`),
    INDEX `DataDeletionRecord_repositoryId_createdAt_idx`(`repositoryId`, `createdAt`),
    INDEX `DataDeletionRecord_installationId_createdAt_idx`(`installationId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `PullRequestReview` (
    `id` VARCHAR(191) NOT NULL,
    `repositoryId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `prNumber` INTEGER NOT NULL,
    `baseSha` VARCHAR(191) NOT NULL,
    `headSha` VARCHAR(191) NOT NULL,
    `status` ENUM('DRAFT', 'READY', 'SUBMITTED', 'FAILED') NOT NULL DEFAULT 'DRAFT',
    `summary` TEXT NULL,
    `comments` JSON NULL,
    `reviewedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `PullRequestReview_repositoryId_createdAt_idx`(`repositoryId`, `createdAt`),
    UNIQUE INDEX `PullRequestReview_repositoryId_prNumber_headSha_key`(`repositoryId`, `prNumber`, `headSha`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `AuthAccount` ADD CONSTRAINT `AuthAccount_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Session` ADD CONSTRAINT `Session_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `GithubInstallation` ADD CONSTRAINT `GithubInstallation_installedByUserId_fkey` FOREIGN KEY (`installedByUserId`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Repository` ADD CONSTRAINT `Repository_installationId_fkey` FOREIGN KEY (`installationId`) REFERENCES `GithubInstallation`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `RepositoryGrant` ADD CONSTRAINT `RepositoryGrant_repositoryId_fkey` FOREIGN KEY (`repositoryId`) REFERENCES `Repository`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `RepositoryGrant` ADD CONSTRAINT `RepositoryGrant_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `RepositorySnapshot` ADD CONSTRAINT `RepositorySnapshot_repositoryId_fkey` FOREIGN KEY (`repositoryId`) REFERENCES `Repository`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `RepositorySnapshot` ADD CONSTRAINT `RepositorySnapshot_createdByUserId_fkey` FOREIGN KEY (`createdByUserId`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `IndexedFile` ADD CONSTRAINT `IndexedFile_snapshotId_fkey` FOREIGN KEY (`snapshotId`) REFERENCES `RepositorySnapshot`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CodeSymbol` ADD CONSTRAINT `CodeSymbol_snapshotId_fkey` FOREIGN KEY (`snapshotId`) REFERENCES `RepositorySnapshot`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CodeSymbol` ADD CONSTRAINT `CodeSymbol_fileId_fkey` FOREIGN KEY (`fileId`) REFERENCES `IndexedFile`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DependencyEdge` ADD CONSTRAINT `DependencyEdge_snapshotId_fkey` FOREIGN KEY (`snapshotId`) REFERENCES `RepositorySnapshot`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ScanRun` ADD CONSTRAINT `ScanRun_repositoryId_fkey` FOREIGN KEY (`repositoryId`) REFERENCES `Repository`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ScanRun` ADD CONSTRAINT `ScanRun_snapshotId_fkey` FOREIGN KEY (`snapshotId`) REFERENCES `RepositorySnapshot`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `AnalyzerRun` ADD CONSTRAINT `AnalyzerRun_scanRunId_fkey` FOREIGN KEY (`scanRunId`) REFERENCES `ScanRun`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `AnalyzerRun` ADD CONSTRAINT `AnalyzerRun_snapshotId_fkey` FOREIGN KEY (`snapshotId`) REFERENCES `RepositorySnapshot`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Finding` ADD CONSTRAINT `Finding_repositoryId_fkey` FOREIGN KEY (`repositoryId`) REFERENCES `Repository`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Finding` ADD CONSTRAINT `Finding_snapshotId_fkey` FOREIGN KEY (`snapshotId`) REFERENCES `RepositorySnapshot`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Finding` ADD CONSTRAINT `Finding_scanRunId_fkey` FOREIGN KEY (`scanRunId`) REFERENCES `ScanRun`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Finding` ADD CONSTRAINT `Finding_analyzerRunId_fkey` FOREIGN KEY (`analyzerRunId`) REFERENCES `AnalyzerRun`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FindingEvidence` ADD CONSTRAINT `FindingEvidence_findingId_fkey` FOREIGN KEY (`findingId`) REFERENCES `Finding`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PatchProposal` ADD CONSTRAINT `PatchProposal_repositoryId_fkey` FOREIGN KEY (`repositoryId`) REFERENCES `Repository`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PatchProposal` ADD CONSTRAINT `PatchProposal_snapshotId_fkey` FOREIGN KEY (`snapshotId`) REFERENCES `RepositorySnapshot`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PatchProposal` ADD CONSTRAINT `PatchProposal_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PatchProposal` ADD CONSTRAINT `PatchProposal_findingId_fkey` FOREIGN KEY (`findingId`) REFERENCES `Finding`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PatchCheck` ADD CONSTRAINT `PatchCheck_patchId_fkey` FOREIGN KEY (`patchId`) REFERENCES `PatchProposal`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ChatSession` ADD CONSTRAINT `ChatSession_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ChatSession` ADD CONSTRAINT `ChatSession_repositoryId_fkey` FOREIGN KEY (`repositoryId`) REFERENCES `Repository`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ChatSession` ADD CONSTRAINT `ChatSession_snapshotId_fkey` FOREIGN KEY (`snapshotId`) REFERENCES `RepositorySnapshot`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ChatMessage` ADD CONSTRAINT `ChatMessage_chatSessionId_fkey` FOREIGN KEY (`chatSessionId`) REFERENCES `ChatSession`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DeveloperPattern` ADD CONSTRAINT `DeveloperPattern_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `LearningTask` ADD CONSTRAINT `LearningTask_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `LearningTask` ADD CONSTRAINT `LearningTask_patternId_fkey` FOREIGN KEY (`patternId`) REFERENCES `DeveloperPattern`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `AIUsage` ADD CONSTRAINT `AIUsage_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `AIUsage` ADD CONSTRAINT `AIUsage_repositoryId_fkey` FOREIGN KEY (`repositoryId`) REFERENCES `Repository`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `AiConsent` ADD CONSTRAINT `AiConsent_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DataDeletionRecord` ADD CONSTRAINT `DataDeletionRecord_actorUserId_fkey` FOREIGN KEY (`actorUserId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DataDeletionRecord` ADD CONSTRAINT `DataDeletionRecord_repositoryId_fkey` FOREIGN KEY (`repositoryId`) REFERENCES `Repository`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DataDeletionRecord` ADD CONSTRAINT `DataDeletionRecord_installationId_fkey` FOREIGN KEY (`installationId`) REFERENCES `GithubInstallation`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PullRequestReview` ADD CONSTRAINT `PullRequestReview_repositoryId_fkey` FOREIGN KEY (`repositoryId`) REFERENCES `Repository`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PullRequestReview` ADD CONSTRAINT `PullRequestReview_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
