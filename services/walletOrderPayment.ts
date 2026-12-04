import { orderService } from "@/services/endpoints";
import AsyncStorage from "@react-native-async-storage/async-storage";

type OrderRequest = Parameters<typeof orderService.quoteOrder>[0];
type PendingPayment = {
  request: OrderRequest & { quote_id: string };
  key: string;
};
export type WalletQuote = {
  quote_id: string;
  amount: number;
  wallet_balance: number;
  expires_at: string;
};
export type WalletReceipt = {
  amount: number;
  wallet_balance: number;
  order_reference: string;
  request_id: number;
};

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("The wallet payment response was incomplete.");
  return value as Record<string, unknown>;
}

export async function hasPendingWalletPayment(
  payerId: string,
): Promise<boolean> {
  return (
    (await AsyncStorage.getItem(`wallet-order-payment:${payerId}`)) !== null
  );
}

export async function purchaseWithWallet(
  payerId: string,
  request: OrderRequest,
  confirm: (quote: WalletQuote) => Promise<boolean>,
): Promise<WalletReceipt | null> {
  const storageKey = `wallet-order-payment:${payerId}`;
  const saved = await AsyncStorage.getItem(storageKey);
  let pending: PendingPayment;
  if (saved) {
    const stored = record(JSON.parse(saved));
    const storedRequest = record(stored.request);
    if (
      typeof stored.key !== "string" ||
      typeof storedRequest.quote_id !== "string"
    ) {
      throw new Error(
        "Your pending wallet payment could not be recovered. Contact support before attempting another wallet payment.",
      );
    }
    const { quote_id, ...originalRequest } = storedRequest;
    if (JSON.stringify(originalRequest) !== JSON.stringify(request)) {
      throw new Error(
        "A previous wallet payment needs resolution. Restore its original checkout selections and retry, or contact support before starting another wallet purchase.",
      );
    }
    pending = { key: stored.key, request: { ...request, quote_id } };
  } else {
    const data = record(await orderService.quoteOrder(request));
    const amount = Number(data.amount);
    const balance = Number(data.wallet_balance);
    if (
      typeof data.quote_id !== "string" ||
      !data.quote_id ||
      data.currency !== "NGN" ||
      !Number.isSafeInteger(amount) ||
      amount <= 0 ||
      !Number.isSafeInteger(balance) ||
      balance < 0 ||
      typeof data.expires_at !== "string" ||
      !Number.isFinite(Date.parse(data.expires_at))
    ) {
      throw new Error("The server did not return a valid wallet quote.");
    }
    const quote = {
      quote_id: data.quote_id,
      amount,
      wallet_balance: balance,
      expires_at: data.expires_at,
    };
    if (balance < amount)
      throw new Error(
        "Your wallet balance is insufficient. Add funds or choose Paystack.",
      );
    if (!(await confirm(quote))) return null;
    if (Date.parse(quote.expires_at) <= Date.now())
      throw new Error("This quote has expired. Please review a new quote.");
    pending = {
      request: { ...request, quote_id: quote.quote_id },
      key: `wallet-${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`,
    };
    await AsyncStorage.setItem(storageKey, JSON.stringify(pending));
  }
  // Keep ambiguous outcomes persisted so retries use the same purchase and key.
  let response: unknown;
  try {
    response = await orderService.payWithWallet(pending.request, pending.key);
  } catch (error) {
    const err = error as {
      response?: { data?: { data?: { code?: string } } };
      data?: { data?: { code?: string }; code?: string };
    } | null;
    const code =
      err?.response?.data?.data?.code ??
      err?.data?.data?.code ??
      err?.data?.code;
    if (
      [
        "INSUFFICIENT_FUNDS",
        "QUOTE_EXPIRED_OR_CHANGED",
        "INVALID_ORDER_SELECTION",
        "WALLET_INACTIVE",
        "WALLET_NOT_FOUND",
        "RECIPIENT_FORBIDDEN",
      ].includes(code ?? "")
    ) {
      await AsyncStorage.removeItem(storageKey);
    }
    throw error;
  }
  const data = record(response);
  const amount = Number(data.amount);
  const walletBalance = Number(data.wallet_balance);
  if (
    data.payment_method !== "wallet" ||
    data.payment_status !== "paid" ||
    data.currency !== "NGN" ||
    !Number.isSafeInteger(amount) ||
    amount <= 0 ||
    !Number.isSafeInteger(walletBalance) ||
    walletBalance < 0 ||
    typeof data.order_reference !== "string" ||
    !data.order_reference ||
    typeof data.request_id !== "number" ||
    !Number.isSafeInteger(data.request_id) ||
    data.request_id <= 0
  ) {
    throw new Error(
      "Wallet payment could not be confirmed. Retry the same checkout to recover its status; do not start another purchase.",
    );
  }
  await AsyncStorage.removeItem(storageKey);
  return {
    amount,
    wallet_balance: walletBalance,
    order_reference: data.order_reference,
    request_id: data.request_id,
  };
}
