import { json, fail, changePassword } from '@/lib/server.js';
export const dynamic = 'force-dynamic';
export async function POST(req) {
  try {
    const body = await req.json().catch(() => ({}));
    return json(await changePassword(req, body));
  } catch (e) { return fail(e); }
}
