import { json, fail, getState, sessionCookie } from '@/lib/server.js';
export const dynamic = 'force-dynamic';
export async function GET(req) {
  try {
    const state = await getState(req);
    return json(state, 200, state.user?.id ? sessionCookie(state.user.id) : undefined);
  } catch (e) { return fail(e); }
}
