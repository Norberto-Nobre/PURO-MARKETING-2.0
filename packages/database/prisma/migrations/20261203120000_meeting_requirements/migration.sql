-- AlterTable
ALTER TABLE `business_profiles` ADD COLUMN `business_association_id` VARCHAR(191) NULL;

-- CreateTable
CREATE TABLE `business_associations` (
    `id` VARCHAR(191) NOT NULL,
    `label` VARCHAR(160) NOT NULL,
    `normalized` VARCHAR(160) NOT NULL,
    `template_slug` VARCHAR(80) NULL,
    `status` VARCHAR(20) NOT NULL,
    `confidence` VARCHAR(10) NOT NULL,
    `score` INTEGER NOT NULL DEFAULT 0,
    `usage_count` INTEGER NOT NULL DEFAULT 1,
    `created_by_org_id` VARCHAR(191) NULL,
    `reviewed_by_id` VARCHAR(191) NULL,
    `reviewed_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `business_associations_normalized_key`(`normalized`),
    INDEX `business_associations_status_idx`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `business_association_events` (
    `id` VARCHAR(191) NOT NULL,
    `association_id` VARCHAR(191) NOT NULL,
    `event` VARCHAR(20) NOT NULL,
    `from_slug` VARCHAR(80) NULL,
    `to_slug` VARCHAR(80) NULL,
    `actor_type` VARCHAR(20) NOT NULL,
    `actor_id` VARCHAR(191) NULL,
    `organization_id` VARCHAR(191) NULL,
    `reason` VARCHAR(500) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `business_association_events_association_id_created_at_idx`(`association_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `onboarding_progress` (
    `id` VARCHAR(191) NOT NULL,
    `user_id` VARCHAR(191) NOT NULL,
    `organization_id` VARCHAR(191) NOT NULL,
    `current_step` VARCHAR(20) NULL,
    `completed_steps` JSON NOT NULL,
    `dismissed_at` DATETIME(3) NULL,
    `completed_at` DATETIME(3) NULL,
    `restart_count` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `onboarding_progress_user_id_organization_id_key`(`user_id`, `organization_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `business_association_events` ADD CONSTRAINT `business_association_events_association_id_fkey` FOREIGN KEY (`association_id`) REFERENCES `business_associations`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;


-- Integridade: estados e eventos válidos; histórico de associações imutável (só INSERT).
ALTER TABLE `business_associations` ADD CONSTRAINT `chk_business_associations_status`
  CHECK (`status` IN ('AUTO_ASSOCIATED', 'PENDING_REVIEW', 'CONFIRMED', 'REJECTED'));
ALTER TABLE `business_associations` ADD CONSTRAINT `chk_business_associations_usage` CHECK (`usage_count` >= 0);
ALTER TABLE `business_association_events` ADD CONSTRAINT `chk_business_association_events_event`
  CHECK (`event` IN ('CREATED', 'REUSED', 'CONFIRMED', 'REASSIGNED', 'REJECTED'));

CREATE TRIGGER `trg_business_association_events_no_update` BEFORE UPDATE ON `business_association_events`
FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'business_association_events é imutável';

CREATE TRIGGER `trg_business_association_events_no_delete` BEFORE DELETE ON `business_association_events`
FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'business_association_events é imutável';
