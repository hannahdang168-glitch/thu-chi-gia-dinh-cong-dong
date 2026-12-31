import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { query, withTx } from './db.js';
import {
  validateTransactionInput, validateGoalInput, validateContributionInput,
  validateDebtInput, validateRepaymentInput,
  computeWalletBalance, computeGoalSaved, computeDebtPaid, computeDebtRemaining,
  repaymentError, fmtVND,
  canViewWallet, canUseWallet, canViewTransaction, editPermission,
  canDeleteTransaction, canCreateGoal, canManageGoal, canViewGoal,
  canCreateDebt, canManageDebt, canViewDebt, isOwner,
  normalizeInviteCode, registrationDecision,
  RECEIPT_MAX_BYTES,
} from './core.js';

export class HttpError extends Error {
  constructor(status, message, errors) { super(message); this.status = status; this.errors = errors; }
}
export const json = (data, status = 200, cookie) => {
  const res = NextResponse.json(data, { status });
  res.headers.set('Cache-Control', 'no-store, max-age=0');
  if (cookie) res.headers.set('Set-Cookie', cookie);
  return res;
};
export const fail = (e) => {
  if (e instanceof HttpError) return json({ error: e.message, errors: e.errors }, e.status);
  console.error(e);
  return json({ error: 'Có lỗi xảy ra: ' + (e.message || 'không rõ') }, 500);
};

