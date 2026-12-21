import type { Metadata } from "next";
import { ClerkProvider } from "@clerk/nextjs";
import "./globals.css";
export const metadata: Metadata = { title: "Studio — AI Instagram Content Manager", description: "Plan, create, and improve Instagram content with AI." };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
 return <html lang="en"><body><ClerkProvider signInForceRedirectUrl="/dashboard" signUpForceRedirectUrl="/dashboard" signInFallbackRedirectUrl="/dashboard" signUpFallbackRedirectUrl="/dashboard">{children}</ClerkProvider></body></html>;
}
