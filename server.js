const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { TsaApiClient } = require("./integrations/tsa-api-readonly/src/tsa-client");

const PUBLIC_DIR = path.join(__dirname, "public");
const SESSION_COOKIE = "shamcash_dashboard_session";
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const READ_CACHE_TTL_MS = 31 * 1000;
const MAX_BODY_BYTES = 16 * 1024;

function parseCookies(header) {
  const result = {};
  for (const part of String(header || "").split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) result[key] = decodeURIComponent(value);
  }
  return result;
}

function safeEqualText(left, right) {
  const a = Buffer.from(String(left || ""));
  const b = Buffer.from(String(right || ""));
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

function verifyPassword(password, encodedHash) {
  if (typeof password !== "string" || typeof encodedHash !== "string") return false;
  const parts = encodedHash.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  if (!/^[a-f0-9]{32,128}$/i.test(parts[1]) || !/^[a-f0-9]{64,256}$/i.test(parts[2])) return false;
  try {
    const salt = Buffer.from(parts[1], "hex");
    const expected = Buffer.from(parts[2], "hex");
    const actual = crypto.scryptSync(password, salt, expected.length);
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

function isSameOrigin(req) {
  const origin = req.headers.origin;
  const host = req.headers.host;
  if (!origin || !host) return false;
  try {
    const parsed = new URL(origin);
    return (parsed.protocol === "https:" || parsed.protocol === "http:") &&
      parsed.host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}

function securityHeaders(res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
  res.setHeader("Cache-Control", "no-store");
}

function sendJson(res, status, value, extraHeaders = {}) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    ...extraHeaders
  });
  res.end(JSON.stringify(value));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    let size = 0;
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      size += Buffer.byteLength(chunk);
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error("حجم الطلب أكبر من المسموح."), { statusCode: 413 }));
        req.destroy();
        return;
      }
      body += chunk;
    });
    req.on("end", () => {
      if (!body) return resolve({});
      try {
        const parsed = JSON.parse(body);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          return reject(Object.assign(new Error("صيغة البيانات غير صحيحة."), { statusCode: 400 }));
        }
        resolve(parsed);
      } catch {
        reject(Object.assign(new Error("تعذر قراءة بيانات الطلب."), { statusCode: 400 }));
      }
    });
    req.on("error", reject);
  });
}

