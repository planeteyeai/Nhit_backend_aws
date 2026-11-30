-- Least-privilege MySQL accounts for the BMS API (RECOMMENDATION — review, then run manually
-- with the RDS master account. Nothing in the application executes this file.)
--
-- Today the API connects as the RDS master user ("admin"). Replace it with `bms_app` below,
-- store its password in AWS Secrets Manager (nhit-backend-env → MYSQL_USER / MYSQL_PASSWORD),
-- force a new ECS deployment, verify, then stop using the master account for the application.
--
-- Replace <DB_NAME> (the value of MYSQL_DATABASE), <VPC_CIDR_PATTERN> (e.g. '10.0.%' — the
-- ECS task subnets) and the passwords (generate 32+ random characters each).

-- 1) Application account: data access only, reachable only from inside the VPC.
CREATE USER IF NOT EXISTS 'bms_app'@'<VPC_CIDR_PATTERN>' IDENTIFIED BY '<GENERATE_A_LONG_RANDOM_PASSWORD>'
  REQUIRE SSL;
GRANT SELECT, INSERT, UPDATE, DELETE ON `<DB_NAME>`.* TO 'bms_app'@'<VPC_CIDR_PATTERN>';

-- The current code still self-heals its schema at runtime (CREATE TABLE IF NOT EXISTS,
-- ALTER TABLE ... ADD COLUMN in ensure*() helpers). Until those steps are moved into
-- db/migrations and run by the migrator account below, the app also needs:
GRANT CREATE, ALTER, INDEX ON `<DB_NAME>`.* TO 'bms_app'@'<VPC_CIDR_PATTERN>';
-- Never grant: DROP, GRANT OPTION, FILE, PROCESS, SUPER, SHUTDOWN, CREATE USER, ALL PRIVILEGES.

-- 2) Migration account: used only by an operator / CI job when applying db/migrations/*.sql.
CREATE USER IF NOT EXISTS 'bms_migrator'@'<VPC_CIDR_PATTERN>' IDENTIFIED BY '<ANOTHER_LONG_RANDOM_PASSWORD>'
  REQUIRE SSL;
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, DROP, REFERENCES
  ON `<DB_NAME>`.* TO 'bms_migrator'@'<VPC_CIDR_PATTERN>';

-- 3) Once runtime DDL is moved into migrations, tighten the app account:
-- REVOKE CREATE, ALTER, INDEX ON `<DB_NAME>`.* FROM 'bms_app'@'<VPC_CIDR_PATTERN>';

-- Verify:
-- SHOW GRANTS FOR 'bms_app'@'<VPC_CIDR_PATTERN>';
