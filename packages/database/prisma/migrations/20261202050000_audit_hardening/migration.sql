-- Auditoria (2026-12-02): anti-replay TOTP, reverificação MFA, unicidade de referências REF e índices de consulta.
-- DropIndex
DROP INDEX `notifications_organization_id_created_at_idx` ON `notifications`;

-- AlterTable
ALTER TABLE `sessions` ADD COLUMN `mfa_verified_at` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `users` ADD COLUMN `mfa_last_step` BIGINT NULL;

-- CreateIndex
CREATE INDEX `campaigns_organization_id_deleted_at_updated_at_idx` ON `campaigns`(`organization_id`, `deleted_at`, `updated_at`);

-- CreateIndex
CREATE INDEX `notifications_organization_id_audience_created_at_idx` ON `notifications`(`organization_id`, `audience`, `created_at`);

-- CreateIndex
CREATE INDEX `notifications_email_status_created_at_idx` ON `notifications`(`email_status`, `created_at`);

-- CreateIndex
CREATE INDEX `payment_intents_campaign_id_idx` ON `payment_intents`(`campaign_id`);

-- CreateIndex
CREATE UNIQUE INDEX `payment_intents_provider_reference_number_key` ON `payment_intents`(`provider`, `reference_number`);

