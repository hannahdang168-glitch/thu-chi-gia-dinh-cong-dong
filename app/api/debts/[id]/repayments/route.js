import { json, fail, createRepayment } from '@/lib/server.js';
export const dynamic='force-dynamic';
export async function POST(req,{params}){ try{ const {id}=await params; const body=await req.json().catch(()=>({})); return json(await createRepayment(req,id,body),201); }catch(e){ return fail(e);} }
