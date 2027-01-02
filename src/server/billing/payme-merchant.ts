import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";
import { z } from "zod";
import type { Transaction } from "../db/client";
import { paymeTransactions, type PaymeTransaction } from "../db/schema";
import { logger } from "../logger";
import { paymeMode, siteUrl, toTiyin } from "./payme-config";
import type { OrderGateway, OrderOperations, PaymentProvider } from "./provider";

/**
 * Payme Merchant API: Payme calls us with JSON-RPC while the customer pays on its
 * page. https://developer.help.paycom.uz/metody-merchant-api/
 */

const CHECKOUT = { test: "https://test.paycom.uz", live: "https://checkout.paycom.uz" };
/** Payme gives up a payment that was not performed this long after it was created. */
const TIMEOUT_MS = 43_200_000;
const TIMED_OUT = 4;

const config = () => {
  const mode = paymeMode();
  const merchantId = process.env.PAYME_MERCHANT_ID?.trim();
  const key = process.env.PAYME_MERCHANT_KEY?.trim();
  return mode && key && merchantId && /^[\w-]+$/.test(merchantId) ? { mode, merchantId, key, login: process.env.PAYME_MERCHANT_LOGIN?.trim() || "Paycom" } : null;
};

const message = (ru: string, uz: string, en: string) => ({ ru, uz, en });
const ERRORS = {
  system: [-32400, message("Системная ошибка", "Tizim xatosi", "System error")],
  parse: [-32700, message("Ошибка разбора JSON", "JSON o'qilmadi", "The JSON could not be read")],
  invalid: [-32600, message("Неверный запрос", "So'rov noto'g'ri", "Invalid request")],
  method: [-32601, message("Метод не найден", "Metod topilmadi", "Method not found")],
  forbidden: [-32504, message("Недостаточно привилегий", "Ruxsat yetarli emas", "Not enough privileges")],
  amount: [-31001, message("Неверная сумма", "Summa noto'g'ri", "Wrong amount")],
  transaction: [-31003, message("Транзакция не найдена", "Tranzaksiya topilmadi", "Transaction not found")],
  impossible: [-31008, message("Невозможно выполнить операцию", "Amalni bajarib bo'lmaydi", "The operation is not possible")],
  order: [-31050, message("Заказ не найден", "Buyurtma topilmadi", "Order not found")],
  closed: [-31051, message("Заказ уже оплачен или закрыт", "Buyurtma to'langan yoki yopilgan", "The order is paid or closed")],
  busy: [-31052, message("Заказ уже оплачивается", "Buyurtma uchun to'lov ketmoqda", "The order is being paid")],
} as const;
type Failure = { error: { code: number; message: ReturnType<typeof message>; data?: string } };
type Answer = { result: Record<string, unknown> } | Failure;
/** Returned, not thrown: a timeout noticed on the way must stay recorded. */
const fail = (name: keyof typeof ERRORS, data?: string): Failure => ({ error: { code: ERRORS[name][0], message: ERRORS[name][1], ...(data === undefined ? {} : { data }) } });

const id = z.string().min(1).max(64);
const time = z.number().int().nonnegative();
// An unknown order is the customer's mistake, not a broken request, so its form is checked later.
const payment = { amount: z.number().int().positive(), account: z.looseObject({ order_id: z.unknown().optional() }) };
const PARAMS = {
  CheckPerformTransaction: z.object(payment),
  CreateTransaction: z.object({ id, time, ...payment }),
  PerformTransaction: z.object({ id }),
  CancelTransaction: z.object({ id, reason: z.number().int().nullish() }),
  CheckTransaction: z.object({ id }),
  GetStatement: z.object({ from: time, to: time }),
};
type Params<K extends keyof typeof PARAMS> = z.infer<(typeof PARAMS)[K]>;
const requestSchema = z.object({ method: z.string(), params: z.record(z.string(), z.unknown()) });

const byId = (transactionId: string) => eq(paymeTransactions.id, transactionId);
const update = async (tx: Transaction, row: PaymeTransaction, values: Partial<PaymeTransaction>) => (await tx.update(paymeTransactions).set(values).where(byId(row.id)).returning())[0];

