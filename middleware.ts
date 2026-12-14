import { NextRequest, NextResponse } from "next/server";
import { authCookieName, verifyLoginToken } from "./lib/auth";
export async function middleware(req:NextRequest) {
 const path=req.nextUrl.pathname;
 if(path==="/login"||path==="/api/auth/login")return NextResponse.next();
 if(!await verifyLoginToken(req.cookies.get(authCookieName)?.value)){
  if(path.startsWith("/api/"))return NextResponse.json({error:"Unauthorized"},{status:401});
  return NextResponse.redirect(new URL("/login",req.url));
 }
 const res=NextResponse.next();res.headers.set("Cache-Control","no-store, max-age=0");res.headers.set("X-Content-Type-Options","nosniff");res.headers.set("Referrer-Policy","no-referrer");return res;
}
export const config={matcher:["/((?!_next/static|_next/image|favicon.ico).*)"]};