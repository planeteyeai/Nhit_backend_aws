-- Add DB user_role ENUM value "Field Inspector" (same permissions as Site Engineer).
-- Appended at the end so existing ENUM indexes do not change.

ALTER TABLE users
  MODIFY COLUMN `user_role` ENUM(
    'Site Engineer',
    'BMC',
    'Sales',
    'Purchase',
    'QC',
    'Logistics',
    'Accounts',
    'Stores',
    'Super Admin',
    'Field Inspector'
  ) NOT NULL;
