import { json, fail, decidePendingTransfer } from '@/lib/server.js';
export const dynamic='force-dynamic';
export async function POST(req,{params}){ try{ const {id}=await params; const body=await req.json().catch(()=>({})); return json(await decidePendingTransfer(req,id,body)); }catch(e){ return fail(e);} }
