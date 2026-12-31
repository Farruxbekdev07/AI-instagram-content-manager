import { SignIn } from "@clerk/nextjs";
import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { AfterHydration } from "@/features/account/after-hydration";

export const dynamic = "force-dynamic";

export default async function SignInPage() {
  if ((await auth()).userId) redirect("/dashboard");
  return <main className="grid min-h-screen place-items-center bg-canvas p-5"><AfterHydration><SignIn forceRedirectUrl="/dashboard" fallbackRedirectUrl="/dashboard" signUpUrl="/sign-up" signUpForceRedirectUrl="/dashboard" signUpFallbackRedirectUrl="/dashboard" /></AfterHydration></main>;
}
