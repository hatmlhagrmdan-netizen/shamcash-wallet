const test = require("node:test");
const assert = require("node:assert/strict");
const { TsaApiClient, TsaApiError } = require("../src/tsa-client");

function fakeFetch(expected, payload = { success: true, data: {} }) {
  return async (url, options) => {
    assert.equal(url.origin + url.pathname, "https://tsa-api.com/api/v1");
    for (const [key, value] of Object.entries(expected)) {
      assert.equal(url.searchParams.get(key), String(value));
    }
    assert.equal(options.method, "GET");
    assert.equal(options.headers["X-Api-Key"], "test-key");
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => payload,
    };
  };
}

function makeClient(fetchImpl, options = {}) {
  return new TsaApiClient({
    apiKey: "test-key",
    accountAddress: "test-account",
    fetchImpl,
    ...options,
  });
}

test("يقرأ الرصيد بطلب GET ومفتاح في الترويسة", async () => {
  const client = makeClient(fakeFetch({
    resource: "shamcash",
    action: "balance",
    account_address: "test-account",
  }));
  const result = await client.balance();
  assert.equal(result.success, true);
});

test("يتحقق من المستفيد دون تنفيذ تحويل", async () => {
  const client = makeClient(fakeFetch({
    resource: "shamcash",
    action: "resolve",
    account_address: "source-account",
    to_address: "destination-account",
  }), { accountAddress: "source-account" });
  await client.resolveRecipient("destination-account");
});

test("يرسل جميع استعلامات القراءة إلى المسارات الصحيحة بطلب GET", async () => {
  const calls = [];
  const client = makeClient(async (url, options) => {
    calls.push({
      params: Object.fromEntries(url.searchParams.entries()),
      method: options.method,
      apiKey: options.headers["X-Api-Key"],
    });
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({ success: true }),
    };
  });

  await client.status();
  await client.accounts();
  await client.incomingLogs();
  await client.outgoingLogs();
  await client.findTransaction("tx 123");

  assert.deepEqual(calls, [
    { params: { resource: "status" }, method: "GET", apiKey: "test-key" },
    { params: { resource: "accounts", action: "list" }, method: "GET", apiKey: "test-key" },
    {
      params: { resource: "shamcash", action: "logs", account_address: "test-account" },
      method: "GET",
      apiKey: "test-key",
    },
    {
      params: { resource: "shamcash", action: "outgoing_logs", account_address: "test-account" },
      method: "GET",
      apiKey: "test-key",
    },
    {
      params: { resource: "shamcash", action: "find_tx", account_address: "test-account", tx: "tx 123" },
      method: "GET",
      apiKey: "test-key",
    },
  ]);
});

test("يرفض البحث والتحقق عند غياب المدخلات المطلوبة", () => {
  const client = makeClient(async () => {
    throw new Error("يجب ألا يُستدعى");
  });
  assert.throws(() => client.findTransaction(""), /رقم العملية مطلوب/);
  assert.throws(() => client.resolveRecipient(""), /عنوان المستفيد مطلوب/);
});

test("يعالج حد الطلبات 429 ويحفظ مهلة إعادة المحاولة", async () => {
  const client = makeClient(async () => ({
    ok: false,
    status: 429,
    headers: { get: (name) => name === "Retry-After" ? "30" : null },
    json: async () => ({ success: false, error: "تم تجاوز حد الطلبات", code: "RATE_LIMIT" }),
  }));

  await assert.rejects(client.status(), (error) => {
    assert.ok(error instanceof TsaApiError);
    assert.equal(error.status, 429);
    assert.equal(error.retryAfter, 30);
    assert.equal(error.providerCode, "RATE_LIMIT");
    return true;
  });
});

test("يتعامل مع الاستجابة غير الصالحة بصيغة JSON", async () => {
  const client = makeClient(async () => ({
    ok: false,
    status: 502,
    headers: { get: () => null },
    json: async () => { throw new Error("invalid json"); },
  }));

  await assert.rejects(client.status(), (error) => {
    assert.ok(error instanceof TsaApiError);
    assert.equal(error.status, 502);
    assert.match(error.message, /ليست بصيغة JSON/);
    return true;
  });
});

test("يتعامل مع انتهاء مهلة الاتصال", async () => {
  const client = makeClient((_url, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener("abort", () => {
      const error = new Error("aborted");
      error.name = "AbortError";
      reject(error);
    }, { once: true });
  }), { timeoutMs: 5 });

  await assert.rejects(client.status(), (error) => {
    assert.ok(error instanceof TsaApiError);
    assert.match(error.message, /انتهت مهلة الاتصال/);
    return true;
  });
});

test("يرفض التحويل محلياً ولا يستدعي الشبكة", () => {
  let called = false;
  const client = makeClient(async () => {
    called = true;
    throw new Error("يجب ألا يُستدعى");
  });

  assert.throws(() => client.transfer(), (error) => {
    assert.ok(error instanceof TsaApiError);
    assert.equal(error.providerCode, "TRANSFER_DISABLED");
    return true;
  });
  assert.equal(called, false);
});
