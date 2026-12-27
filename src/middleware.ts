import { clerkMiddleware } from "@clerk/nextjs/server";
import { contentSecurityPolicy } from "@/server/security-policy";

export default clerkMiddleware({ contentSecurityPolicy: contentSecurityPolicy() });

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
};
