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

test("يقرأ الرصيد بطلب GET ومفتاح في الترويسة", async () => {
  const client = new TsaApiClient({
    apiKey: "test-key",
    accountAddress: "test-account",
    fetchImpl: fakeFetch({
      resource: "shamcash",
      action: "balance",
      account_address: "test-account",
    }),
  });
  const result = await client.balance();
  assert.equal(result.success, true);
});

test("يتحقق من المستفيد دون تنفيذ تحويل", async () => {
  const client = new TsaApiClient({
    apiKey: "test-key",
    accountAddress: "source-account",
    fetchImpl: fakeFetch({
      resource: "shamcash",
      action: "resolve",
      account_address: "source-account",
      to_address: "destination-account",
    }),
  });
  await client.resolveRecipient("destination-account");
});

test("يرفض التحويل محلياً ولا يستدعي الشبكة", () => {
  let called = false;
  const client = new TsaApiClient({
    apiKey: "test-key",
    accountAddress: "test-account",
    fetchImpl: async () => {
      called = true;
      throw new Error("يجب ألا يُستدعى");
    },
  });
  assert.throws(() => client.transfer(), (error) => {
    assert.ok(error instanceof TsaApiError);
    assert.equal(error.providerCode, "TRANSFER_DISABLED");
    return true;
  });
  assert.equal(called, false);
});
