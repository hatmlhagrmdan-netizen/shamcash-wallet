const DEFAULT_BASE_URL = "https://tsa-api.com/api/v1";

class TsaApiError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "TsaApiError";
    this.status = details.status ?? null;
    this.retryAfter = details.retryAfter ?? null;
    this.providerCode = details.providerCode ?? null;
  }
}

class TsaApiClient {
  constructor({
    apiKey,
    accountAddress,
    baseUrl = DEFAULT_BASE_URL,
    fetchImpl = globalThis.fetch,
    timeoutMs = 15000,
  }) {
    if (!apiKey || typeof apiKey !== "string") {
      throw new TypeError("TSA_API_KEY مطلوب على الخادم.");
    }
    if (!accountAddress || typeof accountAddress !== "string") {
      throw new TypeError("TSA_ACCOUNT_ADDRESS مطلوب.");
    }
    if (typeof fetchImpl !== "function") {
      throw new TypeError("بيئة التشغيل تحتاج إلى fetch أو fetchImpl.");
    }
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1) {
      throw new TypeError("timeoutMs يجب أن يكون عدداً صحيحاً موجباً.");
    }

    this.apiKey = apiKey;
    this.accountAddress = accountAddress;
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
  }

  async request(method, params = {}) {
    const url = new URL(this.baseUrl);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null) {
        url.searchParams.set(key, String(value));
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await this.fetchImpl(url, {
        method,
        headers: {
          "X-Api-Key": this.apiKey,
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        signal: controller.signal,
      });

      let body;
      try {
        body = await response.json();
      } catch {
        throw new TsaApiError("استجابة TSA ليست بصيغة JSON.", {
          status: response.status,
        });
      }

      if (!response.ok || body?.success === false) {
        const retryAfter =
          Number(response.headers?.get?.("Retry-After") || body?.retry_after || 0) || null;
        throw new TsaApiError(
          body?.error || `فشل طلب TSA برمز ${response.status}`,
          {
            status: response.status,
            retryAfter,
            providerCode: body?.code ?? null,
          },
        );
      }

      return body;
    } catch (error) {
      if (error instanceof TsaApiError) throw error;
      if (error?.name === "AbortError") {
        throw new TsaApiError("انتهت مهلة الاتصال بمزوّد TSA.");
      }
      throw new TsaApiError("تعذر الاتصال بمزوّد TSA.");
    } finally {
      clearTimeout(timer);
    }
  }

  status() {
    return this.request("GET", { resource: "status" });
  }

  accounts() {
    return this.request("GET", { resource: "accounts", action: "list" });
  }

  balance() {
    return this.request("GET", {
      resource: "shamcash",
      action: "balance",
      account_address: this.accountAddress,
    });
  }

  incomingLogs() {
    return this.request("GET", {
      resource: "shamcash",
      action: "logs",
      account_address: this.accountAddress,
    });
  }

  outgoingLogs() {
    return this.request("GET", {
      resource: "shamcash",
      action: "outgoing_logs",
      account_address: this.accountAddress,
    });
  }

  findTransaction(transactionId) {
    if (!transactionId) throw new TypeError("رقم العملية مطلوب.");
    return this.request("GET", {
      resource: "shamcash",
      action: "find_tx",
      account_address: this.accountAddress,
      tx: transactionId,
    });
  }

  resolveRecipient(toAddress) {
    if (!toAddress) throw new TypeError("عنوان المستفيد مطلوب.");
    return this.request("GET", {
      resource: "shamcash",
      action: "resolve",
      account_address: this.accountAddress,
      to_address: toAddress,
    });
  }

  // حاجز أمان محلي: لا يرسل أي طلب تحويل إلى المزوّد.
  transfer() {
    throw new TsaApiError("التحويل معطّل في هذه النسخة. لم يُرسل أي طلب مالي.", {
      providerCode: "TRANSFER_DISABLED",
    });
  }
}

module.exports = { TsaApiClient, TsaApiError };