// ---------- Auth: scrypt password hash + HMAC-signed session cookie ----------
export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${hash}`;
}
export function verifyPassword(password, stored) {
  const [, salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  const candidate = crypto.scryptSync(password, salt, 64);
  return crypto.timingSafeEqual(candidate, Buffer.from(hash, 'hex'));
}
function sessionSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  if (process.env.NODE_ENV === 'production') throw new Error('SESSION_SECRET chưa được cấu hình');
  return 'dev-only-secret-change-me';
}
const sign = (payload) =>
  crypto.createHmac('sha256', sessionSecret()).update(payload).digest('base64url');
export function sessionCookie(userId) {
  // Keep people signed in on their own phone. /api/state renews this cookie
  // whenever the app is opened, so active users are not signed out.
  const payload = `${userId}.${Date.now() + 365 * 24 * 3600 * 1000}`;
  const token = `${Buffer.from(payload).toString('base64url')}.${sign(payload)}`;
  return `gdn_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${365 * 24 * 3600}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`;
}
export const clearCookie = 'gdn_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0';
export async function currentUser(req) {
  const raw = req.headers.get('cookie') || '';
  const match = raw.match(/gdn_session=([^;]+)/);
  if (!match) return null;
  const [b64, sig] = match[1].split('.');
  if (!b64 || !sig) return null;
  const payload = Buffer.from(b64, 'base64url').toString();
  const expected = sign(payload);
  if (sig.length !== expected.length ||
      !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  const [userId, exp] = payload.split('.');
  if (!userId || Number(exp) < Date.now()) return null;
  const { rows } = await query('SELECT id,email,display_name,avatar FROM users WHERE id=$1', [userId]);
  return rows[0] || null;
}
async function requireUser(req) {
  const user = await currentUser(req);
  if (!user) throw new HttpError(401, 'Vui lòng đăng nhập');
  return user;
}
async function membershipsOf(userId) {
  const { rows } = await query(
    `SELECT m.*, f.name AS family_name, f.avatar AS family_avatar, f.invite_code
     FROM memberships m JOIN families f ON f.id=m.family_id WHERE m.user_id=$1
     ORDER BY m.created_at`, [userId]);
  return rows;
}
async function membershipOf(userId, familyId) {
  const memberships = await membershipsOf(userId);
  return memberships.find((m) => m.family_id === familyId) ||
    memberships.find((m) => m.status === 'active') || memberships[0] || null;
}
const selectedFamilyId = (req) => req.headers.get('x-family-id') || undefined;
async function requireMember(req) {
  const user = await requireUser(req);
  const m = await membershipOf(user.id, selectedFamilyId(req));
  if (!m) throw new HttpError(403, 'Bạn chưa tham gia ngôi nhà nào');
  if (m.status !== 'active') throw new HttpError(403, 'Đang chờ chủ nhà xác nhận vai trò');
  return { user, membership: m, actor: { userId: user.id, role: m.role }, familyId: m.family_id };
}
const newInviteCode = () => {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = 'TV-';
  for (let i = 0; i < 8; i++) code += alphabet[crypto.randomInt(alphabet.length)];
  return code;
};
async function createWorkspace(client, user, name, avatar = '🏡', sharedInitial = 0, privateInitial = 0) {
  let family;
  for (let i = 0; i < 10 && !family; i++) {
    try {
      const { rows } = await client.query(
        'INSERT INTO families (name,avatar,invite_code,created_by) VALUES ($1,$2,$3,$4) RETURNING *',
        [name, avatar, newInviteCode(), user.id]);
      family = rows[0];
    } catch (e) { if (e.code !== '23505') throw e; }
  }
  if (!family) throw new Error('Không tạo được mã mời duy nhất');
  await client.query('INSERT INTO memberships (family_id,user_id,role,status) VALUES ($1,$2,$3,$4)',
    [family.id, user.id, 'owner', 'active']);
  await client.query('INSERT INTO wallets (family_id,kind,name,initial_balance) VALUES ($1,$2,$3,$4)',
    [family.id, 'shared', 'Ví chung', sharedInitial]);
  await client.query('INSERT INTO wallets (family_id,owner_id,kind,name,initial_balance) VALUES ($1,$2,$3,$4,$5)',
    [family.id, user.id, 'shared_personal', 'Ví chung của tôi', 0]);
  await client.query('INSERT INTO wallets (family_id,owner_id,kind,name,initial_balance) VALUES ($1,$2,$3,$4,$5)',
    [family.id, user.id, 'private', 'Ví riêng tiết kiệm', privateInitial]);
  return family;
}
async function ensurePersonalWorkspace(user) {
  // Invite-only: never auto-create a family on login/state. A user with no
  // membership (e.g. removed by the owner) must join again by invite code.
  return membershipsOf(user.id);
}
const audit = (client, familyId, actorId, entity, entityId, action, scope, detail) =>
  client.query(
    'INSERT INTO audit_log (family_id,actor_id,entity,entity_id,action,scope,detail) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [familyId, actorId, entity, entityId, action, scope, detail]);

// ---------- Auth endpoints ----------
// Basic abuse guard: in-memory per-IP rate limit (per serverless instance).
const rlBuckets = new Map();
export function rateLimit(key, max, windowMs) {
  const now = Date.now();
  const arr = (rlBuckets.get(key) || []).filter((ts) => now - ts < windowMs);
  if (arr.length >= max) throw new HttpError(429, 'Thử quá nhiều lần, vui lòng chờ vài phút rồi thử lại.');
  arr.push(now); rlBuckets.set(key, arr);
}
export const clientIp = (req) =>
  (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';
// Self-service account deletion: removes own households and own records.
export async function deleteMyAccount(req, body) {
  const user = await requireUser(req);
  const { rows } = await query('SELECT password_hash FROM users WHERE id=$1', [user.id]);
  if (!rows[0] || !verifyPassword(String(body.password || ''), rows[0].password_hash))
    throw new HttpError(401, 'Mật khẩu không đúng');
  await withTx(async (c) => {
    await c.query('DELETE FROM families WHERE created_by=$1', [user.id]);
    await c.query('DELETE FROM debt_repayments WHERE actor_id=$1', [user.id]);
    await c.query('DELETE FROM debts WHERE created_by=$1 OR owner_id=$1', [user.id]);
    await c.query('DELETE FROM contributions WHERE actor_id=$1', [user.id]);
    await c.query('DELETE FROM transactions WHERE actor_id=$1', [user.id]);
    await c.query('DELETE FROM goals WHERE created_by=$1 OR owner_id=$1', [user.id]);
    await c.query('DELETE FROM audit_log WHERE actor_id=$1', [user.id]);
    await c.query('DELETE FROM users WHERE id=$1', [user.id]);
  });
  return { ok: true };
}
export async function register(body) {
  rateLimit('register:' + (body._ip || 'unknown'), 10, 3600_000);
  const email = String(body.email || '').trim().toLowerCase();
  const { password, displayName } = body;
  const errors = {};
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = 'Email không hợp lệ';
  if (!password || password.length < 8) errors.password = 'Mật khẩu cần ít nhất 8 ký tự';
  if (!displayName?.trim()) errors.displayName = 'Vui lòng nhập tên hiển thị';
  if (Object.keys(errors).length) throw new HttpError(400, 'Thông tin chưa hợp lệ', errors);
  const exists = await query('SELECT id FROM users WHERE email=$1', [email]);
  if (exists.rows.length) throw new HttpError(400, 'Email đã được sử dụng', { email: 'Email đã được sử dụng' });
  const inviteCode = normalizeInviteCode(body.inviteCode);
  return withTx(async (c) => {
    // Serialize registrations so two concurrent first sign-ups cannot both
    // take the bootstrap path.
    await c.query('SELECT pg_advisory_xact_lock(20261216)');
    // Community gift version: open registration. With a valid invite code
    // the account joins that household (pending owner approval); without
    // one it creates its own household as owner. Data stays isolated.
    const decision = { mode: inviteCode ? 'invite' : 'own' };
    let family = null;
    if (decision.mode === 'invite') {
      const { rows } = await c.query('SELECT * FROM families WHERE invite_code=$1', [inviteCode]);
      family = rows[0];
      if (!family)
        throw new HttpError(400, 'Mã mời không đúng hoặc đã hết hạn', { inviteCode: 'Mã mời không đúng hoặc đã hết hạn' });
    }
    const { rows } = await c.query(
      'INSERT INTO users (email,password_hash,display_name,avatar) VALUES ($1,$2,$3,$4) RETURNING id,email,display_name,avatar',
      [email, hashPassword(password), displayName.trim(), body.avatar || '']);
    const user = rows[0];
    if (decision.mode === 'own') {
      await createWorkspace(c, user, `Gia đình của ${user.display_name}`);
    } else {
      // Invited account joins the inviting family, pending owner approval;
      // no family of their own is created.
      await c.query('INSERT INTO memberships (family_id,user_id,role,status) VALUES ($1,$2,$3,$4)',
        [family.id, user.id, 'child', 'pending']);
      await c.query('INSERT INTO wallets (family_id,owner_id,kind,name,initial_balance) VALUES ($1,$2,$3,$4,$5)',
        [family.id, user.id, 'private', 'Ví riêng tiết kiệm', 0]);
      await audit(c, family.id, user.id, 'member', user.id, 'join', 'family', `${user.display_name} đăng ký bằng mã mời, xin tham gia`);
    }
    return user;
  });
}
export async function login(body) {
  rateLimit('login:' + (body._ip || 'unknown'), 30, 900_000);
  const email = String(body.email || '').trim().toLowerCase();
  const { rows } = await query('SELECT * FROM users WHERE email=$1', [email]);
  const user = rows[0];
  if (!user || !verifyPassword(String(body.password || ''), user.password_hash))
    throw new HttpError(401, 'Email hoặc mật khẩu không đúng');
  const safeUser = { id: user.id, email: user.email, display_name: user.display_name, avatar: user.avatar };
  await ensurePersonalWorkspace(safeUser);
  return safeUser;
}
// Forgot password: creates a hashed, expiring token and sends the reset link
// through Brevo's transactional email API when BREVO_API_KEY and EMAIL_FROM
// (a sender verified in Brevo) are configured. We never fake-send: without
// that configuration no email goes out. The API always returns the same
// generic message to avoid account enumeration.
async function sendPasswordResetEmail(email, token) {
  const apiKey = process.env.BREVO_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!apiKey || !from) {
    console.error('Password reset email not sent: BREVO_API_KEY/EMAIL_FROM not configured');
    return false;
  }
  const appUrl = (process.env.APP_URL || 'https://thu-chi-gia-dinh.vercel.app').replace(/\/$/, '');
  const resetUrl = `${appUrl}/?reset=${encodeURIComponent(token)}`;
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      sender: { name: 'Thu Chi Gia Đình', email: from },
      to: [{ email }],
      subject: 'Đặt lại mật khẩu Thu Chi Gia Đình',
      textContent: `Chào bạn,\n\nBạn vừa yêu cầu đặt lại mật khẩu Thu Chi Gia Đình. Mở liên kết sau trong vòng 1 giờ để đặt mật khẩu mới:\n${resetUrl}\n\nNếu bạn không yêu cầu, hãy bỏ qua email này.`,
      htmlContent: `<p>Chào bạn,</p><p>Bạn vừa yêu cầu đặt lại mật khẩu <strong>Thu Chi Gia Đình</strong>.</p><p><a href="${resetUrl}">Bấm vào đây để đặt mật khẩu mới</a> (liên kết có hiệu lực trong 1 giờ).</p><p>Nếu bạn không yêu cầu, hãy bỏ qua email này.</p>`,
    }),
  });
  if (!res.ok) {
    console.error('Password reset email failed with Brevo status', res.status);
    return false;
  }
  return true;
}
export async function forgotPassword(body) {
  const email = String(body.email || '').trim().toLowerCase();
  const { rows } = await query('SELECT id FROM users WHERE email=$1', [email]);
  if (rows[0]) {
    const token = crypto.randomBytes(32).toString('base64url');
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    await query(
      'INSERT INTO password_resets (user_id,token_hash,expires_at) VALUES ($1,$2, now() + interval \'1 hour\')',
      [rows[0].id, tokenHash]);
    await sendPasswordResetEmail(email, token).catch((e) => {
      console.error('Password reset email error', e?.message || e);
    });
  }
  return { message: 'Nếu email tồn tại, hướng dẫn đặt lại mật khẩu sẽ được gửi tới email đó.' };
}
export async function resetPassword(body) {
  if (!body.password || body.password.length < 8)
    throw new HttpError(400, 'Mật khẩu cần ít nhất 8 ký tự', { password: 'Mật khẩu cần ít nhất 8 ký tự' });
  const tokenHash = crypto.createHash('sha256').update(String(body.token || '')).digest('hex');
  const { rows } = await query(
    'SELECT * FROM password_resets WHERE token_hash=$1 AND used_at IS NULL AND expires_at > now()', [tokenHash]);
  if (!rows[0]) throw new HttpError(400, 'Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn');
  await withTx(async (c) => {
    await c.query('UPDATE users SET password_hash=$1 WHERE id=$2', [hashPassword(body.password), rows[0].user_id]);
    await c.query('UPDATE password_resets SET used_at=now() WHERE id=$1', [rows[0].id]);
  });
  return { message: 'Đã đặt lại mật khẩu, vui lòng đăng nhập lại.' };
}
export async function changePassword(req, body) {
  const user = await requireUser(req);
  const password = String(body.password || '');
  const confirmPassword = String(body.confirmPassword || '');
  if (password.length < 8)
    throw new HttpError(400, 'Mật khẩu cần ít nhất 8 ký tự', { password: 'Mật khẩu cần ít nhất 8 ký tự' });
  if (password !== confirmPassword)
    throw new HttpError(400, 'Mật khẩu nhập lại chưa khớp', { confirmPassword: 'Mật khẩu nhập lại chưa khớp' });
  // The signed-in session is the proof of identity requested by the owner:
  // people can set a new password before changing phones without remembering
  // the old one.
  await query('UPDATE users SET password_hash=$1 WHERE id=$2', [hashPassword(password), user.id]);
  return { message: 'Đã cập nhật mật khẩu mới.' };
}

// ---------- Family create / join ----------
export async function createFamily(req, body) {
  const user = await requireUser(req);
  // Invite-only guard: only someone who is already an active owner may
  // create another family. A pending invitee cannot bypass approval by
  // creating a family of their own.
  const memberships = await membershipsOf(user.id);
  if (memberships.filter((m) => m.role === 'owner' && m.status === 'active').length >= 3)
    throw new HttpError(403, 'Mỗi tài khoản tạo tối đa 3 gia đình.');
  const name = String(body.name || '').trim();
  if (!name) throw new HttpError(400, 'Không được để trống tên gia đình', { name: 'Vui lòng nhập tên gia đình' });
  const sharedInitial = Number(body.sharedInitialBalance || 0);
  const privateInitial = Number(body.privateInitialBalance || 0);
  if (!Number.isInteger(sharedInitial) || sharedInitial < 0 || !Number.isInteger(privateInitial) || privateInitial < 0)
    throw new HttpError(400, 'Số dư ban đầu phải là số hợp lệ từ 0 trở lên');
  const family = await withTx((c) =>
    createWorkspace(c, user, name, body.avatar || '🏡', sharedInitial, privateInitial));
  return { family };
}
export async function cleanupDuplicateFamilies(req) {
  const user = await requireUser(req);
  // Keep the owned family with the most transactions (oldest on tie);
  // delete the user's other owned families that have no other members.
  const { rows } = await query(
    `SELECT f.id, f.created_at,
            (SELECT count(*)::int FROM transactions t WHERE t.family_id=f.id) AS tx_count,
            (SELECT count(*)::int FROM memberships m WHERE m.family_id=f.id) AS member_count
     FROM families f WHERE f.created_by=$1 ORDER BY tx_count DESC, f.created_at ASC`, [user.id]);
  if (rows.length <= 1) return { kept: rows[0]?.id || null, deleted: 0 };
  const [keep, ...rest] = rows;
  const deletable = rest.filter((r) => r.member_count <= 1).map((r) => r.id);
  if (deletable.length)
    await query('DELETE FROM families WHERE id = ANY($1::uuid[])', [deletable]);
  return { kept: keep.id, deleted: deletable.length };
}

export async function joinFamily(req, body) {
  const user = await requireUser(req);
  const code = String(body.inviteCode || '').trim().toUpperCase();
  if (!code) throw new HttpError(400, 'Vui lòng nhập mã tham gia', { inviteCode: 'Vui lòng nhập mã tham gia' });
  const { rows } = await query('SELECT * FROM families WHERE invite_code=$1', [code]);
  if (!rows[0]) throw new HttpError(400, 'Mã tham gia không đúng hoặc đã hết hạn', { inviteCode: 'Mã tham gia không đúng hoặc đã hết hạn' });
  const family = rows[0];
  const existing = await membershipsOf(user.id);
  if (existing.some((m) => m.family_id === family.id))
    throw new HttpError(400, 'Bạn đã tham gia khu vực này rồi');
  const privateInitial = Number(body.privateInitialBalance || 0);
  if (!Number.isInteger(privateInitial) || privateInitial < 0)
    throw new HttpError(400, 'Số dư ban đầu phải là số hợp lệ từ 0 trở lên');
  await withTx(async (c) => {
    // Default role while waiting: child, pending owner confirmation (brief §6).
    await c.query('INSERT INTO memberships (family_id,user_id,role,status) VALUES ($1,$2,$3,$4)',
      [family.id, user.id, 'child', 'pending']);
    await c.query('INSERT INTO wallets (family_id,owner_id,kind,name,initial_balance) VALUES ($1,$2,$3,$4,$5)',
      [family.id, user.id, 'private', 'Ví riêng tiết kiệm', privateInitial]);
    await audit(c, family.id, user.id, 'member', user.id, 'join', 'family', `${user.display_name} xin tham gia`);
  });
  return { family: { id: family.id, name: family.name }, status: 'pending' };
}
export async function updateFamily(req, body) {
  const { user, actor, familyId } = await requireMember(req);
  if (!isOwner(actor)) throw new HttpError(403, 'Chỉ chủ nhà mới quản lý được gia đình');
  const name = String(body.name || '').trim();
  if (!name) throw new HttpError(400, 'Không được để trống tên gia đình', { name: 'Vui lòng nhập tên gia đình' });
  await withTx(async (c) => {
    await c.query('UPDATE families SET name=$1, avatar=$2 WHERE id=$3', [name, body.avatar || '🏡', familyId]);
    await audit(c, familyId, user.id, 'family', familyId, 'update', 'family', `Đổi tên gia đình thành ${name}`);
  });
  return { ok: true };
}
export async function updateMember(req, memberUserId, body) {
  const { user, actor, familyId } = await requireMember(req);
  if (!isOwner(actor)) throw new HttpError(403, 'Chỉ chủ nhà mới thay đổi được vai trò');
  const role = body.role;
  if (!['owner', 'adult', 'child'].includes(role)) throw new HttpError(400, 'Vai trò không hợp lệ');
  if (memberUserId === user.id && role !== 'owner')
    throw new HttpError(400, 'Chủ nhà không thể tự hạ vai trò của mình');
  await withTx(async (c) => {
    const { rows } = await c.query(
      'UPDATE memberships SET role=$1, status=$2 WHERE family_id=$3 AND user_id=$4 RETURNING *',
      [role, 'active', familyId, memberUserId]);
    if (!rows[0]) throw new HttpError(404, 'Không tìm thấy thành viên');
    await audit(c, familyId, user.id, 'member', memberUserId, 'role', 'family', `Vai trò: ${role}`);
  });
  return { ok: true };
}
export async function removeMember(req, memberUserId) {
  const { user, actor, familyId } = await requireMember(req);
  if (!isOwner(actor)) throw new HttpError(403, 'Chỉ chủ nhà mới xóa được thành viên');
  if (memberUserId === user.id) throw new HttpError(400, 'Chủ nhà không thể tự xóa mình khỏi nhà');
  await withTx(async (c) => {
    const { rows } = await c.query(
      'DELETE FROM memberships WHERE family_id=$1 AND user_id=$2 RETURNING *', [familyId, memberUserId]);
    if (!rows[0]) throw new HttpError(404, 'Không tìm thấy thành viên');
    await audit(c, familyId, user.id, 'member', memberUserId, 'remove', 'family', 'Đã xóa khỏi nhà');
  });
  return { ok: true };
}

// ---------- State (privacy-filtered server-side) ----------
const num = (v) => (v === null || v === undefined ? v : Number(v));
let debtTablesReady = null;
function ensureDebtTables() {
  // The live DB predates the Trả nợ feature; create its tables on first use
  // (same idempotent DDL as db/schema.sql) so login/state never 500s.
  if (!debtTablesReady) {
    debtTablesReady = (async () => {
      await query(`CREATE TABLE IF NOT EXISTS debts (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        family_id UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
        owner_id UUID REFERENCES users(id),
        scope TEXT NOT NULL CHECK (scope IN ('family','personal')),
        creditor TEXT NOT NULL,
        total_amount BIGINT NOT NULL CHECK (total_amount > 0),
        loan_date DATE, due_date DATE,
        note TEXT NOT NULL DEFAULT '',
        created_by UUID NOT NULL REFERENCES users(id),
        deleted_at TIMESTAMPTZ, deleted_by UUID REFERENCES users(id),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
      await query('CREATE INDEX IF NOT EXISTS debts_family ON debts (family_id, created_at)');
      await query(`CREATE TABLE IF NOT EXISTS debt_repayments (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        debt_id UUID NOT NULL REFERENCES debts(id) ON DELETE CASCADE,
        family_id UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
        actor_id UUID NOT NULL REFERENCES users(id),
        amount BIGINT NOT NULL CHECK (amount > 0),
        source_wallet_id UUID NOT NULL REFERENCES wallets(id),
        transaction_id UUID REFERENCES transactions(id),
        note TEXT NOT NULL DEFAULT '',
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        client_request_id TEXT, undone_at TIMESTAMPTZ,
        undone_by UUID REFERENCES users(id),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
      await query('CREATE INDEX IF NOT EXISTS debt_repayments_debt ON debt_repayments (debt_id, occurred_at DESC)');
      await query('CREATE UNIQUE INDEX IF NOT EXISTS debt_repayments_idempotent ON debt_repayments (actor_id, client_request_id) WHERE client_request_id IS NOT NULL');
      await query(`ALTER TABLE debts
        ADD COLUMN IF NOT EXISTS monthly_interest BIGINT NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS monthly_payment BIGINT NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS plan_start_month TEXT,
        ADD COLUMN IF NOT EXISTS plan_months INT NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS auto_wallet_id UUID REFERENCES wallets(id),
        ADD COLUMN IF NOT EXISTS auto_actor_id UUID REFERENCES users(id)`);
      await query(`CREATE TABLE IF NOT EXISTS pending_transfers (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        family_id UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
        from_user_id UUID NOT NULL REFERENCES users(id),
        to_user_id UUID NOT NULL REFERENCES users(id),
        source_wallet_id UUID NOT NULL REFERENCES wallets(id),
        dest_wallet_id UUID NOT NULL REFERENCES wallets(id),
        amount BIGINT NOT NULL CHECK (amount > 0),
        note TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','rejected')),
        transaction_id UUID REFERENCES transactions(id),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        decided_at TIMESTAMPTZ)`);
      await query('CREATE INDEX IF NOT EXISTS pending_transfers_family ON pending_transfers (family_id, status, created_at DESC)');
      await query(`CREATE TABLE IF NOT EXISTS loans (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        family_id UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
        owner_id UUID REFERENCES users(id),
        scope TEXT NOT NULL CHECK (scope IN ('family','personal')),
        direction TEXT NOT NULL CHECK (direction IN ('lent','borrowed')),
        person TEXT NOT NULL,
        total_amount BIGINT NOT NULL CHECK (total_amount > 0),
        wallet_id UUID REFERENCES wallets(id),
        loan_date DATE, due_date DATE,
        note TEXT NOT NULL DEFAULT '',
        created_by UUID NOT NULL REFERENCES users(id),
        deleted_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
      await query(`ALTER TABLE loans ADD COLUMN IF NOT EXISTS initial_tx_ids JSONB`);
      await query(`CREATE TABLE IF NOT EXISTS loan_repayments (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        loan_id UUID NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
        family_id UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
        actor_id UUID NOT NULL REFERENCES users(id),
        amount BIGINT NOT NULL CHECK (amount > 0),
        wallet_id UUID REFERENCES wallets(id),
        transaction_id UUID REFERENCES transactions(id),
        note TEXT NOT NULL DEFAULT '',
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
    })().catch((e) => { debtTablesReady = null; throw e; });
  }
  return debtTablesReady;
}
let walletKindReady = null;
async function ensureMemberWallets(familyId) {
  // One shared_personal + one private wallet per member. Live DB lacked the
  // unique indexes, so ON CONFLICT inserts duplicated wallets on every load;
  // dedupe first (keep the wallet that has transactions, else the oldest),
  // then add unique indexes and insert only where missing.
  if (!walletKindReady) {
    walletKindReady = (async () => {
      await query("ALTER TABLE wallets DROP CONSTRAINT IF EXISTS wallets_kind_check");
      await query("ALTER TABLE wallets ADD CONSTRAINT wallets_kind_check CHECK (kind IN ('shared','shared_personal','private'))");
      await query(`DELETE FROM wallets w WHERE w.kind IN ('private','shared_personal')
        AND EXISTS (SELECT 1 FROM wallets k
          WHERE k.family_id=w.family_id AND k.owner_id=w.owner_id AND k.kind=w.kind AND k.id<>w.id
            AND ((EXISTS (SELECT 1 FROM transactions t WHERE t.source_wallet_id=k.id OR t.dest_wallet_id=k.id)
                  AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.source_wallet_id=w.id OR t.dest_wallet_id=w.id))
                 OR (EXISTS (SELECT 1 FROM transactions t WHERE t.source_wallet_id=w.id OR t.dest_wallet_id=w.id)
                     = EXISTS (SELECT 1 FROM transactions t WHERE t.source_wallet_id=k.id OR t.dest_wallet_id=k.id)
                     AND k.created_at < w.created_at)))`);
      await query("CREATE UNIQUE INDEX IF NOT EXISTS wallets_one_shared_personal_per_member ON wallets (family_id, owner_id) WHERE kind = 'shared_personal'");
      await query("CREATE UNIQUE INDEX IF NOT EXISTS wallets_one_private_per_member ON wallets (family_id, owner_id) WHERE kind = 'private'");
    })().catch((e) => { walletKindReady = null; throw e; });
  }
  await walletKindReady;
  await Promise.all([
    query(
      `INSERT INTO wallets (family_id,owner_id,kind,name,initial_balance)
       SELECT m.family_id, m.user_id, 'shared_personal', 'Ví chung của tôi', 0
       FROM memberships m WHERE m.family_id=$1 AND m.status='active'
         AND NOT EXISTS (SELECT 1 FROM wallets w WHERE w.family_id=m.family_id
           AND w.owner_id=m.user_id AND w.kind='shared_personal')`, [familyId]),
    query(
      `INSERT INTO wallets (family_id,owner_id,kind,name,initial_balance)
       SELECT m.family_id, m.user_id, 'private', 'Ví riêng tiết kiệm', 0
       FROM memberships m WHERE m.family_id=$1 AND m.status='active'
         AND NOT EXISTS (SELECT 1 FROM wallets w WHERE w.family_id=m.family_id
           AND w.owner_id=m.user_id AND w.kind='private')`, [familyId]),
  ]);
}
const autoRepayCheckedAt = new Map();
async function runAutoRepayments(familyId) {
  // Monthly plan: on/after the plan month arrives, auto-record the
  // principal+interest payment from the chosen wallet (once per month,
  // idempotent via client_request_id). Skips when wallet lacks funds.
  // Checked at most once a minute per family per warm instance, so saving
  // several transactions in a row does not re-scan debts on every reload.
  const last = autoRepayCheckedAt.get(familyId) || 0;
  if (Date.now() - last < 60_000) return;
  autoRepayCheckedAt.set(familyId, Date.now());
  const now = new Date();
  const curMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const { rows: debts } = await query(
    `SELECT * FROM debts WHERE family_id=$1 AND deleted_at IS NULL
     AND monthly_payment > 0 AND plan_months > 0 AND plan_start_month IS NOT NULL
     AND auto_wallet_id IS NOT NULL AND auto_actor_id IS NOT NULL`, [familyId]);
  for (const d of debts) {
    const [sy, sm] = d.plan_start_month.split('-').map(Number);
    for (let i = 0; i < d.plan_months; i++) {
      const dt = new Date(sy, sm - 1 + i, 1);
      const mk = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
      if (mk > curMonth) break;
      const reqId = `auto-${d.id}-${mk}`;
      const dup = await query('SELECT id FROM debt_repayments WHERE client_request_id=$1', [reqId]);
      if (dup.rows[0]) continue;
      const paidRes = await query(
        'SELECT COALESCE(SUM(amount),0)::bigint AS paid FROM debt_repayments WHERE debt_id=$1 AND undone_at IS NULL', [d.id]);
      const remaining = Number(d.total_amount) - Number(paidRes.rows[0].paid);
      if (remaining <= 0) break;
      const amount = Math.min(Number(d.monthly_payment), remaining);
      await withTx(async (c) => {
        const bal = await walletBalanceNow(c, { id: d.auto_wallet_id });
        if (bal < amount) return; // not enough in wallet: retry next visit
        const occurred = new Date(dt.getFullYear(), dt.getMonth(), 1).toISOString();
        const tx = await c.query(
          `INSERT INTO transactions (family_id,actor_id,type,scope,amount,category,source_wallet_id,note,occurred_at,client_request_id)
           VALUES ($1,$2,'expense',$3,$4,'💳 Trả nợ',$5,$6,$7,$8) RETURNING id`,
          [familyId, d.auto_actor_id, d.scope, amount, d.auto_wallet_id,
           `Tự động trả nợ ${d.creditor} tháng ${mk}`, occurred, reqId]);
        await c.query(
          `INSERT INTO debt_repayments (debt_id,family_id,actor_id,amount,source_wallet_id,transaction_id,note,occurred_at,client_request_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [d.id, familyId, d.auto_actor_id, amount, d.auto_wallet_id, tx.rows[0].id,
           `Tự động trả tháng ${mk} (gốc + lãi)`, occurred, reqId]);
        await audit(c, familyId, d.auto_actor_id, 'repayment', d.id, 'create', d.scope,
          `Tự động trả nợ ${d.creditor} tháng ${mk}: ${fmtVND(amount)}`);
      });
    }
  }
}
export async function getState(req) {
  const user = await requireUser(req);
  const [, memberships] = await Promise.all([
    ensureDebtTables(),
    ensurePersonalWorkspace(user),
  ]);
  const m = memberships.find((x) => x.family_id === selectedFamilyId(req)) ||
    memberships.find((x) => x.status === 'active') || memberships[0];
  const workspaces = memberships.map((x) => ({
    id: x.family_id, name: x.family_name, avatar: x.family_avatar,
    role: x.role, status: x.status,
  }));
  if (!m) return { user, membership: null, workspaces };
  if (m.status !== 'active') {
    return {
      user,
      membership: { role: m.role, status: m.status, familyId: m.family_id },
      family: { id: m.family_id, name: m.family_name, avatar: m.family_avatar },
      workspaces,
    };
  }
  const familyId = m.family_id;
  const actor = { userId: user.id, role: m.role };
  await Promise.all([
    ensureMemberWallets(familyId),
    runAutoRepayments(familyId).catch(() => {}),
  ]);
  const [members, wallets, txs, goals, contribs, debts, repayments, audits, transfers, loans, loanRepayments] = await Promise.all([
    query(`SELECT u.id,u.display_name,u.avatar,m.role,m.status FROM memberships m
           JOIN users u ON u.id=m.user_id WHERE m.family_id=$1 ORDER BY m.created_at`, [familyId]),
    query('SELECT * FROM wallets WHERE family_id=$1', [familyId]),
    query(`SELECT id,family_id,actor_id,type,scope,amount,category,source_wallet_id,dest_wallet_id,
                  note,occurred_at,receipt_mime,(receipt_data IS NOT NULL) AS has_receipt,
                  deleted_at,created_at FROM transactions WHERE family_id=$1
           ORDER BY occurred_at DESC, created_at DESC LIMIT 1000`, [familyId]),
    query('SELECT * FROM goals WHERE family_id=$1 ORDER BY created_at', [familyId]),
    query('SELECT * FROM contributions WHERE family_id=$1 ORDER BY occurred_at DESC', [familyId]),
    query('SELECT * FROM debts WHERE family_id=$1 AND deleted_at IS NULL ORDER BY created_at', [familyId]),
    query('SELECT * FROM debt_repayments WHERE family_id=$1 ORDER BY occurred_at DESC', [familyId]),
    query(`SELECT a.*, u.display_name AS actor_name FROM audit_log a JOIN users u ON u.id=a.actor_id
           WHERE a.family_id=$1 ORDER BY a.created_at DESC LIMIT 30`, [familyId]),
    query(`SELECT * FROM pending_transfers WHERE family_id=$1
           AND (from_user_id=$2 OR to_user_id=$2) ORDER BY created_at DESC LIMIT 50`, [familyId, user.id]),
    query('SELECT * FROM loans WHERE family_id=$1 AND deleted_at IS NULL ORDER BY created_at', [familyId]),
    query('SELECT * FROM loan_repayments WHERE family_id=$1 ORDER BY occurred_at DESC', [familyId]),
  ]);
  const allTx = txs.rows.map((t) => ({ ...t, amount: num(t.amount) }));
  const allContrib = contribs.rows.map((c) => ({ ...c, amount: num(c.amount) }));
  const visibleWallets = wallets.rows
    .filter((w) => canViewWallet(actor, w))
    .map((w) => ({
      ...w, initial_balance: num(w.initial_balance),
      balance: computeWalletBalance(w, allTx, allContrib),
    }));
  const visibleGoals = goals.rows
    .filter((g) => canViewGoal(actor, g))
    .map((g) => ({ ...g, target_amount: num(g.target_amount), saved: computeGoalSaved(g.id, allContrib) }));
  const visibleGoalIds = new Set(visibleGoals.map((g) => g.id));
  const allRepayments = repayments.rows.map((r) => ({ ...r, amount: num(r.amount) }));
  const visibleDebts = debts.rows
    .filter((d) => canViewDebt(actor, d))
    .map((d) => {
      const debt = { ...d, total_amount: num(d.total_amount), monthly_interest: num(d.monthly_interest || 0), monthly_payment: num(d.monthly_payment || 0) };
      return { ...debt, paid: computeDebtPaid(d.id, allRepayments), remaining: computeDebtRemaining(debt, allRepayments) };
    });
  const visibleDebtIds = new Set(visibleDebts.map((d) => d.id));
  return {
    user,
    membership: { role: m.role, status: m.status, familyId },
    workspaces,
    family: { id: familyId, name: m.family_name, avatar: m.family_avatar, inviteCode: m.role === 'owner' ? m.invite_code : undefined },
    members: members.rows,
    wallets: visibleWallets,
    transferTargets: wallets.rows
      .filter((w) => w.owner_id && w.owner_id !== user.id)
      .map((w) => ({ id: w.id, kind: w.kind, owner_id: w.owner_id })),
    transactions: allTx.filter((t) => canViewTransaction(actor, t)),
    goals: visibleGoals,
    contributions: allContrib.filter((c) => visibleGoalIds.has(c.goal_id)),
    debts: visibleDebts,
    repayments: allRepayments.filter((r) => visibleDebtIds.has(r.debt_id)),
    audit: audits.rows.filter((a) => a.scope === 'family' || a.actor_id === user.id),
    transfers: transfers.rows.map((t) => ({ ...t, amount: num(t.amount) })),
    loans: loans.rows
      .filter((l) => l.scope === 'family' || l.owner_id === user.id)
      .map((l) => {
        const paid = loanRepayments.rows.filter((r) => r.loan_id === l.id)
          .reduce((sum, r) => sum + Number(r.amount), 0);
        return { ...l, total_amount: num(l.total_amount), paid, remaining: Math.max(0, Number(l.total_amount) - paid) };
      }),
    loanRepayments: loanRepayments.rows.map((r) => ({ ...r, amount: num(r.amount) })),
  };
}

