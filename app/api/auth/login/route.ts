import { NextRequest,NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";
import { authCookieName,createLoginToken } from "@/lib/auth";
function equal(a:string,b:string){const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y)}
export async function POST(req:NextRequest){
 try{const {username,password}=await req.json();if(typeof username!=="string"||typeof password!=="string"||!equal(username,env("SITE_USER"))||!equal(password,env("SITE_PASSWORD")))return NextResponse.json({error:"Incorrect username or password."},{status:401});
 const res=NextResponse.json({ok:true});res.cookies.set(authCookieName,await createLoginToken(),{httpOnly:true,secure:process.env.NODE_ENV==="production",sameSite:"strict",path:"/",maxAge:60*60*12});return res;
 }catch{return NextResponse.json({error:"Login request could not be processed."},{status:400})}
}