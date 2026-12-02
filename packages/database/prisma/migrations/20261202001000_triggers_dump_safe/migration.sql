-- Recria os triggers de imutabilidade com corpo BEGIN…END: o formato de instrução única guardava o ';' final
-- no corpo, o que tornava os dumps do mysqldump impossíveis de restaurar. Comportamento idêntico.
DROP TRIGGER IF EXISTS `trg_ledger_entries_no_update`;
CREATE TRIGGER `trg_ledger_entries_no_update` BEFORE UPDATE ON `ledger_entries` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ledger_entries is immutable'; END;
DROP TRIGGER IF EXISTS `trg_ledger_entries_no_delete`;
CREATE TRIGGER `trg_ledger_entries_no_delete` BEFORE DELETE ON `ledger_entries` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ledger_entries is immutable'; END;
DROP TRIGGER IF EXISTS `trg_ledger_lines_no_update`;
CREATE TRIGGER `trg_ledger_lines_no_update` BEFORE UPDATE ON `ledger_lines` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ledger_lines is immutable'; END;
DROP TRIGGER IF EXISTS `trg_ledger_lines_no_delete`;
CREATE TRIGGER `trg_ledger_lines_no_delete` BEFORE DELETE ON `ledger_lines` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ledger_lines is immutable'; END;
DROP TRIGGER IF EXISTS `trg_audit_logs_no_update`;
CREATE TRIGGER `trg_audit_logs_no_update` BEFORE UPDATE ON `audit_logs` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'audit_logs is immutable'; END;
DROP TRIGGER IF EXISTS `trg_audit_logs_no_delete`;
CREATE TRIGGER `trg_audit_logs_no_delete` BEFORE DELETE ON `audit_logs` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'audit_logs is immutable'; END;
