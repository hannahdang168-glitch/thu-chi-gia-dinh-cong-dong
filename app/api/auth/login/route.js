import { json, fail, login, sessionCookie, clientIp } from '@/lib/server.js';
export const dynamic = 'force-dynamic';
export async function POST(req) { try { const body = await req.json().catch(() => ({})); body._ip = clientIp(req); const user = await login(body); return json({user}, 200, sessionCookie(user.id)); } catch (e) { return fail(e); } }
