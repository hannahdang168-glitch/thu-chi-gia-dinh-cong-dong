import { json, fail, deleteMyAccount, clearCookie } from '@/lib/server.js';
export const dynamic = 'force-dynamic';
export async function POST(req) { try { const body = await req.json().catch(() => ({})); const r = await deleteMyAccount(req, body); return json(r, 200, clearCookie); } catch (e) { return fail(e); } }
