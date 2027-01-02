import Link from "next/link";

export default function PrivacyPage() {
  return <main className="mx-auto max-w-2xl px-6 py-16"><Link href="/" className="text-sm font-semibold text-brand">← Studio home</Link>
    <p className="mt-10 text-xs font-semibold uppercase tracking-[.16em] text-muted">Policy</p><h1 className="mt-2 text-4xl font-semibold tracking-tight">Privacy policy (draft)</h1>
    <p role="note" className="mt-6 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">Draft, pending legal review. It describes how the preview currently works and is not yet a final legal document.</p>
    <h2 className="mt-8 text-lg font-semibold">What the product stores</h2>
    <p className="mt-2 text-sm leading-6 text-muted">Your account name, email address and profile picture from sign-in; your creator profile; the ideas, drafts and draft versions you save; the videos you upload; and records of AI generations (your inputs, the results, the model used and its usage). If you connect Instagram: your Instagram account ID and username, an encrypted access token, and a record of what you posted from here. If plans are switched on: your plan, credit balance, how credits were used, changes made to your plan, and your orders (what, price, payment reference and dates). No card or bank details are stored.</p>
    <h2 className="mt-8 text-lg font-semibold">Services that process your data</h2>
    <p className="mt-2 text-sm leading-6 text-muted">Clerk handles sign-in. Neon hosts the database. Google Gemini receives the text you submit for generation, together with the creator profile details needed to write it. Videos are kept in private S3-compatible object storage. When you press Publish Now, or at the time you approved in the calendar, Instagram (Meta) receives the video and its caption. The application runs on a hosting provider that keeps server logs. If you buy a plan, the payment company you choose (for example Payme) receives the order number, what you buy and its price, and takes your payment details on its own page. If error monitoring is switched on, Sentry receives technical details of server errors, without your content, name or email address.</p>
    <p className="mt-2 text-sm leading-6 text-muted">Those providers have their own terms and retention periods, which this product does not control. Do not put sensitive personal information into prompts or uploads.</p>
    <h2 className="mt-8 text-lg font-semibold">Deleting your account</h2>
    <p className="mt-2 text-sm leading-6 text-muted">You can request deletion in Settings. The workspace is locked at once and can be restored for 30 days. After that, your profile, content, videos, plan and credit records and sign-in identity are removed by a scheduled job, so removal can take longer than 30 days. Copies in database backups and provider logs expire on the providers&apos; own schedules.</p>
    <h2 id="instagram" className="mt-8 text-lg font-semibold">Deleting your Instagram data</h2>
    <p className="mt-2 text-sm leading-6 text-muted">Choose Disconnect under Instagram in Settings: the access token is deleted at once and nothing more can be posted. You can also remove the app in Instagram&apos;s own settings. Your Instagram account ID, username and the record of posts are removed with your account, as described above. Posts already on Instagram stay there until you delete them in Instagram.</p>
    <h2 className="mt-8 text-lg font-semibold">What is kept</h2>
    <p className="mt-2 text-sm leading-6 text-muted">A record of the deletion request (internal identifier and dates) and AI usage and cost records (internal identifiers, model, token counts and cost; no content) and orders are kept for security and financial record-keeping.</p>
  </main>;
}
