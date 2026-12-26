import type { Metadata } from "next";
import { ClerkProvider } from "@clerk/nextjs";
import "./globals.css";
export const metadata: Metadata = {
 title: { default: "Studio — Your AI content workspace", template: "%s · Studio" },
 description: "Turn a content idea into an editable caption, carousel outline, or Reel script. Create in Uzbek, Russian, or English and keep your drafts in one workspace.",
 applicationName: "Studio",
 keywords: ["Instagram content studio", "AI content ideas", "Reel scripts", "creator workflow"],
 openGraph: { type: "website", title: "Studio — Your AI content workspace", description: "Find an angle, shape it into content, and keep every draft in one studio.", siteName: "Studio", locale: "en_US" },
 twitter: { card: "summary", title: "Studio — Your AI content workspace", description: "Find an angle, shape it into content, and keep every draft in one studio." },
};
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
 return <html lang="en"><body><ClerkProvider signInForceRedirectUrl="/dashboard" signUpForceRedirectUrl="/dashboard" signInFallbackRedirectUrl="/dashboard" signUpFallbackRedirectUrl="/dashboard">{children}</ClerkProvider></body></html>;
}
