-- Garantias de integridade ao nível da base de dados (complementam o código):
-- 1) Saldos em cache nunca negativos; reservas e montantes positivos.
ALTER TABLE `wallets` ADD CONSTRAINT `chk_wallet_available_nonneg` CHECK (`cached_available_minor` >= 0);
ALTER TABLE `wallets` ADD CONSTRAINT `chk_wallet_reserved_nonneg` CHECK (`cached_reserved_minor` >= 0);
ALTER TABLE `reservations` ADD CONSTRAINT `chk_reservation_amount_pos` CHECK (`amount_minor` > 0);
ALTER TABLE `reservations` ADD CONSTRAINT `chk_reservation_consumed_bounds` CHECK (`consumed_minor` >= 0 AND `released_minor` >= 0 AND `consumed_minor` + `released_minor` <= `amount_minor`);
ALTER TABLE `payment_intents` ADD CONSTRAINT `chk_payment_amount_pos` CHECK (`amount_minor` > 0);
ALTER TABLE `ledger_lines` ADD CONSTRAINT `chk_ledger_line_nonzero` CHECK (`amount_minor` <> 0);

-- 2) Ledger e auditoria imutáveis: UPDATE/DELETE bloqueados por trigger.
CREATE TRIGGER `trg_ledger_entries_no_update` BEFORE UPDATE ON `ledger_entries` FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ledger_entries is immutable';
CREATE TRIGGER `trg_ledger_entries_no_delete` BEFORE DELETE ON `ledger_entries` FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ledger_entries is immutable';
CREATE TRIGGER `trg_ledger_lines_no_update` BEFORE UPDATE ON `ledger_lines` FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ledger_lines is immutable';
CREATE TRIGGER `trg_ledger_lines_no_delete` BEFORE DELETE ON `ledger_lines` FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ledger_lines is immutable';
CREATE TRIGGER `trg_audit_logs_no_update` BEFORE UPDATE ON `audit_logs` FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'audit_logs is immutable';
CREATE TRIGGER `trg_audit_logs_no_delete` BEFORE DELETE ON `audit_logs` FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'audit_logs is immutable';
