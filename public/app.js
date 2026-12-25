const loginView = document.getElementById("login-view");
const appView = document.getElementById("app-view");
const loginForm = document.getElementById("login-form");
const loginMessage = document.getElementById("login-message");
const setupNote = document.getElementById("setup-note");
const loginSubmit = document.getElementById("login-submit");
const connectionPill = document.getElementById("connection-pill");
const connectionLabel = document.getElementById("connection-label");
const balanceList = document.getElementById("balance-list");
const balanceCaption = document.getElementById("balance-caption");
const lastUpdated = document.getElementById("last-updated");
const globalMessage = document.getElementById("global-message");

async function requestJson(url, options) {
  const response = await fetch(url, {
    credentials: "same-origin",
    cache: "no-store",
    ...options,
    headers: {
      "Accept": "application/json",
      ...(options && options.headers ? options.headers : {})
    }
  });
  let body = {};
  try { body = await response.json(); } catch {}
  if (!response.ok) {
    const error = new Error(body.error || "تعذر إكمال الطلب.");
    error.status = response.status;
    error.data = body;
    throw error;
  }
  return body;
}

function showLogin(message) {
  appView.hidden = true;
  loginView.hidden = false;
  loginMessage.textContent = message || "";
}

function showDashboard() {
  loginView.hidden = true;
  appView.hidden = false;
}

function setConnection(connected, label) {
  connectionPill.classList.toggle("connected", Boolean(connected));
  connectionLabel.textContent = label;
}

function showResult(element, message, kind) {
  element.textContent = message;
  element.classList.remove("success", "error");
  if (kind) element.classList.add(kind);
}

function currencyName(currency) {
  const code = String(currency || "").toUpperCase();
  if (code === "SYP") return "ليرة سورية";
  if (code === "USD") return "دولار أمريكي";
  if (code === "EUR") return "يورو";
  return code || "عملة غير محددة";
}

function formatAmount(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return String(value == null ? "—" : value);
  return new Intl.NumberFormat("ar-SY", { maximumFractionDigits: 2 }).format(number);
}

function payloadData(result) {
  if (!result || !result.ok) return null;
  const providerResponse = result.data;
  if (providerResponse && providerResponse.data !== undefined) return providerResponse.data;
  return providerResponse;
}

function renderBalances(result) {
  balanceList.replaceChildren();
  if (!result || !result.ok) {
    const empty = document.createElement("div");
    empty.className = "balance-empty";
    empty.textContent = result && result.error ? result.error : "تعذر قراءة الرصيد من المزوّد.";
    balanceList.appendChild(empty);
    balanceCaption.textContent = "لم تصل قراءة صالحة";
    return;
  }
  const data = payloadData(result);
  let balances = data && Array.isArray(data.balances) ? data.balances : [];
  if (!balances.length && data && data.balance !== undefined) {
    balances = [{ balance: data.balance, currency: data.currency }];
  }
  if (!balances.length) {
    const empty = document.createElement("div");
    empty.className = "balance-empty";
    empty.textContent = "استجابة المزوّد لم تتضمن قائمة أرصدة قابلة للعرض.";
    balanceList.appendChild(empty);
    balanceCaption.textContent = "لا يوجد رصيد في الاستجابة";
    return;
  }
  balances.forEach((item) => {
    const card = document.createElement("div");
    card.className = "balance-item";
    const amount = document.createElement("div");
    amount.className = "balance-amount";
    amount.textContent = formatAmount(item.balance);
    const currency = document.createElement("div");
    currency.className = "balance-currency";
    currency.textContent = currencyName(item.currency);
    card.append(amount, currency);
    balanceList.appendChild(card);
  });
  balanceCaption.textContent = "القيم كما وردت في آخر استجابة من المزوّد";
}

function extractRecords(result) {
  const data = payloadData(result);
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== "object") return [];
  const keys = ["transactions", "logs", "items", "records", "history", "incoming", "outgoing"];
  for (const key of keys) {
    if (Array.isArray(data[key])) return data[key];
  }
  return [];
}

function pickValue(record, keys) {
  for (const key of keys) {
    if (record && record[key] !== undefined && record[key] !== null && record[key] !== "") return record[key];
  }
  return "";
}

function addRecordText(parent, className, value) {
  const element = document.createElement("div");
  element.className = className;
  element.textContent = String(value || "—");
  parent.appendChild(element);
}

