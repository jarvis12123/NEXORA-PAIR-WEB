import { NextResponse } from "next/server";
import { env } from "@/lib/env";
export const runtime="nodejs";
export async function POST(){
 try{
  const r=await fetch(`${env("WORKER_API_URL").replace(/\/$/,"")}/v1/pairing/disconnect`,{method:"POST",headers:{"Authorization":`Bearer ${env("WORKER_API_TOKEN")}`,"Content-Type":"application/json"},body:JSON.stringify({preserveSession:true}),signal:AbortSignal.timeout(12000)});
  const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||`Worker returned ${r.status}`);
  return NextResponse.json({ok:true,preserved:true});
 }catch(e){return NextResponse.json({error:e instanceof Error?e.message:"Disconnect failed"},{status:502})}
}