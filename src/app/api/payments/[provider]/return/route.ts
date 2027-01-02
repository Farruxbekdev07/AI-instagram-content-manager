import { z } from "zod";

/**
 * Where a payment page sends the customer back. Some do it with a POST from their
 * own site, which a page refuses and which carries no session, so this turns it
 * into an ordinary visit. Nothing in the request is believed or read.
 */
function back(request: Request): Response {
  const order = z.uuid().safeParse(new URL(request.url).searchParams.get("order"));
  return new Response(null, { status: 303, headers: { location: order.success ? `/billing?order=${order.data}` : "/billing", "cache-control": "no-store" } });
}

export { back as GET, back as POST };