/** The transaction with its order locked, so that two calls about one order follow each other. Late ones are canceled here. */
async function open(orders: OrderOperations, tx: Transaction, transactionId: string): Promise<PaymeTransaction | null> {
  const [known] = await tx.select({ orderId: paymeTransactions.orderId }).from(paymeTransactions).where(byId(transactionId));
  if (!known || !(await orders.find(known.orderId))) return null;
  const [row] = await tx.select().from(paymeTransactions).where(byId(transactionId));
  return expire(tx, row);
}

const expire = async (tx: Transaction, row: PaymeTransaction) =>
  row.state === 1 && Date.now() - row.paymeTime > TIMEOUT_MS ? update(tx, row, { state: -1, reason: TIMED_OUT, cancelTime: Date.now() }) : row;

/** The order if Payme may begin a payment of this amount for it. */
async function payableOrder(orders: OrderOperations, { amount, account }: Params<"CheckPerformTransaction">) {
  const orderId = z.uuid().safeParse(account.order_id);
  const order = orderId.success ? await orders.find(orderId.data) : null;
  if (!order) return fail("order", "order_id");
  if (toTiyin(order.amountUzs) !== amount) return fail("amount");
  return order.payable ? order : fail("closed", "order_id");
}

async function paymentInProgress(tx: Transaction, orderId: string): Promise<boolean> {
  const [row] = await tx.select().from(paymeTransactions).where(and(eq(paymeTransactions.orderId, orderId), inArray(paymeTransactions.state, [1, 2])));
  return Boolean(row) && (await expire(tx, row)).state > 0;
}

const created = (row: PaymeTransaction): Answer => ({ result: { create_time: row.createTime, transaction: row.orderId, state: row.state } });
const performed = (row: PaymeTransaction): Answer => ({ result: { transaction: row.orderId, perform_time: row.performTime, state: row.state } });
const canceled = (row: PaymeTransaction): Answer => ({ result: { transaction: row.orderId, cancel_time: row.cancelTime, state: row.state } });
const details = (row: PaymeTransaction) => ({ create_time: row.createTime, perform_time: row.performTime, cancel_time: row.cancelTime, transaction: row.orderId, state: row.state, reason: row.reason });

const METHODS: { [K in keyof typeof PARAMS]: (params: Params<K>, orders: OrderOperations, tx: Transaction) => Promise<Answer> } = {
  async CheckPerformTransaction(params, orders, tx) {
    const order = await payableOrder(orders, params);
    if ("error" in order) return order;
    return (await paymentInProgress(tx, order.id)) ? fail("busy", "order_id") : { result: { allow: true } };
  },

  async CreateTransaction(params, orders, tx) {
    // First the order, which locks it: of two equal calls at once the second then finds the transaction of the first.
    const order = await payableOrder(orders, params);
    const known = await open(orders, tx, params.id);
    if (known) return known.state === 1 && known.orderId === params.account.order_id && known.amountTiyin === params.amount ? created(known) : fail("impossible");
    if ("error" in order) return order;
    if (Date.now() - params.time > TIMEOUT_MS || (await paymentInProgress(tx, order.id))) return fail("impossible");
    const [row] = await tx.insert(paymeTransactions).values({ id: params.id, orderId: order.id, amountTiyin: params.amount, paymeTime: params.time, createTime: Date.now() }).onConflictDoNothing().returning();
    return row ? created(row) : fail("impossible");
  },

  /** The money has been taken: only here are the plan or credits given. */
  async PerformTransaction(params, orders, tx) {
    const row = await open(orders, tx, params.id);
    if (!row) return fail("transaction");
    if (row.state === 2) return performed(row);
    if (row.state !== 1) return fail("impossible");
    const outcome = await orders.markPaid({ orderId: row.orderId, reference: row.id, amountUzs: row.amountTiyin / 100 });
    if (outcome !== "paid" && outcome !== "repeated") return fail("impossible");
    return performed(await update(tx, row, { state: 2, performTime: Date.now() }));
  },

  async CancelTransaction({ id: transactionId, reason = null }, orders, tx) {
    const row = await open(orders, tx, transactionId);
    if (!row) return fail("transaction");
    if (row.state < 0) return canceled(row);
    if (row.state === 2) await orders.markRefunded({ orderId: row.orderId, reference: row.id });
    return canceled(await update(tx, row, { state: row.state === 2 ? -2 : -1, reason, cancelTime: Date.now() }));
  },

  async CheckTransaction(params, orders, tx) {
    const row = await open(orders, tx, params.id);
    return row ? { result: details(row) } : fail("transaction");
  },

  async GetStatement({ from, to }, _orders, tx) {
    const rows = await tx.select().from(paymeTransactions).where(and(gte(paymeTransactions.paymeTime, from), lte(paymeTransactions.paymeTime, to))).orderBy(asc(paymeTransactions.paymeTime), asc(paymeTransactions.id));
    return { result: { transactions: rows.map((row) => ({ id: row.id, time: row.paymeTime, amount: row.amountTiyin, account: { order_id: row.orderId }, ...details(row) })) } };
  },
};