function renderRecords(result, targetId, countId, direction) {
  const target = document.getElementById(targetId);
  const count = document.getElementById(countId);
  target.replaceChildren();
  if (!result || !result.ok) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = result && result.error ? result.error : "تعذر قراءة السجل.";
    target.appendChild(empty);
    count.textContent = "—";
    return;
  }
  const records = extractRecords(result);
  count.textContent = String(records.length);
  if (!records.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "لا توجد حركات في الاستجابة الحالية.";
    target.appendChild(empty);
    return;
  }
  records.slice(0, 12).forEach((record) => {
    const row = document.createElement("div");
    row.className = "record";
    const main = document.createElement("div");
    main.className = "record-main";
    const title = pickValue(record, direction === "incoming"
      ? ["from_name", "sender_name", "from", "name", "tx", "transaction_id"]
      : ["to_name", "recipient_name", "to", "name", "tx", "transaction_id"]);
    const date = pickValue(record, ["created_at", "date", "datetime", "timestamp"]);
    const status = pickValue(record, ["status", "state"]);
    addRecordText(main, "record-title", title || "حركة مسجلة لدى المزوّد");
    addRecordText(main, "record-meta", [date, status].filter(Boolean).join(" · ") || "تفاصيل الحركة حسب استجابة المزوّد");
    const amountBox = document.createElement("div");
    amountBox.className = "record-amount";
    const amount = pickValue(record, ["amount", "value"]);
    const currency = pickValue(record, ["currency"]);
    amountBox.textContent = amount === "" ? "—" : formatAmount(amount) + " " + currencyName(currency);
    row.append(main, amountBox);
    target.appendChild(row);
  });
}

async function loadOverview() {
  globalMessage.textContent = "";
  const button = document.getElementById("refresh-button");
  button.disabled = true;
  button.textContent = "جارٍ التحديث…";
  try {
    const result = await requestJson("/api/wallet/overview");
    renderBalances(result.balance);
    renderRecords(result.incoming, "incoming-list", "incoming-count", "incoming");
    renderRecords(result.outgoing, "outgoing-list", "outgoing-count", "outgoing");
    const allGood = result.balance.ok && result.incoming.ok && result.outgoing.ok;
    setConnection(allGood, allGood ? "متصل بالمزوّد" : "بيانات جزئية");
    const timestamp = new Date(result.refreshedAt);
    const label = timestamp.toLocaleString("ar-SY");
    lastUpdated.textContent = "آخر قراءة: " + label;
    document.getElementById("footer-time").textContent = label;
    if (!allGood) globalMessage.textContent = "بعض الاستعلامات لم تكتمل. راجع تفاصيل الأقسام، فقد يفرض المزوّد فترة انتظار بين القراءات.";
  } catch (error) {
    setConnection(false, "تعذّر الاتصال");
    renderBalances({ ok: false, error: error.message });
    renderRecords({ ok: false, error: error.message }, "incoming-list", "incoming-count", "incoming");
    renderRecords({ ok: false, error: error.message }, "outgoing-list", "outgoing-count", "outgoing");
    globalMessage.textContent = error.message;
  } finally {
    button.disabled = false;
    button.innerHTML = "<span aria-hidden='true'>↻</span> تحديث البيانات";
  }
}

async function boot() {
  try {
    const me = await requestJson("/api/me");
    if (me.setupRequired) setupNote.hidden = false;
    if (me.authenticated) {
      showDashboard();
      await loadOverview();
    } else {
      showLogin("");
    }
  } catch {
    showLogin("تعذر الاتصال بالخادم. تحقق من تشغيل التطبيق.");
  }
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  loginSubmit.disabled = true;
  loginMessage.textContent = "جارٍ التحقق من بيانات الدخول…";
  try {
    await requestJson("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: document.getElementById("username").value.trim(),
        password: document.getElementById("password").value
      })
    });
    document.getElementById("password").value = "";
    showDashboard();
    await loadOverview();
  } catch (error) {
    loginMessage.textContent = error.message;
  } finally {
    loginSubmit.disabled = false;
  }
});

document.getElementById("logout-button").addEventListener("click", async () => {
  try { await requestJson("/api/auth/logout", { method: "POST" }); } catch {}
  showLogin("تم تسجيل الخروج.");
});

document.getElementById("refresh-button").addEventListener("click", loadOverview);

document.querySelectorAll("[data-scroll]").forEach((button) => {
  button.addEventListener("click", () => {
    const target = document.getElementById(button.dataset.scroll);
    if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
  });
});

document.getElementById("transaction-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const resultBox = document.getElementById("transaction-result");
  const tx = document.getElementById("transaction-id").value.trim();
  showResult(resultBox, "جارٍ الاستعلام من المزوّد…");
  try {
    const result = await requestJson("/api/wallet/transaction?tx=" + encodeURIComponent(tx));
    const data = result.data && result.data.data ? result.data.data : result.data;
    const found = data && (data.found === true || data.transaction);
    showResult(resultBox, found ? "أعاد المزوّد نتيجة لهذه العملية. راجع بياناتها في سجل الحساب." : "لم يؤكد المزوّد وجود العملية في الاستجابة.", found ? "success" : "");
  } catch (error) {
    showResult(resultBox, error.message, "error");
  }
});

document.getElementById("recipient-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const resultBox = document.getElementById("recipient-result");
  const toAddress = document.getElementById("recipient-address").value.trim();
  showResult(resultBox, "جارٍ التحقق من عنوان المستفيد…");
  try {
    const result = await requestJson("/api/wallet/recipient/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ toAddress })
    });
    const data = result.data && result.data.data ? result.data.data : result.data;
    const displayName = data && (data.name || data.full_name || data.to_name);
    showResult(resultBox, displayName ? "تمت إعادة بيانات المستفيد: " + displayName : "وصل رد من المزوّد. لم يتم إرسال أي مبلغ.", "success");
  } catch (error) {
    showResult(resultBox, error.message, "error");
  }
});

boot();