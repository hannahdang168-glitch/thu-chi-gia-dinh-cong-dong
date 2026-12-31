import { json, fail, undoDeleteTransaction } from '@/lib/server.js';
export const dynamic='force-dynamic';
export async function POST(req,{params}){ try{ const {id}=await params; return json(await undoDeleteTransaction(req,id)); }catch(e){ return fail(e);} }
