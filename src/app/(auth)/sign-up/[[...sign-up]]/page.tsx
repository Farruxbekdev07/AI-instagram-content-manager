import { SignUp } from "@clerk/nextjs";
import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { AfterHydration } from "@/features/account/after-hydration";

export const dynamic = "force-dynamic";

export default async function SignUpPage() {
  if ((await auth()).userId) redirect("/dashboard");
  return <main className="grid min-h-screen place-items-center bg-canvas p-5"><AfterHydration><SignUp forceRedirectUrl="/dashboard" fallbackRedirectUrl="/dashboard" signInUrl="/sign-in" signInForceRedirectUrl="/dashboard" signInFallbackRedirectUrl="/dashboard" /></AfterHydration></main>;
}