// ---------- Transactions ----------
async function loadWallets(client, familyId) {
  const { rows } = await client.query('SELECT * FROM wallets WHERE family_id=$1', [familyId]);
  return rows;
}
async function walletBalanceNow(client, wallet) {
  // Some callers only know the wallet id (pending-transfer confirmation,
  // auto-repayment). Load the full row first: without family_id the queries
  // below match nothing and without initial_balance the balance reads 0,
  // which made every transfer confirmation fail as "not enough money".
  let full = wallet;
  if (!full.family_id || full.initial_balance == null) {
    const { rows } = await client.query('SELECT * FROM wallets WHERE id=$1', [wallet.id]);
    if (!rows[0]) throw new HttpError(404, 'Không tìm thấy ví');
    full = rows[0];
  }
  const txs = await client.query('SELECT * FROM transactions WHERE family_id=$1', [full.family_id]);
  const cs = await client.query('SELECT * FROM contributions WHERE family_id=$1', [full.family_id]);
  return computeWalletBalance(full,
    txs.rows.map((t) => ({ ...t, amount: num(t.amount) })),
    cs.rows.map((c) => ({ ...c, amount: num(c.amount) })));
}
function checkReceipt(body) {
  if (!body.receipt) return null;
  const { mime, data } = body.receipt;
  const approxBytes = Math.floor((String(data || '').length * 3) / 4);
  const v = validateTransactionInput({ type: 'expense', amount: 1, category: 'x', scope: 'family', sourceWalletId: 'x', receipt: { mime, size: approxBytes } });
  if (v.errors.receipt) throw new HttpError(400, v.errors.receipt, { receipt: v.errors.receipt });
  return { mime, data };
}
export async function createTransaction(req, body) {
  const { user, actor, familyId } = await requireMember(req);
  const v = validateTransactionInput(body);
  if (!v.ok) throw new HttpError(400, Object.values(v.errors)[0], v.errors);
  const receipt = checkReceipt(body);
  return withTx(async (c) => {
    // Double-submit protection: same client_request_id returns the first row.
    if (body.clientRequestId) {
      const dup = await c.query('SELECT * FROM transactions WHERE actor_id=$1 AND client_request_id=$2',
        [user.id, body.clientRequestId]);
      if (dup.rows[0]) return { transaction: dup.rows[0], duplicate: true };
    }
    const wallets = await loadWallets(c, familyId);
    // Split expense across ticked wallets in tick order: first wallet is
    // drained first, then the next (ví chung vợ + ví chung chồng = 5tr,
    // chi 4tr trừ ví tick trước rồi mới qua ví sau).
    if (body.type === 'expense' && Array.isArray(body.sourceWalletIds) && body.sourceWalletIds.length > 1) {
      let remaining = Number(body.amount);
      const parts = [];
      for (const wid of body.sourceWalletIds) {
        const w = wallets.find((x) => x.id === wid);
        if (!w || !canUseWallet(actor, w)) throw new HttpError(403, 'Bạn không có quyền dùng ví này');
        const bal = await walletBalanceNow(c, w);
        const take = Math.min(Math.max(bal, 0), remaining);
        if (take > 0) parts.push({ w, take });
        remaining -= take;
        if (remaining <= 0) break;
      }
      if (remaining > 0) {
        const total = Number(body.amount) - remaining;
        throw new HttpError(400,
          `Các ví đã tick không đủ tiền. Tổng khả dụng: ${fmtVND(total)}.`,
          { amount: `Các ví đã tick không đủ tiền. Tổng khả dụng: ${fmtVND(total)}` });
      }
      const created = [];
      for (let i = 0; i < parts.length; i++) {
        const { rows } = await c.query(
          `INSERT INTO transactions (family_id,actor_id,type,scope,amount,category,source_wallet_id,
             dest_wallet_id,note,occurred_at,receipt_mime,receipt_data,client_request_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
          [familyId, user.id, body.type, body.scope, parts[i].take, body.category || '',
           parts[i].w.id, null, body.note || '', body.date || new Date().toISOString(),
           receipt?.mime || null, receipt?.data || null,
           i === 0 ? (body.clientRequestId || null) : null]);
        created.push(rows[0]);
      }
      await audit(c, familyId, user.id, 'transaction', created[0].id, 'create', body.scope,
        `expense ${fmtVND(body.amount)} ${body.category || ''} (chia ${parts.length} ví)`);
      return { transaction: { ...created[0], amount: num(created[0].amount), receipt_data: undefined }, parts: parts.length };
    }
    const source = wallets.find((w) => w.id === body.sourceWalletId);
    const dest = body.destWalletId ? wallets.find((w) => w.id === body.destWalletId) : null;
    if (!source || !canUseWallet(actor, source)) throw new HttpError(403, 'Bạn không có quyền dùng ví này');
    if (body.type === 'transfer' && (!dest || !canUseWallet(actor, dest)))
      throw new HttpError(403, 'Bạn không có quyền dùng ví nhận');
    if (body.scope === 'personal' && source.kind !== 'private' && body.type !== 'transfer')
      throw new HttpError(400, 'Chi/thu cá nhân phải dùng ví của tôi');
    if (body.type === 'expense' || body.type === 'transfer') {
      const balance = await walletBalanceNow(c, source);
      if (Number(body.amount) > balance)
        throw new HttpError(400,
          `Ví không đủ tiền. Số dư khả dụng: ${fmtVND(balance)}. Vui lòng đổi nguồn tiền hoặc điều chỉnh số tiền.`,
          { amount: `Ví không đủ tiền. Số dư khả dụng: ${fmtVND(balance)}` });
    }
    // Transfers touching a private wallet are personal-scope so other
    // members never see movements in/out of someone's private wallet.
    const effectiveScope = body.type === 'transfer' &&
      (source.kind === 'private' || dest?.kind === 'private') ? 'personal' : body.scope;
    const { rows } = await c.query(
      `INSERT INTO transactions (family_id,actor_id,type,scope,amount,category,source_wallet_id,
         dest_wallet_id,note,occurred_at,receipt_mime,receipt_data,client_request_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [familyId, user.id, body.type, effectiveScope, Number(body.amount), body.category || '',
       source.id, dest?.id || null, body.note || '', body.date || new Date().toISOString(),
       receipt?.mime || null, receipt?.data || null, body.clientRequestId || null]);
    await audit(c, familyId, user.id, 'transaction', rows[0].id, 'create', effectiveScope,
      `${body.type} ${fmtVND(body.amount)} ${body.category || ''}`);
    return { transaction: { ...rows[0], amount: num(rows[0].amount), receipt_data: undefined } };
  });
}
async function loadTx(client, familyId, id) {
  const { rows } = await client.query('SELECT * FROM transactions WHERE id=$1 AND family_id=$2', [id, familyId]);
  if (!rows[0]) throw new HttpError(404, 'Không tìm thấy giao dịch');
  return rows[0];
}
export async function updateTransaction(req, id, body) {
  const { user, actor, familyId } = await requireMember(req);
  return withTx(async (c) => {
    const tx = await loadTx(c, familyId, id);
    const wallets = await loadWallets(c, familyId);
    const source = wallets.find((w) => w.id === tx.source_wallet_id);
    const perm = editPermission(actor, tx, source);
    if (!perm.allowed) throw new HttpError(403, perm.reason);
    if (perm.fields === 'category-note') {
      const changedLocked = ['amount', 'sourceWalletId', 'scope', 'type', 'date']
        .some((k) => body[k] !== undefined && String(body[k]) !== String(
          { amount: tx.amount, sourceWalletId: tx.source_wallet_id, scope: tx.scope, type: tx.type, date: tx.occurred_at }[k]));
      if (changedLocked) throw new HttpError(403, perm.reason);
      if (body.category !== undefined && !body.category)
        throw new HttpError(400, 'Vui lòng chọn danh mục', { category: 'Vui lòng chọn danh mục' });
      await c.query('UPDATE transactions SET category=$1, note=$2, updated_at=now() WHERE id=$3',
        [body.category ?? tx.category, body.note ?? tx.note, id]);
    } else {
      const merged = {
        type: body.type ?? tx.type, amount: body.amount ?? num(tx.amount),
        category: body.category ?? tx.category, scope: body.scope ?? tx.scope,
        sourceWalletId: body.sourceWalletId ?? tx.source_wallet_id,
        destWalletId: body.destWalletId ?? tx.dest_wallet_id,
        date: body.date ?? tx.occurred_at,
      };
      const v = validateTransactionInput(merged);
      if (!v.ok) throw new HttpError(400, Object.values(v.errors)[0], v.errors);
      const newSource = wallets.find((w) => w.id === merged.sourceWalletId);
      if (!newSource || !canUseWallet(actor, newSource) && tx.actor_id !== user.id)
        throw new HttpError(403, 'Bạn không có quyền dùng ví này');
      if (merged.type === 'expense' || merged.type === 'transfer') {
        // Balance excluding this tx's current effect.
        const others = (await c.query('SELECT * FROM transactions WHERE family_id=$1 AND id<>$2', [familyId, id])).rows;
        const cs = (await c.query('SELECT * FROM contributions WHERE family_id=$1', [familyId])).rows;
        const balance = computeWalletBalance(newSource,
          others.map((t) => ({ ...t, amount: num(t.amount) })),
          cs.map((x) => ({ ...x, amount: num(x.amount) })));
        if (Number(merged.amount) > balance)
          throw new HttpError(400, `Ví không đủ tiền. Số dư khả dụng: ${fmtVND(balance)}. Vui lòng đổi nguồn tiền hoặc điều chỉnh số tiền.`);
      }
      await c.query(
        `UPDATE transactions SET type=$1,amount=$2,category=$3,scope=$4,source_wallet_id=$5,
           dest_wallet_id=$6,note=$7,occurred_at=$8,updated_at=now() WHERE id=$9`,
        [merged.type, Number(merged.amount), merged.category, merged.scope, merged.sourceWalletId,
         merged.destWalletId || null, body.note ?? tx.note, merged.date, id]);
    }
    await audit(c, familyId, user.id, 'transaction', id, 'update', tx.scope, 'Đã sửa giao dịch');
    return { ok: true };
  });
}
export async function deleteTransaction(req, id) {
  const { user, actor, familyId } = await requireMember(req);
  return withTx(async (c) => {
    const tx = await loadTx(c, familyId, id);
    const wallets = await loadWallets(c, familyId);
    const source = wallets.find((w) => w.id === tx.source_wallet_id);
    if (!canDeleteTransaction(actor, tx, source))
      throw new HttpError(403, 'Bạn không có quyền xóa giao dịch này');
    await c.query('UPDATE transactions SET deleted_at=now(), deleted_by=$1 WHERE id=$2', [user.id, id]);
    await audit(c, familyId, user.id, 'transaction', id, 'delete', tx.scope, 'Đã xóa giao dịch');
    return { ok: true, undoable: true };
  });
}
export async function undoDeleteTransaction(req, id) {
  const { user, actor, familyId } = await requireMember(req);
  return withTx(async (c) => {
    const tx = await loadTx(c, familyId, id);
    const wallets = await loadWallets(c, familyId);
    const source = wallets.find((w) => w.id === tx.source_wallet_id);
    if (!canDeleteTransaction(actor, tx, source))
      throw new HttpError(403, 'Bạn không có quyền hoàn tác giao dịch này');
    await c.query('UPDATE transactions SET deleted_at=NULL, deleted_by=NULL WHERE id=$1', [id]);
    await audit(c, familyId, user.id, 'transaction', id, 'undo', tx.scope, 'Hoàn tác xóa giao dịch');
    return { ok: true };
  });
}

// ---------- Savings goals & contributions ----------
export async function createGoal(req, body) {
  const { user, actor, familyId } = await requireMember(req);
  const v = validateGoalInput(body);
  if (!v.ok) throw new HttpError(400, Object.values(v.errors)[0], v.errors);
  if (!canCreateGoal(actor, body.scope))
    throw new HttpError(403, 'Trẻ em không tạo được mục tiêu tiết kiệm chung');
  return withTx(async (c) => {
    const { rows } = await c.query(
      `INSERT INTO goals (family_id,owner_id,scope,name,icon,target_amount,deadline,created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [familyId, body.scope === 'personal' ? user.id : null, body.scope, body.name.trim(),
       body.icon || '🐷', Number(body.targetAmount), body.deadline || null, user.id]);
    await audit(c, familyId, user.id, 'goal', rows[0].id, 'create', body.scope, `Mục tiêu ${body.name}`);
    return { goal: rows[0] };
  });
}
export async function createContribution(req, goalId, body) {
  const { user, actor, familyId } = await requireMember(req);
  const v = validateContributionInput({ ...body, goalId });
  if (!v.ok) throw new HttpError(400, Object.values(v.errors)[0], v.errors);
  return withTx(async (c) => {
    const { rows: goalRows } = await c.query('SELECT * FROM goals WHERE id=$1 AND family_id=$2', [goalId, familyId]);
    const goal = goalRows[0];
    if (!goal || !canViewGoal(actor, goal)) throw new HttpError(404, 'Không tìm thấy mục tiêu');
    if (!canManageGoal(actor, goal))
      throw new HttpError(403, 'Bạn chỉ xem được tiến độ tiết kiệm chung, không quản lý được quỹ');
    const wallets = await loadWallets(c, familyId);
    const source = wallets.find((w) => w.id === body.sourceWalletId);
    if (!source || !canUseWallet(actor, source)) throw new HttpError(403, 'Bạn không có quyền dùng ví này');
    if (body.kind === 'contribute') {
      const balance = await walletBalanceNow(c, source);
      if (Number(body.amount) > balance)
        throw new HttpError(400, `Ví không đủ tiền. Số dư khả dụng: ${fmtVND(balance)}. Vui lòng đổi nguồn tiền hoặc điều chỉnh số tiền.`);
    } else {
      const cs = (await c.query('SELECT * FROM contributions WHERE family_id=$1', [familyId])).rows
        .map((x) => ({ ...x, amount: num(x.amount) }));
      const saved = computeGoalSaved(goalId, cs);
      if (Number(body.amount) > saved)
        throw new HttpError(400, `Quỹ chỉ còn ${fmtVND(saved)}, không rút quá số đã tích lũy.`);
    }
    const { rows } = await c.query(
      `INSERT INTO contributions (goal_id,family_id,actor_id,kind,amount,source_wallet_id,note,occurred_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [goalId, familyId, user.id, body.kind, Number(body.amount), source.id, body.note || '',
       body.date || new Date().toISOString()]);
    await audit(c, familyId, user.id, 'contribution', rows[0].id, 'create', goal.scope,
      `${body.kind === 'contribute' ? 'Đóng góp' : 'Rút'} ${fmtVND(body.amount)} · ${goal.name}`);
    return { contribution: { ...rows[0], amount: num(rows[0].amount) } };
  });
}
export async function undoContribution(req, id) {
  const { user, actor, familyId } = await requireMember(req);
  return withTx(async (c) => {
    const { rows } = await c.query('SELECT * FROM contributions WHERE id=$1 AND family_id=$2', [id, familyId]);
    const contrib = rows[0];
    if (!contrib) throw new HttpError(404, 'Không tìm thấy lịch sử đóng góp');
    const { rows: goalRows } = await c.query('SELECT * FROM goals WHERE id=$1', [contrib.goal_id]);
    const goal = goalRows[0];
    if (contrib.actor_id !== user.id && !canManageGoal(actor, goal))
      throw new HttpError(403, 'Bạn không có quyền hoàn tác đóng góp này');
    if (contrib.undone_at) throw new HttpError(400, 'Đóng góp này đã được hoàn tác');
    // Derived balances: marking undone restores the exact amount to the source wallet.
    await c.query('UPDATE contributions SET undone_at=now(), undone_by=$1 WHERE id=$2', [user.id, id]);
    await audit(c, familyId, user.id, 'contribution', id, 'undo', goal.scope,
      `Hoàn tác ${fmtVND(contrib.amount)} · ${goal.name}`);
    return { ok: true };
  });
}

// ---------- Debts & repayments (Trả nợ) ----------
export async function createDebt(req, body) {
  const { user, actor, familyId } = await requireMember(req);
  const v = validateDebtInput(body);
  if (!v.ok) throw new HttpError(400, Object.values(v.errors)[0], v.errors);
  if (!canCreateDebt(actor, body.scope))
    throw new HttpError(403, 'Trẻ em không tạo được khoản nợ chung');
  return withTx(async (c) => {
    const { rows } = await c.query(
      `INSERT INTO debts (family_id,owner_id,scope,creditor,total_amount,loan_date,due_date,note,created_by,
         monthly_interest,monthly_payment,plan_start_month,plan_months,auto_wallet_id,auto_actor_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
      [familyId, body.scope === 'personal' ? user.id : null, body.scope, body.creditor.trim(),
       Number(body.totalAmount), body.loanDate || null, body.dueDate || null, body.note || '', user.id,
       Number(body.monthlyInterest || 0), Number(body.monthlyPayment || 0),
       body.planStartMonth || null, Number(body.planMonths || 0),
       body.autoWalletId || null, body.autoWalletId ? user.id : null]);
    await audit(c, familyId, user.id, 'debt', rows[0].id, 'create', body.scope,
      `Khoản nợ ${body.creditor.trim()} ${fmtVND(body.totalAmount)}`);
    return { debt: { ...rows[0], total_amount: num(rows[0].total_amount), paid: 0, remaining: num(rows[0].total_amount) } };
  });
}

async function loadDebt(client, familyId, id, actor) {
  const { rows } = await client.query(
    'SELECT * FROM debts WHERE id=$1 AND family_id=$2 AND deleted_at IS NULL', [id, familyId]);
  const debt = rows[0];
  if (!debt || !canViewDebt(actor, debt)) throw new HttpError(404, 'Không tìm thấy khoản nợ');
  return { ...debt, total_amount: num(debt.total_amount) };
}

export async function updateDebt(req, id, body) {
  const { user, actor, familyId } = await requireMember(req);
  return withTx(async (c) => {
    const debt = await loadDebt(c, familyId, id, actor);
    if (!canManageDebt(actor, debt))
      throw new HttpError(403, 'Bạn chỉ xem được khoản nợ chung, không quản lý được');
    const { rows } = await c.query(
      `UPDATE debts SET creditor=$1,total_amount=$2,loan_date=$3,due_date=$4,note=$5,
         monthly_interest=$6,monthly_payment=$7,plan_start_month=$8,plan_months=$9,
         auto_wallet_id=$10,auto_actor_id=$11
       WHERE id=$12 RETURNING *`,
      [String(body.creditor || debt.creditor).trim(),
       Number(body.totalAmount || debt.total_amount),
       body.loanDate || null, body.dueDate || null, body.note || '',
       Number(body.monthlyInterest || 0), Number(body.monthlyPayment || 0),
       body.planStartMonth || null, Number(body.planMonths || 0),
       body.autoWalletId || null, body.autoWalletId ? user.id : null, id]);
    await audit(c, familyId, user.id, 'debt', id, 'update', debt.scope,
      `Đã sửa khoản nợ ${rows[0].creditor}`);
    return { ok: true };
  });
}
export async function deleteDebt(req, id, permanent = false) {
  const { user, actor, familyId } = await requireMember(req);
  return withTx(async (c) => {
    const debt = await loadDebt(c, familyId, id, actor);
    if (!canManageDebt(actor, debt))
      throw new HttpError(403, 'Bạn chỉ xem được khoản nợ chung, không quản lý được');
    if (permanent) {
      // Xóa hẳn: remove repayments, their expense transactions, then the debt.
      await c.query(`DELETE FROM transactions WHERE id IN
        (SELECT transaction_id FROM debt_repayments WHERE debt_id=$1 AND transaction_id IS NOT NULL)`, [id]);
      await c.query('DELETE FROM debt_repayments WHERE debt_id=$1', [id]);
      await c.query('DELETE FROM debts WHERE id=$1', [id]);
      await audit(c, familyId, user.id, 'debt', id, 'delete', debt.scope, `Đã xóa hẳn khoản nợ ${debt.creditor}`);
      return { ok: true, permanent: true };
    }
    const active = await c.query(
      'SELECT id FROM debt_repayments WHERE debt_id=$1 AND undone_at IS NULL LIMIT 1', [id]);
    if (active.rows[0])
      throw new HttpError(400, 'Khoản nợ đã có lần trả. Hãy hoàn tác các lần trả trước khi xóa khoản nợ, hoặc dùng Xóa hẳn.');
    await c.query('UPDATE debts SET deleted_at=now(), deleted_by=$1 WHERE id=$2', [user.id, id]);
    await audit(c, familyId, user.id, 'debt', id, 'delete', debt.scope, `Đã xóa khoản nợ ${debt.creditor}`);
    return { ok: true };
  });
}

export async function createRepayment(req, debtId, body) {
  const { user, actor, familyId } = await requireMember(req);
  const v = validateRepaymentInput({ ...body, debtId });
  if (!v.ok) throw new HttpError(400, Object.values(v.errors)[0], v.errors);
  return withTx(async (c) => {
    // Double-submit protection, same as transactions.
    if (body.clientRequestId) {
      const dup = await c.query('SELECT * FROM debt_repayments WHERE actor_id=$1 AND client_request_id=$2',
        [user.id, body.clientRequestId]);
      if (dup.rows[0]) return { repayment: { ...dup.rows[0], amount: num(dup.rows[0].amount) }, duplicate: true };
    }
    const debt = await loadDebt(c, familyId, debtId, actor);
    if (!canManageDebt(actor, debt))
      throw new HttpError(403, 'Bạn chỉ xem được khoản nợ chung, không trả nợ thay được');
    const wallets = await loadWallets(c, familyId);
    // Trả nợ chia nhiều ví theo thứ tự tick: ví tick trước trừ trước.
    if (Array.isArray(body.sourceWalletIds) && body.sourceWalletIds.length > 1) {
      const repayments0 = (await c.query('SELECT * FROM debt_repayments WHERE debt_id=$1', [debtId])).rows
        .map((r) => ({ ...r, amount: num(r.amount) }));
      const over0 = repaymentError(Number(body.amount), debt, repayments0);
      if (over0) throw new HttpError(400, over0, { amount: over0 });
      let remaining = Number(body.amount);
      const parts = [];
      for (const wid of body.sourceWalletIds) {
        const w = wallets.find((x) => x.id === wid);
        if (!w || !canUseWallet(actor, w)) throw new HttpError(403, 'Bạn không có quyền dùng ví này');
        const bal = await walletBalanceNow(c, w);
        const take = Math.min(Math.max(bal, 0), remaining);
        if (take > 0) parts.push({ w, take });
        remaining -= take;
        if (remaining <= 0) break;
      }
      if (remaining > 0) {
        const total = Number(body.amount) - remaining;
        throw new HttpError(400,
          `Các ví đã tick không đủ tiền. Tổng khả dụng: ${fmtVND(total)}.`,
          { amount: `Các ví đã tick không đủ tiền. Tổng khả dụng: ${fmtVND(total)}` });
      }
      const occurredAt0 = body.date || new Date().toISOString();
      let first = null;
      for (let i = 0; i < parts.length; i++) {
        const { rows: txRows } = await c.query(
          `INSERT INTO transactions (family_id,actor_id,type,scope,amount,category,source_wallet_id,
             note,occurred_at,client_request_id)
           VALUES ($1,$2,'expense',$3,$4,'💳 Trả nợ',$5,$6,$7,$8) RETURNING *`,
          [familyId, user.id, debt.scope, parts[i].take, parts[i].w.id,
           body.note || `Trả nợ ${debt.creditor}`, occurredAt0,
           i === 0 ? (body.clientRequestId || null) : null]);
        const { rows } = await c.query(
          `INSERT INTO debt_repayments (debt_id,family_id,actor_id,amount,source_wallet_id,
             transaction_id,note,occurred_at,client_request_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
          [debtId, familyId, user.id, parts[i].take, parts[i].w.id, txRows[0].id,
           body.note || '', occurredAt0, i === 0 ? (body.clientRequestId || null) : null]);
        if (!first) first = rows[0];
      }
      await audit(c, familyId, user.id, 'repayment', first.id, 'create', debt.scope,
        `Trả nợ ${debt.creditor} ${fmtVND(body.amount)} (chia ${parts.length} ví)`);
      return { repayment: { ...first, amount: num(first.amount) }, parts: parts.length };
    }
    const source = wallets.find((w) => w.id === body.sourceWalletId);
    // Private wallet: only its owner may pay from it, so no private balance
    // is ever touched or revealed by another member's repayment.
    if (!source || !canUseWallet(actor, source)) throw new HttpError(403, 'Bạn không có quyền dùng ví này');
    if (debt.scope === 'personal' && source.kind === 'shared')
      throw new HttpError(400, 'Nợ cá nhân phải trả bằng ví của tôi');
    const repayments = (await c.query('SELECT * FROM debt_repayments WHERE debt_id=$1', [debtId])).rows
      .map((r) => ({ ...r, amount: num(r.amount) }));
    const over = repaymentError(Number(body.amount), debt, repayments);
    if (over) throw new HttpError(400, over, { amount: over });
    const balance = await walletBalanceNow(c, source);
    if (Number(body.amount) > balance)
      throw new HttpError(400,
        `Ví không đủ tiền. Số dư khả dụng: ${fmtVND(balance)}. Vui lòng đổi nguồn tiền hoặc điều chỉnh số tiền.`,
        { amount: `Ví không đủ tiền. Số dư khả dụng: ${fmtVND(balance)}` });
    const occurredAt = body.date || new Date().toISOString();
    // Ledger entry first: an expense in the debt's scope deducts the chosen
    // wallet and shows in reports. A family debt paid from a private wallet
    // counts once in family scope, exactly like other family expenses.
    const { rows: txRows } = await c.query(
      `INSERT INTO transactions (family_id,actor_id,type,scope,amount,category,source_wallet_id,
         note,occurred_at,client_request_id)
       VALUES ($1,$2,'expense',$3,$4,'💳 Trả nợ',$5,$6,$7,$8) RETURNING *`,
      [familyId, user.id, debt.scope, Number(body.amount), source.id,
       body.note || `Trả nợ ${debt.creditor}`, occurredAt, body.clientRequestId || null]);
    const { rows } = await c.query(
      `INSERT INTO debt_repayments (debt_id,family_id,actor_id,amount,source_wallet_id,
         transaction_id,note,occurred_at,client_request_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [debtId, familyId, user.id, Number(body.amount), source.id, txRows[0].id,
       body.note || '', occurredAt, body.clientRequestId || null]);
    await audit(c, familyId, user.id, 'repayment', rows[0].id, 'create', debt.scope,
      `Trả nợ ${debt.creditor} ${fmtVND(body.amount)}`);
    return { repayment: { ...rows[0], amount: num(rows[0].amount) } };
  });
}

export async function undoRepayment(req, id) {
  const { user, actor, familyId } = await requireMember(req);
  return withTx(async (c) => {
    const { rows } = await c.query('SELECT * FROM debt_repayments WHERE id=$1 AND family_id=$2', [id, familyId]);
    const repayment = rows[0];
    if (!repayment) throw new HttpError(404, 'Không tìm thấy lần trả nợ');
    const debt = await loadDebt(c, familyId, repayment.debt_id, actor);
    if (repayment.actor_id !== user.id && !canManageDebt(actor, debt))
      throw new HttpError(403, 'Bạn không có quyền hoàn tác lần trả nợ này');
    // A repayment paid from someone else's private wallet can only be undone
    // by that person, mirroring canDeleteTransaction's private-wallet rule.
    const wallets = await loadWallets(c, familyId);
    const source = wallets.find((w) => w.id === repayment.source_wallet_id);
    if (repayment.actor_id !== user.id && source?.kind === 'private')
      throw new HttpError(403, 'Lần trả bằng ví riêng của thành viên khác chỉ người đó mới hoàn tác được');
    if (repayment.undone_at) throw new HttpError(400, 'Lần trả nợ này đã được hoàn tác');
    await c.query('UPDATE debt_repayments SET undone_at=now(), undone_by=$1 WHERE id=$2', [user.id, id]);
    if (repayment.transaction_id)
      await c.query('UPDATE transactions SET deleted_at=now(), deleted_by=$1 WHERE id=$2',
        [user.id, repayment.transaction_id]);
    await audit(c, familyId, user.id, 'repayment', id, 'undo', debt.scope,
      `Hoàn tác trả nợ ${debt.creditor} ${fmtVND(repayment.amount)}`);
    return { ok: true };
  });
}

export async function createPendingTransfer(req, body) {
  const { user, actor, familyId } = await requireMember(req);
  const amount = Number(body.amount);
  if (!Number.isInteger(amount) || amount <= 0) throw new HttpError(400, 'Số tiền chuyển phải lớn hơn 0');
  return withTx(async (c) => {
    const wallets = await loadWallets(c, familyId);
    const source = wallets.find((w) => w.id === body.sourceWalletId);
    const dest = wallets.find((w) => w.id === body.destWalletId);
    if (!source || !canUseWallet(actor, source)) throw new HttpError(403, 'Bạn không có quyền dùng ví nguồn');
    if (!dest || dest.owner_id === user.id) throw new HttpError(400, 'Hãy chọn ví của người kia để chuyển tới');
    const bal = await walletBalanceNow(c, source);
    if (amount > bal) throw new HttpError(400, `Ví không đủ tiền. Số dư khả dụng: ${fmtVND(bal)}`);
    const { rows } = await c.query(
      `INSERT INTO pending_transfers (family_id,from_user_id,to_user_id,source_wallet_id,dest_wallet_id,amount,note)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [familyId, user.id, dest.owner_id, source.id, dest.id, amount, body.note || '']);
    await audit(c, familyId, user.id, 'transfer', rows[0].id, 'create', 'family',
      `Chuyển ${fmtVND(amount)} chờ xác nhận`);
    return { transfer: { ...rows[0], amount: num(rows[0].amount) } };
  });
}
export async function decidePendingTransfer(req, id, body) {
  const { user, familyId } = await requireMember(req);
  return withTx(async (c) => {
    const { rows } = await c.query(
      'SELECT * FROM pending_transfers WHERE id=$1 AND family_id=$2 FOR UPDATE', [id, familyId]);
    const t = rows[0];
    if (!t || t.to_user_id !== user.id) throw new HttpError(404, 'Không tìm thấy khoản chuyển chờ xác nhận');
    if (t.status !== 'pending') throw new HttpError(400, 'Khoản chuyển này đã được xử lý');
    if (body.decision === 'reject') {
      await c.query("UPDATE pending_transfers SET status='rejected', decided_at=now() WHERE id=$1", [id]);
      return { ok: true, status: 'rejected' };
    }
    const bal = await walletBalanceNow(c, { id: t.source_wallet_id });
    if (Number(t.amount) > bal) throw new HttpError(400, 'Ví người gửi không còn đủ tiền để xác nhận');
    const scope = 'family';
    const tx = await c.query(
      `INSERT INTO transactions (family_id,actor_id,type,scope,amount,category,source_wallet_id,dest_wallet_id,note,occurred_at)
       VALUES ($1,$2,'transfer',$3,$4,'🔁 Chuyển tiền cho nhau',$5,$6,$7,now()) RETURNING id`,
      [familyId, t.from_user_id, scope, Number(t.amount), t.source_wallet_id, t.dest_wallet_id, t.note || '']);
    await c.query("UPDATE pending_transfers SET status='confirmed', decided_at=now(), transaction_id=$1 WHERE id=$2",
      [tx.rows[0].id, id]);
    await audit(c, familyId, user.id, 'transfer', id, 'confirm', 'family',
      `Đã xác nhận nhận ${fmtVND(t.amount)}`);
    return { ok: true, status: 'confirmed' };
  });
}

// ---------- Loans: cho mượn / đi mượn (không phải thu/chi) ----------
async function loanTx(c, familyId, user, loan, amount, walletId, kind) {
  // kind: 'out' money leaves wallet, 'in' money enters wallet.
  // Category starts with 🤝 so monthlyTotals excludes it from thu/chi.
  const labels = {
    lent: { out: '🤝 Cho mượn', in: '🤝 Thu lại tiền cho mượn' },
    borrowed: { in: '🤝 Đi mượn', out: '🤝 Trả tiền đã mượn' },
  };
  const { rows } = await c.query(
    `INSERT INTO transactions (family_id,actor_id,type,scope,amount,category,source_wallet_id,note)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [familyId, user.id, kind === 'in' ? 'income' : 'expense', loan.scope, amount,
     labels[loan.direction][kind], walletId, loan.person]);
  return rows[0].id;
}
// Money leaving for a loan (cho mượn / trả tiền đã mượn) can be ticked
// across wallets like expenses and debt repayment: first ticked wallet is
// drained first. Also blocks overdrawing a single wallet, which the first
// loan version allowed. Returns [{ w, take }] covering the full amount.
async function loanOutflowParts(c, familyId, actor, walletIds, amount) {
  const wallets = await loadWallets(c, familyId);
  const ids = [...new Set((walletIds || []).filter(Boolean))];
  if (!ids.length) throw new HttpError(400, 'Tick ít nhất một ví để trừ tiền');
  let remaining = amount;
  const parts = [];
  for (const wid of ids) {
    const w = wallets.find((x) => x.id === wid);
    if (!w || !canUseWallet(actor, w)) throw new HttpError(403, 'Bạn không có quyền dùng ví này');
    const bal = await walletBalanceNow(c, w);
    const take = Math.min(Math.max(bal, 0), remaining);
    if (take > 0) parts.push({ w, take });
    remaining -= take;
    if (remaining <= 0) break;
  }
  if (remaining > 0) {
    const total = amount - remaining;
    throw new HttpError(400,
      `Các ví đã tick không đủ tiền. Tổng khả dụng: ${fmtVND(total)}.`,
      { amount: `Các ví đã tick không đủ tiền. Tổng khả dụng: ${fmtVND(total)}` });
  }
  return parts;
}
async function loanInflowWallet(c, familyId, actor, walletId) {
  const wallets = await loadWallets(c, familyId);
  const w = wallets.find((x) => x.id === walletId);
  if (!w || !canUseWallet(actor, w)) throw new HttpError(403, 'Bạn không có quyền dùng ví này');
  return w;
}
export async function createLoan(req, body) {
  const { user, actor, familyId } = await requireMember(req);
  await ensureDebtTables();
  const direction = body.direction === 'borrowed' ? 'borrowed' : 'lent';
  const scope = body.scope === 'personal' ? 'personal' : 'family';
  const person = String(body.person || '').trim();
  const amount = Number(body.totalAmount || 0);
  if (!person) throw new HttpError(400, 'Nhập tên người mượn / cho mượn');
  if (!(amount > 0)) throw new HttpError(400, 'Nhập số tiền mượn');
  if (scope === 'family' && actor.role === 'child')
    throw new HttpError(403, 'Trẻ em không tạo được khoản mượn chung');
  return withTx(async (c) => {
    // Validate wallets before inserting so a shortfall leaves no loan behind.
    const outParts = direction === 'lent'
      ? await loanOutflowParts(c, familyId, actor,
          Array.isArray(body.walletIds) && body.walletIds.length ? body.walletIds : [body.walletId], amount)
      : null;
    const inWallet = direction === 'borrowed'
      ? await loanInflowWallet(c, familyId, actor, body.walletId) : null;
    const { rows } = await c.query(
      `INSERT INTO loans (family_id,owner_id,scope,direction,person,total_amount,wallet_id,loan_date,due_date,note,created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [familyId, scope === 'personal' ? user.id : null, scope, direction, person, amount,
       outParts ? outParts[0].w.id : inWallet.id, body.loanDate || null, body.dueDate || null,
       body.note || '', user.id]);
    const loan = rows[0];
    const txIds = [];
    if (outParts) {
      for (const p of outParts) txIds.push(await loanTx(c, familyId, user, loan, p.take, p.w.id, 'out'));
    } else {
      txIds.push(await loanTx(c, familyId, user, loan, amount, inWallet.id, 'in'));
    }
    await c.query('UPDATE loans SET initial_tx_ids=$1 WHERE id=$2', [JSON.stringify(txIds), loan.id]);
    await audit(c, familyId, user.id, 'loan', loan.id, 'create', scope,
      `${direction === 'lent' ? 'Cho' : 'Đi'} mượn ${person} ${fmtVND(amount)}`);
    return { loan: { ...loan, total_amount: num(loan.total_amount), paid: 0, remaining: amount } };
  });
}
async function loadLoan(client, familyId, id, user) {
  const { rows } = await client.query(
    'SELECT * FROM loans WHERE id=$1 AND family_id=$2 AND deleted_at IS NULL', [id, familyId]);
  const loan = rows[0];
  if (!loan || (loan.scope === 'personal' && loan.owner_id !== user.id))
    throw new HttpError(404, 'Không tìm thấy khoản mượn');
  return { ...loan, total_amount: num(loan.total_amount) };
}
export async function repayLoan(req, id, body) {
  const { user, actor, familyId } = await requireMember(req);
  await ensureDebtTables();
  const amount = Number(body.amount || 0);
  if (!(amount > 0)) throw new HttpError(400, 'Nhập số tiền');
  return withTx(async (c) => {
    const loan = await loadLoan(c, familyId, id, user);
    const { rows: paidRows } = await c.query(
      'SELECT COALESCE(SUM(amount),0) AS paid FROM loan_repayments WHERE loan_id=$1', [id]);
    const remaining = loan.total_amount - Number(paidRows[0].paid);
    if (amount > remaining) throw new HttpError(400, `Số tiền vượt quá còn lại ${fmtVND(remaining)}`);
    if (loan.direction === 'borrowed') {
      // Trả bớt: tick nhiều ví như trả nợ, ví tick trước trừ trước.
      const parts = await loanOutflowParts(c, familyId, actor,
        Array.isArray(body.walletIds) && body.walletIds.length ? body.walletIds : [body.walletId], amount);
      for (const p of parts) {
        const txId = await loanTx(c, familyId, user, loan, p.take, p.w.id, 'out');
        await c.query(
          `INSERT INTO loan_repayments (loan_id,family_id,actor_id,amount,wallet_id,transaction_id,note)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [id, familyId, user.id, p.take, p.w.id, txId, body.note || '']);
      }
    } else {
      const w = await loanInflowWallet(c, familyId, actor, body.walletId);
      const txId = await loanTx(c, familyId, user, loan, amount, w.id, 'in');
      await c.query(
        `INSERT INTO loan_repayments (loan_id,family_id,actor_id,amount,wallet_id,transaction_id,note)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [id, familyId, user.id, amount, w.id, txId, body.note || '']);
    }
    await audit(c, familyId, user.id, 'loan', id, 'repay', loan.scope,
      `${loan.direction === 'lent' ? 'Thu lại' : 'Trả'} ${fmtVND(amount)} · ${loan.person}`);
    return { ok: true };
  });
}
export async function updateLoan(req, id, body) {
  const { user, familyId } = await requireMember(req);
  await ensureDebtTables();
  return withTx(async (c) => {
    const loan = await loadLoan(c, familyId, id, user);
    const { rows } = await c.query(
      `UPDATE loans SET person=$1,total_amount=$2,due_date=$3,note=$4 WHERE id=$5 RETURNING *`,
      [String(body.person || loan.person).trim(),
       Number(body.totalAmount || loan.total_amount),
       body.dueDate || null, body.note || '', id]);
    return { loan: rows[0] };
  });
}
export async function deleteLoan(req, id) {
  const { user, familyId } = await requireMember(req);
  await ensureDebtTables();
  return withTx(async (c) => {
    const loan = await loadLoan(c, familyId, id, user);
    const { rows: reps } = await c.query(
      'SELECT transaction_id FROM loan_repayments WHERE loan_id=$1', [id]);
    for (const r of reps) {
      if (r.transaction_id) await c.query('DELETE FROM transactions WHERE id=$1', [r.transaction_id]);
    }
    const initialIds = Array.isArray(loan.initial_tx_ids) ? loan.initial_tx_ids : [];
    if (initialIds.length) {
      await c.query('DELETE FROM transactions WHERE family_id=$1 AND id = ANY($2::uuid[])',
        [familyId, initialIds]);
    } else {
      await c.query(
        `DELETE FROM transactions WHERE family_id=$1 AND category LIKE '🤝%' AND note=$2 AND amount=$3`,
        [familyId, loan.person, loan.total_amount]);
    }
    await c.query('DELETE FROM loans WHERE id=$1', [id]);
    return { ok: true };
  });
}
