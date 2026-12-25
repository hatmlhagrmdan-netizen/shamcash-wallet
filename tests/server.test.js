const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const {
  createWalletServer,
  parseCookies,
  verifyPassword,
  isSameOrigin,
  SESSION_COOKIE
} = require("../server");

function pinHash(pin) {
  const salt = crypto.randomBytes(16);
  return "scrypt$" + salt.toString("hex") + "$" +
    crypto.scryptSync(pin, salt, 64).toString("hex");
}

async function startServer(t, env, tsaClient) {
  const server = createWalletServer({ env, tsaClient });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return "http://127.0.0.1:" + server.address().port;
}

async function loginWithPin(base, pin) {
  return fetch(base + "/api/auth/pin", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: base },
    body: JSON.stringify({ pin })
  });
}

test("يتحقق من رمز الدخول المشتق دون تخزينه كنص", () => {
  const hash = pinHash("4826");
  assert.equal(verifyPassword("4826", hash), true);
  assert.equal(verifyPassword("1111", hash), false);
  assert.equal(verifyPassword("4826", "plain-text"), false);
});

test("يحلل ملفات تعريف الارتباط", () => {
  const values = parseCookies("a=one; " + SESSION_COOKIE + "=secret-token; theme=dark");
  assert.equal(values.a, "one");
  assert.equal(values[SESSION_COOKIE], "secret-token");
  assert.equal(values.theme, "dark");
});

test("يرفض طلبات التغيير من مصدر مختلف", () => {
  assert.equal(isSameOrigin({ headers: { origin: "https://wallet.example", host: "wallet.example" } }), true);
  assert.equal(isSameOrigin({ headers: { origin: "https://attacker.example", host: "wallet.example" } }), false);
  assert.equal(isSameOrigin({ headers: { host: "wallet.example" } }), false);
});

test("يعرض شاشة PIN وفحص الصحة دون كشف أسرار", async t => {
  const base = await startServer(t, { NODE_ENV: "test" });
  const page = await fetch(base + "/");
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /قم بإدخال رمز PIN/);
  assert.match(html, /هذا الرمز ليس رمز شام كاش/);
  const health = await fetch(base + "/api/health");
  const body = await health.json();
  assert.equal(body.ok, true);
  assert.equal(body.adminConfigured, false);
  assert.equal(body.tsaConfigured, false);
  assert.equal(Object.prototype.hasOwnProperty.call(body, "apiKey"), false);
});

test("يسمح بتسجيل الدخول برمز المحفظة الصحيح فقط", async t => {
  const pin = "4826";
  const env = {
    NODE_ENV: "test",
    ADMIN_PIN_HASH: pinHash(pin)
  };
  const base = await startServer(t, env);
  const success = await loginWithPin(base, pin);
  assert.equal(success.status, 200);
  assert.match(success.headers.get("set-cookie"), /HttpOnly/);
  const wrong = await loginWithPin(base, "1111");
  assert.equal(wrong.status, 401);
  const malformed = await loginWithPin(base, "123");
  assert.equal(malformed.status, 401);
});

test("يمنع تحويل الرصيد التجريبي إلى أموال حقيقية حتى بعد تسجيل الدخول", async t => {
  let transferCalled = false;
  const fakeClient = {
    balance: async () => ({ success: true, data: { balances: [] } }),
    incomingLogs: async () => ({ success: true, data: [] }),
    outgoingLogs: async () => ({ success: true, data: [] }),
    transfer: async () => { transferCalled = true; }
  };
  const env = { NODE_ENV: "test", ADMIN_PIN_HASH: pinHash("4826") };
  const base = await startServer(t, env, fakeClient);
  const login = await loginWithPin(base, "4826");
  const cookie = login.headers.get("set-cookie").split(";")[0];

  const transfer = await fetch(base + "/api/wallet/transfer", {
    method: "POST",
    headers: { Origin: base, Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ toAddress: "destination", amount: 1000000, currency: "SYP" })
  });
  const result = await transfer.json();
  assert.equal(transfer.status, 403);
  assert.equal(result.code, "DEMO_BALANCE_NOT_TRANSFERABLE");
  assert.equal(transferCalled, false);
});

test("لا يعرض عنوان استقبال لم تتم إضافته إلى إعدادات الخادم", async t => {
  const env = { NODE_ENV: "test", ADMIN_PIN_HASH: pinHash("4826") };
  const base = await startServer(t, env);
  const login = await loginWithPin(base, "4826");
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const response = await fetch(base + "/api/wallet/receive-details", { headers: { Cookie: cookie } });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.configured, false);
  assert.equal(body.address, null);
});

test("يعرض عنوان الاستقبال العام الذي تم ضبطه فقط", async t => {
  const env = {
    NODE_ENV: "test",
    ADMIN_PIN_HASH: pinHash("4826"),
    SHAM_CASH_RECEIVE_ADDRESS: "TEST-PUBLIC-RECEIVE-ADDRESS"
  };
  const base = await startServer(t, env);
  const login = await loginWithPin(base, "4826");
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const response = await fetch(base + "/api/wallet/receive-details", { headers: { Cookie: cookie } });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.configured, true);
  assert.equal(body.address, "TEST-PUBLIC-RECEIVE-ADDRESS");
});

test("يمرر رقم العملية المطلوب إلى مزوّد الخدمة", async t => {
  let queriedTransaction = null;
  const fakeClient = {
    findTransaction: async id => {
      queriedTransaction = id;
      return { success: true, data: { found: true, transaction: { tx: id } } };
    }
  };
  const env = { NODE_ENV: "test", ADMIN_PIN_HASH: pinHash("4826") };
  const base = await startServer(t, env, fakeClient);
  const login = await loginWithPin(base, "4826");
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const response = await fetch(base + "/api/wallet/transaction?tx=TX-7788", {
    headers: { Cookie: cookie }
  });
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(queriedTransaction, "TX-7788");
  assert.equal(data.data.data.transaction.tx, "TX-7788");
});


test("يرفض تحويل رصيد العرض بالليرة والدولار دون استدعاء المزوّد", async t => {
  let transferCalls = 0;
  const fakeClient = {
    transfer: async () => { transferCalls += 1; }
  };
  const env = { NODE_ENV: "test", ADMIN_PIN_HASH: pinHash("4826") };
  const base = await startServer(t, env, fakeClient);
  const login = await loginWithPin(base, "4826");
  const cookie = login.headers.get("set-cookie").split(";")[0];

  for (const payment of [
    { amount: 1000000, currency: "SYP" },
    { amount: 20000, currency: "USD" }
  ]) {
    const response = await fetch(base + "/api/wallet/transfer", {
      method: "POST",
      headers: { Origin: base, Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ toAddress: "real-wallet-address", ...payment })
    });
    const data = await response.json();
    assert.equal(response.status, 403);
    assert.equal(data.code, "DEMO_BALANCE_NOT_TRANSFERABLE");
    assert.match(data.error, /رصيد العرض التجريبي/);
  }
  assert.equal(transferCalls, 0);
});