function createWalletServer(options = {}) {
  const env = options.env || process.env;
  const sessions = new Map();
  const loginAttempts = new Map();
  const readCache = new Map();
  const injectedClient = options.tsaClient || null;

  function getTsaClient() {
    if (injectedClient) return injectedClient;
    if (!env.TSA_API_KEY || !env.TSA_ACCOUNT_ADDRESS) return null;
    return new TsaApiClient({
      apiKey: env.TSA_API_KEY,
      accountAddress: env.TSA_ACCOUNT_ADDRESS
    });
  }

  function getSession(req) {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (!token) return null;
    const session = sessions.get(token);
    if (!session) return null;
    if (session.expiresAt <= Date.now()) {
      sessions.delete(token);
      return null;
    }
    return { token, ...session };
  }

  function clearSessionCookie(res) {
    const secure = env.COOKIE_SECURE === "true" || env.NODE_ENV === "production";
    res.setHeader("Set-Cookie", SESSION_COOKIE + "=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0" + (secure ? "; Secure" : ""));
  }

  function createSessionCookie(res, token) {
    const secure = env.COOKIE_SECURE === "true" || env.NODE_ENV === "production";
    res.setHeader("Set-Cookie", SESSION_COOKIE + "=" + token + "; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800" + (secure ? "; Secure" : ""));
  }

  function allowLogin(ip) {
    const now = Date.now();
    const current = loginAttempts.get(ip);
    if (!current || current.resetAt <= now) {
      loginAttempts.set(ip, { count: 1, resetAt: now + 15 * 60 * 1000 });
      return true;
    }
    if (current.count >= 5) return false;
    current.count += 1;
    return true;
  }

  async function cachedRead(key, loader) {
    const existing = readCache.get(key);
    if (existing && existing.value !== undefined && existing.expiresAt > Date.now()) {
      return existing.value;
    }
    if (existing && existing.promise) return existing.promise;
    const promise = Promise.resolve().then(loader).then((value) => {
      readCache.set(key, { value, expiresAt: Date.now() + READ_CACHE_TTL_MS });
      return value;
    }).catch((error) => {
      readCache.delete(key);
      throw error;
    });
    readCache.set(key, { promise, expiresAt: 0 });
    return promise;
  }

  async function readOnlyResult(client, key, method) {
    try {
      const data = await cachedRead(key, () => client[method]());
      return { ok: true, data };
    } catch (error) {
      return {
        ok: false,
        error: error && error.message ? error.message : "تعذر الحصول على البيانات.",
        retryAfter: error && error.retryAfter ? error.retryAfter : null,
        status: error && error.status ? error.status : null
      };
    }
  }

  async function serveStatic(req, res, pathname) {
    const requested = pathname === "/" ? "/index.html" : pathname;
    let decoded;
    try {
      decoded = decodeURIComponent(requested);
    } catch {
      sendJson(res, 400, { ok: false, error: "مسار غير صالح." });
      return;
    }
    const filePath = path.resolve(PUBLIC_DIR, "." + decoded);
    if (!filePath.startsWith(PUBLIC_DIR + path.sep)) {
      sendJson(res, 403, { ok: false, error: "غير مسموح." });
      return;
    }
    fs.readFile(filePath, (error, contents) => {
      if (error) {
        sendJson(res, 404, { ok: false, error: "الصفحة غير موجودة." });
        return;
      }
      const extension = path.extname(filePath);
      const types = {
        ".html": "text/html; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".js": "text/javascript; charset=utf-8",
        ".svg": "image/svg+xml",
        ".png": "image/png",
        ".ico": "image/x-icon"
      };
      res.writeHead(200, {
        "Content-Type": types[extension] || "application/octet-stream",
        "Cache-Control": extension === ".html" ? "no-store" : "public, max-age=300"
      });
      res.end(contents);
    });
  }

  const server = http.createServer(async (req, res) => {
    securityHeaders(res);
    let url;
    try {
      url = new URL(req.url, "http://localhost");
    } catch {
      sendJson(res, 400, { ok: false, error: "عنوان الطلب غير صالح." });
      return;
    }

    const pathname = url.pathname;

    if (req.method === "GET" && pathname === "/api/health") {
      sendJson(res, 200, {
        ok: true,
        service: "shamcash-wallet-dashboard",
        adminConfigured: Boolean(env.ADMIN_PIN_HASH),
        tsaConfigured: Boolean(env.TSA_API_KEY && env.TSA_ACCOUNT_ADDRESS)
      });
      return;
    }

    if (req.method === "GET" && pathname === "/api/me") {
      const session = getSession(req);
      sendJson(res, 200, {
        authenticated: Boolean(session),
        username: session ? session.username : null,
        setupRequired: !env.ADMIN_PIN_HASH
      });
      return;
    }

    if (req.method === "POST" && pathname === "/api/auth/pin") {
      if (!isSameOrigin(req)) {
        sendJson(res, 403, { ok: false, error: "تم رفض الطلب غير الصادر من نفس الموقع." });
        return;
      }
      if (!env.ADMIN_PIN_HASH) {
        sendJson(res, 503, { ok: false, error: "لم يتم إعداد رمز دخول المحفظة على الخادم." });
        return;
      }
      const ip = req.socket.remoteAddress || "unknown";
      if (!allowLogin(ip)) {
        sendJson(res, 429, { ok: false, error: "تم إيقاف محاولات الدخول مؤقتاً. حاول بعد 15 دقيقة." });
        return;
      }
      let body;
      try {
        body = await readJson(req);
      } catch (error) {
        sendJson(res, error.statusCode || 400, { ok: false, error: error.message });
        return;
      }
      const pin = String(body.pin || "");
      const pinValid = /^[0-9]{4}$/.test(pin);
      if (!pinValid || !verifyPassword(pin, env.ADMIN_PIN_HASH)) {
        sendJson(res, 401, { ok: false, error: "رمز الدخول غير صحيح." });
        return;
      }
      loginAttempts.delete(ip);
      const token = crypto.randomBytes(32).toString("base64url");
      sessions.set(token, {
        username: "مالك المحفظة",
        expiresAt: Date.now() + SESSION_TTL_MS
      });
      createSessionCookie(res, token);
      sendJson(res, 200, { ok: true, username: "مالك المحفظة" });
      return;
    }

    if (req.method === "POST" && pathname === "/api/auth/logout") {
      if (!isSameOrigin(req)) {
        sendJson(res, 403, { ok: false, error: "تم رفض الطلب غير الصادر من نفس الموقع." });
        return;
      }
      const session = getSession(req);
      if (session) sessions.delete(session.token);
      clearSessionCookie(res);
      sendJson(res, 200, { ok: true });
      return;
    }

    if (pathname.startsWith("/api/")) {
      const session = getSession(req);
      if (!session) {
        sendJson(res, 401, { ok: false, error: "يلزم تسجيل الدخول أولاً." });
        return;
      }
      if (req.method === "POST" && !isSameOrigin(req)) {
        sendJson(res, 403, { ok: false, error: "تم رفض الطلب غير الصادر من نفس الموقع." });
        return;
      }

      if (req.method === "GET" && pathname === "/api/wallet/receive-details") {
        const address = String(env.SHAM_CASH_RECEIVE_ADDRESS || "").trim();
        sendJson(res, 200, {
          ok: true,
          configured: Boolean(address),
          address: address || null
        });
        return;
      }

      if (req.method === "POST" && pathname === "/api/wallet/transfer") {
        sendJson(res, 403, {
          ok: false,
          code: "DEMO_BALANCE_NOT_TRANSFERABLE",
          error: "لا يمكن تحويل رصيد العرض التجريبي. يجب أن يكون المبلغ ممولاً ومثبتاً في الحساب الحقيقي لدى المزوّد. لم يتم إرسال أي طلب مالي."
        });
        return;
      }

      const client = getTsaClient();
      if (pathname === "/api/provider/status" && req.method === "GET") {
        if (!client) {
          sendJson(res, 503, { ok: false, error: "لم تُضبط بيانات ربط TSA على الخادم." });
          return;
        }
        const result = await readOnlyResult(client, "provider-status", "status");
        sendJson(res, result.ok ? 200 : 502, result);
        return;
      }

      if (pathname === "/api/provider/accounts" && req.method === "GET") {
        if (!client) {
          sendJson(res, 503, { ok: false, error: "لم تُضبط بيانات ربط TSA على الخادم." });
          return;
        }
        const result = await readOnlyResult(client, "provider-accounts", "accounts");
        sendJson(res, result.ok ? 200 : 502, result);
        return;
      }

      if (pathname === "/api/wallet/overview" && req.method === "GET") {
        if (!client) {
          sendJson(res, 503, { ok: false, error: "أضف مفتاح TSA وعنوان الحساب إلى إعدادات الخادم لقراءة الرصيد الحقيقي." });
          return;
        }
        const results = await Promise.all([
          readOnlyResult(client, "wallet-balance", "balance"),
          readOnlyResult(client, "wallet-incoming", "incomingLogs"),
          readOnlyResult(client, "wallet-outgoing", "outgoingLogs")
        ]);
        sendJson(res, 200, {
          ok: true,
          source: "TSA API",
          refreshedAt: new Date().toISOString(),
          balance: results[0],
          incoming: results[1],
          outgoing: results[2]
        });
        return;
      }

      if (pathname === "/api/wallet/transaction" && req.method === "GET") {
        if (!client) {
          sendJson(res, 503, { ok: false, error: "لم تُضبط بيانات ربط TSA على الخادم." });
          return;
        }
        const transactionId = String(url.searchParams.get("tx") || "").trim();
        if (!transactionId || transactionId.length > 120) {
          sendJson(res, 400, { ok: false, error: "أدخل رقم عملية صحيحاً." });
          return;
        }
        const key = "transaction-" + transactionId;
        try {
          const data = await cachedRead(key, () => client.findTransaction(transactionId));
          sendJson(res, 200, { ok: true, data });
        } catch (error) {
          sendJson(res, 502, {
            ok: false,
            error: error && error.message ? error.message : "تعذر البحث عن العملية.",
            retryAfter: error && error.retryAfter ? error.retryAfter : null
          });
        }
        return;
      }

      if (pathname === "/api/wallet/recipient/verify" && req.method === "POST") {
        if (!client) {
          sendJson(res, 503, { ok: false, error: "لم تُضبط بيانات ربط TSA على الخادم." });
          return;
        }
        let body;
        try {
          body = await readJson(req);
        } catch (error) {
          sendJson(res, error.statusCode || 400, { ok: false, error: error.message });
          return;
        }
        const toAddress = String(body.toAddress || "").trim();
        if (toAddress.length < 3 || toAddress.length > 180) {
          sendJson(res, 400, { ok: false, error: "أدخل عنوان مستفيد صحيحاً." });
          return;
        }
        try {
          const data = await client.resolveRecipient(toAddress);
          sendJson(res, 200, { ok: true, data });
        } catch (error) {
          sendJson(res, 502, {
            ok: false,
            error: error && error.message ? error.message : "تعذر التحقق من المستفيد.",
            retryAfter: error && error.retryAfter ? error.retryAfter : null
          });
        }
        return;
      }

      sendJson(res, 404, { ok: false, error: "مسار الخدمة غير موجود." });
      return;
    }

    if (req.method === "GET" || req.method === "HEAD") {
      await serveStatic(req, res, pathname);
      return;
    }

    sendJson(res, 405, { ok: false, error: "طريقة الطلب غير مدعومة." });
  });

  server.requestTimeout = 20000;
  server.headersTimeout = 10000;
  return server;
}

if (require.main === module) {
  const server = createWalletServer();
  const port = Number(process.env.PORT || 8080);
  server.listen(port, "0.0.0.0", () => {
    process.stdout.write("Wallet dashboard listening on port " + port + "\n");
  });
}

module.exports = {
  createWalletServer,
  parseCookies,
  verifyPassword,
  isSameOrigin,
  SESSION_COOKIE
};