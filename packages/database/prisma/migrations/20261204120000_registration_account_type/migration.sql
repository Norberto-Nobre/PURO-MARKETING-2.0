-- Registo: tipo de conta (Individual/Empresa) e telemóvel normalizado. Aditiva, sem perda de dados.
-- AlterTable
ALTER TABLE `organizations` ADD COLUMN `account_type` VARCHAR(20) NOT NULL DEFAULT 'COMPANY';

-- AlterTable
ALTER TABLE `users` ADD COLUMN `phone` VARCHAR(20) NULL;

