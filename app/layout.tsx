import type { Metadata } from "next";
import "./globals.css";
export const metadata:Metadata={title:"J.A.R.V.I.S. — Pair Console",description:"Private WhatsApp device pairing console"};
export default function RootLayout({children}:{children:React.ReactNode}) {
 return <html lang="en"><body>{children}</body></html>;
}