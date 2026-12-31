-- Gia đình nhỏ V1 — Postgres schema (idempotent: safe to re-run)
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  avatar TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS families (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  avatar TEXT NOT NULL DEFAULT '🏡',
  invite_code TEXT NOT NULL UNIQUE,
  created_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS memberships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner','adult','child')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('pending','active')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (family_id, user_id)
);

-- kind='shared': one per family (owner_id NULL). kind='private': one per member.
-- initial_balance is recorded separately and never counted as monthly income.
CREATE TABLE IF NOT EXISTS wallets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  owner_id UUID REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('shared','shared_personal','private')),
  name TEXT NOT NULL,
  initial_balance BIGINT NOT NULL DEFAULT 0 CHECK (initial_balance >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS wallets_one_shared_per_family
  ON wallets (family_id) WHERE kind = 'shared';
CREATE UNIQUE INDEX IF NOT EXISTS wallets_one_private_per_member
  ON wallets (family_id, owner_id) WHERE kind = 'private';
CREATE UNIQUE INDEX IF NOT EXISTS wallets_one_shared_personal_per_member
  ON wallets (family_id, owner_id) WHERE kind = 'shared_personal';

-- scope = purpose (family/personal), source_wallet_id = where money moves.
-- income: source_wallet_id is the receiving wallet.
-- transfer: source -> dest. Amounts are integer VND.
CREATE TABLE IF NOT EXISTS transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  actor_id UUID NOT NULL REFERENCES users(id),
  type TEXT NOT NULL CHECK (type IN ('income','expense','transfer')),
  scope TEXT NOT NULL CHECK (scope IN ('family','personal')),
  amount BIGINT NOT NULL CHECK (amount > 0),
  category TEXT NOT NULL DEFAULT '',
  source_wallet_id UUID NOT NULL REFERENCES wallets(id),
  dest_wallet_id UUID REFERENCES wallets(id),
  note TEXT NOT NULL DEFAULT '',
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  receipt_mime TEXT,
  receipt_data TEXT, -- base64, capped ~2MB by API validation
  client_request_id TEXT,
  deleted_at TIMESTAMPTZ,
  deleted_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS transactions_idempotent
  ON transactions (actor_id, client_request_id) WHERE client_request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS transactions_family_date ON transactions (family_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS goals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  owner_id UUID REFERENCES users(id), -- set for personal goals
  scope TEXT NOT NULL CHECK (scope IN ('family','personal')),
  name TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT '🐷',
  target_amount BIGINT NOT NULL CHECK (target_amount > 0),
  deadline DATE,
  created_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- kind='contribute': source wallet -> goal. kind='withdraw': goal -> source wallet.
-- Undo sets undone_at; derived balances then restore the exact amount.
CREATE TABLE IF NOT EXISTS contributions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  goal_id UUID NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
  family_id UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  actor_id UUID NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN ('contribute','withdraw')),
  amount BIGINT NOT NULL CHECK (amount > 0),
  source_wallet_id UUID NOT NULL REFERENCES wallets(id),
  note TEXT NOT NULL DEFAULT '',
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  undone_at TIMESTAMPTZ,
  undone_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS contributions_goal ON contributions (goal_id, occurred_at DESC);

-- Debts mirror goals: scope family (shared) or personal (owner_id set).
-- Paid-so-far / remaining are derived from debt_repayments, never stored.
CREATE TABLE IF NOT EXISTS debts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  owner_id UUID REFERENCES users(id), -- set for personal debts
  scope TEXT NOT NULL CHECK (scope IN ('family','personal')),
  creditor TEXT NOT NULL,
  total_amount BIGINT NOT NULL CHECK (total_amount > 0),
  loan_date DATE,
  due_date DATE,
  note TEXT NOT NULL DEFAULT '',
  created_by UUID NOT NULL REFERENCES users(id),
  deleted_at TIMESTAMPTZ,
  deleted_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS debts_family ON debts (family_id, created_at);

-- Each repayment also creates an expense transaction (category '💳 Trả nợ')
-- so the chosen wallet is deducted and reports stay consistent.
-- Undo sets undone_at and soft-deletes that transaction.
CREATE TABLE IF NOT EXISTS debt_repayments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  debt_id UUID NOT NULL REFERENCES debts(id) ON DELETE CASCADE,
  family_id UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  actor_id UUID NOT NULL REFERENCES users(id),
  amount BIGINT NOT NULL CHECK (amount > 0),
  source_wallet_id UUID NOT NULL REFERENCES wallets(id),
  transaction_id UUID REFERENCES transactions(id),
  note TEXT NOT NULL DEFAULT '',
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  client_request_id TEXT,
  undone_at TIMESTAMPTZ,
  undone_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS debt_repayments_debt ON debt_repayments (debt_id, occurred_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS debt_repayments_idempotent
  ON debt_repayments (actor_id, client_request_id) WHERE client_request_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  actor_id UUID NOT NULL REFERENCES users(id),
  entity TEXT NOT NULL,        -- transaction | contribution | goal | debt | repayment | member | family
  entity_id UUID,
  action TEXT NOT NULL,        -- create | update | delete | undo | join | confirm | role | remove
  scope TEXT NOT NULL DEFAULT 'family',
  detail TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_family_date ON audit_log (family_id, created_at DESC);

CREATE TABLE IF NOT EXISTS password_resets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
