import { json, fail, forgotPassword } from '@/lib/server.js';
export const dynamic = 'force-dynamic';
export async function POST(req) { try { const body = await req.json().catch(() => ({})); return json(await forgotPassword(body)); } catch (e) { return fail(e); } }
