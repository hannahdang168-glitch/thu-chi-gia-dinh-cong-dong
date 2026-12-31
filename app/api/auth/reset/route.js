import { json, fail, resetPassword } from '@/lib/server.js';
export const dynamic = 'force-dynamic';
export async function POST(req) { try { const body = await req.json().catch(() => ({})); return json(await resetPassword(body)); } catch (e) { return fail(e); } }
