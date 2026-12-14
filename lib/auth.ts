import { env } from "./env";
export const authCookieName="jarvis_pair_auth";
async function signature(value:string){
 const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(env("SESSION_SECRET")),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const bytes=await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(value));
 return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
}
export async function createLoginToken(){const payload=btoa(unescape(encodeURIComponent(JSON.stringify({u:env("SITE_USER"),exp:Date.now()+1000*60*60*12})))).replace(/=/g,"").replace(/\+/g,"-").replace(/\//g,"_");return `${payload}.${await signature(payload)}`}
export async function verifyLoginToken(token:string|undefined){
 if(!token)return false;const [payload,sig]=token.split(".");if(!payload||!sig)return false;
 const expected=await signature(payload);if(expected.length!==sig.length)return false;
 let diff=0;for(let i=0;i<expected.length;i++)diff|=expected.charCodeAt(i)^sig.charCodeAt(i);if(diff!==0)return false;
 try{const raw=atob(payload.replace(/-/g,"+").replace(/_/g,"/"));const data=JSON.parse(decodeURIComponent(escape(raw)));return data.u===env("SITE_USER")&&data.exp>Date.now()}catch{return false}
}