const digest = (value: string) => createHash("sha256").update(value).digest();

function isPayme(header: string | null, { login, key }: { login: string; key: string }): boolean {
  const encoded = /^Basic +(\S+)$/i.exec(header ?? "")?.[1] ?? "";
  // Hashed, so the comparison takes as long for a wrong length.
  return timingSafeEqual(digest(Buffer.from(encoded, "base64").toString("utf8")), digest(`${login}:${key}`));
}

async function call(method: string, params: Record<string, unknown>, orders: OrderGateway): Promise<Answer> {
  if (!Object.hasOwn(METHODS, method)) return fail("method", method.slice(0, 100));
  const name = method as keyof typeof PARAMS;
  const parsed = PARAMS[name].safeParse(params);
  if (!parsed.success) return fail("invalid");
  const run = METHODS[name] as (params: unknown, orders: OrderOperations, tx: Transaction) => Promise<Answer>;
  return orders.transaction((operations, tx) => run(parsed.data, operations, tx));
}

export const paymeMerchantProvider: PaymentProvider = {
  id: "payme",
  name: "Payme",
  get testOnly() { return paymeMode() !== "live"; },
  isConfigured: () => config() !== null && siteUrl("/") !== null,

  /** A link to Payme's page; nothing is sent from here. */
  async createCheckout({ id: orderId, amountUzs }) {
    const { mode, merchantId } = config()!;
    // Without the order in it: Payme's format separates by "=" and ";", and the page lists the order anyway.
    const params = `m=${merchantId};ac.order_id=${orderId};a=${toTiyin(amountUzs)};c=${siteUrl("/billing")}`;
    return { url: `${CHECKOUT[mode]}/${Buffer.from(params).toString("base64")}` };
  },

  /** Always HTTP 200, as Payme requires; problems are in the body. */
  async handleWebhook(request, orders) {
    let body: unknown;
    try {
      body = JSON.parse(await request.text());
    } catch {
      body = undefined;
    }
    const rpcId = (body as { id?: unknown } | null | undefined)?.id ?? null;
    const reply = (answer: Answer) => Response.json({ ...answer, id: typeof rpcId === "number" || typeof rpcId === "string" ? rpcId : null });
    if (!isPayme(request.headers.get("authorization"), config()!)) {
      logger.warn("payme_unauthorized");
      return reply(fail("forbidden"));
    }
    if (body === undefined) return reply(fail("parse"));
    const parsed = requestSchema.safeParse(body);
    if (!parsed.success) return reply(fail("invalid"));
    const { method, params } = parsed.data;
    try {
      const answer = await call(method, params, orders);
      logger.info("payme_call", { method: method.slice(0, 40), ...("error" in answer ? { code: answer.error.code } : {}) });
      return reply(answer);
    } catch (error) {
      logger.error("payme_call_failed", error, { method: method.slice(0, 40) });
      return reply(fail("system"));
    }
  },
};
