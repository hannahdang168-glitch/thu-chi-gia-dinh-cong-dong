import { json, fail, register, sessionCookie, clientIp } from '@/lib/server.js';
export const dynamic = 'force-dynamic';
export async function POST(req) { try { const body = await req.json().catch(() => ({})); body._ip = clientIp(req); const user = await register(body); return json({user}, 201, sessionCookie(user.id)); } catch (e) { return fail(e); } }
