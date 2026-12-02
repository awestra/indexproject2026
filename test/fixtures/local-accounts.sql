-- Minimal account schema for an isolated local test database.
CREATE SCHEMA srca;
CREATE TABLE srca.users (
  user_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  first_name text NOT NULL,
  last_name text NOT NULL,
  email text NOT NULL UNIQUE,
  password_hash text,
  authentication_provider_account_reference text,
  access_role text NOT NULL,
  account_active boolean NOT NULL,
  user_type text NOT NULL
);
INSERT INTO srca.users (first_name, last_name, email, access_role, account_active, user_type)
VALUES ('System', 'Account', 'system@srca.invalid', 'Admin', false, 'SRCA Staff');
