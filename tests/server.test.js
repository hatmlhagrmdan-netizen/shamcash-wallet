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

function passwordHash(password) {
  const salt = crypto.randomBytes(16);
  return "scrypt$" + salt.toString("hex") + "$" +
    crypto.scryptSync(password, salt, 64).toString("hex");
}

test("يتحقق من كلمة المرور المشفرة دون تخزينها كنص", () => {
  const hash = passwordHash("correct horse battery");
  assert.equal(verifyPassword("correct horse battery", hash), true);
  assert.equal(verifyPassword("wrong password", hash), false);
  assert.equal(verifyPassword("correct horse battery", "plain-text"), false);
});

test("يحلل ملفات تعريف الارتباط", () => {
  const values = parseCookies("a=one; " + SESSION_COOKIE + "=secret-token; theme=light");
  assert.equal(values.a, "one");
  assert.equal(values[SESSION_COOKIE], "secret-token");
  assert.equal(values.theme, "light");
});

test("يرفض طلبات التغيير من مصدر مختلف", () => {
  assert.equal(isSameOrigin({ headers: { origin: "https://wallet.example", host: "wallet.example" } }), true);
  assert.equal(isSameOrigin({ headers: { origin: "https://attacker.example", host: "wallet.example" } }), false);
  assert.equal(isSameOrigin({ headers: { host: "wallet.example" } }), false);
});

test("يعرض صفحة الواجهة وفحص الصحة دون كشف أسرار", async (t) => {
  const server = createWalletServer({ env: { NODE_ENV: "test" } });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = "http://127.0.0.1:" + server.address().port;

  const page = await fetch(base + "/");
  assert.equal(page.status, 200);
  assert.match(await page.text(), /محفظتي/);

  const health = await fetch(base + "/api/health");
  const body = await health.json();
  assert.equal(body.ok, true);
  assert.equal(body.adminConfigured, false);
  assert.equal(body.tsaConfigured, false);
  assert.equal(Object.prototype.hasOwnProperty.call(body, "apiKey"), false);
});

test("يمنع التحويل حتى بعد تسجيل الدخول ولا يستدعي المزوّد", async (t) => {
  let transferCalled = false;
  const fakeClient = {
    balance: async () => ({ success: true, data: { balances: [] } }),
    incomingLogs: async () => ({ success: true, data: [] }),
    outgoingLogs: async () => ({ success: true, data: [] }),
    transfer: async () => { transferCalled = true; }
  };
  const env = {
    NODE_ENV: "test",
    ADMIN_USERNAME: "admin",
    ADMIN_PASSWORD_HASH: passwordHash("a very long test password")
  };
  const server = createWalletServer({ env, tsaClient: fakeClient });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = "http://127.0.0.1:" + server.address().port;

  const login = await fetch(base + "/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: base },
    body: JSON.stringify({ username: "admin", password: "a very long test password" })
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie").split(";")[0];

  const transfer = await fetch(base + "/api/wallet/transfer", {
    method: "POST",
    headers: { Origin: base, Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ toAddress: "destination", amount: 100000 })
  });
  const result = await transfer.json();
  assert.equal(transfer.status, 403);
  assert.equal(result.code, "TRANSFER_DISABLED");
  assert.equal(transferCalled, false);
});

test("يمرر رقم العملية المطلوب إلى مزوّد الخدمة", async (t) => {
  let queriedTransaction = null;
  const fakeClient = {
    findTransaction: async (id) => {
      queriedTransaction = id;
      return { success: true, data: { found: true, transaction: { tx: id } } };
    }
  };
  const env = {
    NODE_ENV: "test",
    ADMIN_USERNAME: "admin",
    ADMIN_PASSWORD_HASH: passwordHash("another long test password")
  };
  const server = createWalletServer({ env, tsaClient: fakeClient });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = "http://127.0.0.1:" + server.address().port;

  const login = await fetch(base + "/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: base },
    body: JSON.stringify({ username: "admin", password: "another long test password" })
  });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const response = await fetch(base + "/api/wallet/transaction?tx=TX-7788", {
    headers: { Cookie: cookie }
  });
  const data = await response.json();

  assert.equal(response.status, 200);
  assert.equal(queriedTransaction, "TX-7788");
  assert.equal(data.data.data.transaction.tx, "TX-7788");
});
