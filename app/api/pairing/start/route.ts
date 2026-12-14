import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { supabase } from "@/lib/supabase";
import { encrypt } from "@/lib/crypto";
import { env } from "@/lib/env";
export const runtime="nodejs";
export async function POST(req:NextRequest){
 try{
  const body=await req.json(); const method=body.method;
  if(method!=="qr"&&method!=="code")return NextResponse.json({error:"method must be qr or code"},{status:400});
  const phone=typeof body.phone==="string"?body.phone.replace(/\D/g,""):"";
  if(method==="code"&&(!/^[1-9]\d{9,14}$/.test(phone)))return NextResponse.json({error:"Enter a valid international phone number without +."},{status:400});
  const pairingId=randomUUID();
  const payload:any={id:1,pairing_id:pairingId,status:"starting",requested_method:method,qr_data:null,pairing_code:null,account_jid:null,error_message:null,created_at:new Date().toISOString(),expires_at:new Date(Date.now()+120000).toISOString(),updated_at:new Date().toISOString(),phone_ciphertext:null,phone_iv:null,phone_auth_tag:null};
  if(method==="code"){const encrypted=encrypt(phone);payload.phone_ciphertext=encrypted.ciphertext;payload.phone_iv=encrypted.iv;payload.phone_auth_tag=encrypted.auth_tag;}
  const {error}=await supabase.from("jarvis_pairing_state").upsert(payload,{onConflict:"id"});
  if(error)throw error;
  const response=await fetch(`${env("WORKER_API_URL").replace(/\/$/,"")}/v1/pairing/start`,{method:"POST",headers:{"Content-Type":"application/json","Authorization":`Bearer ${env("WORKER_API_TOKEN")}`},body:JSON.stringify({pairingId,method,phone:method==="code"?phone:undefined}),signal:AbortSignal.timeout(12000)});
  const result=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(result.error||`Worker returned ${response.status}`);
  return NextResponse.json({ok:true,pairingId});
 }catch(e){return NextResponse.json({error:e instanceof Error?e.message:"Pairing request failed"},{status:500})}
}