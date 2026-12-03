-- FIN-3: política de devoluções configurável e liquidação final idempotente por reserva.
-- AlterTable
ALTER TABLE `reservations` ADD COLUMN `refund_policy` JSON NULL,
    ADD COLUMN `refunded_minor` BIGINT NOT NULL DEFAULT 0;
-- CreateTable
CREATE TABLE `campaign_settlements` (
    `id` VARCHAR(191) NOT NULL,
    `organization_id` VARCHAR(191) NOT NULL,
    `campaign_id` VARCHAR(191) NOT NULL,
    `reservation_id` VARCHAR(191) NOT NULL,
    `terminal` VARCHAR(20) NOT NULL,
    `technical_failure` BOOLEAN NOT NULL DEFAULT false,
    `requires_external_reconciliation` BOOLEAN NOT NULL,
    `status` VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    `settle_after` DATETIME(3) NOT NULL,
    `settlement_case` VARCHAR(40) NULL,
    `treatment` VARCHAR(20) NULL,
    `policy` JSON NULL,
    `platform_spend_minor` BIGINT NULL,
    `platform_currency` VARCHAR(3) NULL,
    `reconciled_spend_minor` BIGINT NULL,
    `spend_reconciled_at` DATETIME(3) NULL,
    `media_charge_minor` BIGINT NULL,
    `fee_charge_minor` BIGINT NULL,
    `tax_charge_minor` BIGINT NULL,
    `refund_minor` BIGINT NULL,
    `overspend_minor` BIGINT NULL,
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `last_error` VARCHAR(2000) NULL,
    `requested_by_id` VARCHAR(191) NULL,
    `reason` VARCHAR(500) NULL,
    `settled_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    UNIQUE INDEX `campaign_settlements_reservation_id_key`(`reservation_id`),
    INDEX `campaign_settlements_status_settle_after_idx`(`status`, `settle_after`),
    INDEX `campaign_settlements_campaign_id_idx`(`campaign_id`),
    INDEX `campaign_settlements_organization_id_created_at_idx`(`organization_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Garantias na base de dados: a devolução nunca excede o consumido; montantes da liquidação nunca negativos.
ALTER TABLE `reservations` ADD CONSTRAINT `chk_reservation_refunded_bounds` CHECK (`refunded_minor` >= 0 AND `refunded_minor` <= `consumed_minor`);
ALTER TABLE `campaign_settlements` ADD CONSTRAINT `chk_settlement_amounts_nonneg` CHECK (
  COALESCE(`media_charge_minor`, 0) >= 0 AND COALESCE(`fee_charge_minor`, 0) >= 0 AND COALESCE(`tax_charge_minor`, 0) >= 0
  AND COALESCE(`refund_minor`, 0) >= 0 AND COALESCE(`overspend_minor`, 0) >= 0 AND COALESCE(`reconciled_spend_minor`, 0) >= 0);
