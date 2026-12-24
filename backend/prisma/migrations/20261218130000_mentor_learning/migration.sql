ALTER TABLE `User` ADD COLUMN `learningOptIn` BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE `LearningTask` ADD COLUMN `taskKey` VARCHAR(191) NULL;
CREATE UNIQUE INDEX `LearningTask_userId_taskKey_key` ON `LearningTask`(`userId`, `taskKey`);

CREATE TABLE `MentorSession` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `repositoryId` VARCHAR(191) NULL,
    `topic` VARCHAR(191) NOT NULL,
    `level` VARCHAR(191) NOT NULL DEFAULT 'beginner',
    `title` VARCHAR(191) NULL,
    `status` ENUM('ACTIVE', 'ARCHIVED') NOT NULL DEFAULT 'ACTIVE',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `archivedAt` DATETIME(3) NULL,

    INDEX `MentorSession_userId_status_updatedAt_idx`(`userId`, `status`, `updatedAt`),
    INDEX `MentorSession_repositoryId_idx`(`repositoryId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `MentorMessage` (
    `id` VARCHAR(191) NOT NULL,
    `sessionId` VARCHAR(191) NOT NULL,
    `role` VARCHAR(191) NOT NULL,
    `content` LONGTEXT NOT NULL,
    `citations` JSON NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `MentorMessage_sessionId_createdAt_idx`(`sessionId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `MentorSession` ADD CONSTRAINT `MentorSession_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `MentorSession` ADD CONSTRAINT `MentorSession_repositoryId_fkey` FOREIGN KEY (`repositoryId`) REFERENCES `Repository`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `MentorMessage` ADD CONSTRAINT `MentorMessage_sessionId_fkey` FOREIGN KEY (`sessionId`) REFERENCES `MentorSession`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
