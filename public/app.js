const loginView = document.getElementById("login-view");
const appView = document.getElementById("app-view");
const loginMessage = document.getElementById("login-message");
const setupNote = document.getElementById("setup-note");
const pinCells = [...document.querySelectorAll(".pin-cell")];
const pinKeypad = document.getElementById("pin-keypad");
const toast = document.getElementById("toast");

const DEMO_BALANCES = Object.freeze({ SYP: 1000000, USD: 20000 });
let enteredPin = "";
let selectedCurrency = "SYP";
let amountCurrency = "SYP";
let balanceHidden = false;
let latestOverview = null;
let receiveAddress = "";
let activeHistoryFilter = "all";
let toastTimer = null;

async function requestJson(url, options = {}) {
  const response = await fetch(url, {
    credentials: "same-origin",
    cache: "no-store",
    ...options,
    headers: {
      Accept: "application/json",
      ...(options.headers || {})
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

function notify(message) {
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2600);
}

function setPinMessage(message, isError = true) {
  loginMessage.textContent = message || "";
  loginMessage.style.color = isError ? "#e28b91" : "#8cc9a9";
}

function paintPinCells() {
  pinCells.forEach((cell, index) => {
    cell.classList.toggle("filled", index < enteredPin.length);
  });
}

function clearPin(message = "") {
  enteredPin = "";
  paintPinCells();
  setPinMessage(message);
}

async function submitPin() {
  if (enteredPin.length !== 4) return;
  pinKeypad.querySelectorAll("button").forEach(button => button.disabled = true);
  setPinMessage("جارٍ التحقق من رمز دخول محفظتك…", false);
  try {
    await requestJson("/api/auth/pin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin: enteredPin })
    });
    enteredPin = "";
    loginView.hidden = true;
    appView.hidden = false;
    paintPinCells();
    await loadOverview();
    await loadReceiveDetails();
    showScreen("home-screen");
  } catch (error) {
    clearPin(error.message);
  } finally {
    pinKeypad.querySelectorAll("button").forEach(button => button.disabled = false);
  }
}

pinKeypad.addEventListener("click", event => {
  const button = event.target.closest("button[data-pin]");
  if (!button || button.disabled) return;
  const key = button.dataset.pin;
  if (key === "clear") {
    clearPin();
    return;
  }
  if (key === "delete") {
    enteredPin = enteredPin.slice(0, -1);
    paintPinCells();
    setPinMessage("");
    return;
  }
  if (/^[0-9]$/.test(key) && enteredPin.length < 4) {
    enteredPin += key;
    paintPinCells();
    setPinMessage("", false);
    if (enteredPin.length === 4) submitPin();
  }
});

function showScreen(screenId) {
  document.querySelectorAll(".screen").forEach(screen => {
    screen.classList.toggle("active", screen.id === screenId);
  });
  document.querySelectorAll(".nav-item").forEach(button => {
    button.classList.toggle("active", button.dataset.screen === screenId);
  });
  window.scrollTo({ top: 0, behavior: "smooth" });
}

document.querySelectorAll("[data-screen]").forEach(button => {
  button.addEventListener("click", () => {
    showScreen(button.dataset.screen);
    if (button.dataset.screen === "receive-screen") loadReceiveDetails();
    if (button.dataset.screen === "transfers-screen") renderHistory();
  });
});

function formatAmount(value, currency) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  return new Intl.NumberFormat("ar-SY", {
    maximumFractionDigits: currency === "SYP" ? 0 : 2
  }).format(number);
}

function updateDemoBalance() {
  const amount = DEMO_BALANCES[selectedCurrency];
  const value = balanceHidden ? "••••••" : formatAmount(amount, selectedCurrency);
  document.getElementById("demo-balance").textContent = value;
  document.getElementById("demo-currency").textContent =
    selectedCurrency === "SYP" ? "SYP · ليرة سورية" : "USD · دولار أمريكي";
}

document.querySelectorAll(".currency-option").forEach(button => {
  button.addEventListener("click", () => {
    selectedCurrency = button.dataset.currency;
    document.querySelectorAll(".currency-option").forEach(item =>
      item.classList.toggle("active", item === button)
    );
    updateDemoBalance();
  });
});

document.getElementById("visibility-button").addEventListener("click", () => {
  balanceHidden = !balanceHidden;
  updateDemoBalance();
  document.getElementById("visibility-button").setAttribute(
    "aria-label", balanceHidden ? "إظهار الرصيد" : "إخفاء الرصيد"
  );
});

function getPayloadData(result) {
  if (!result || !result.ok) return null;
  const providerResponse = result.data;
  if (providerResponse && providerResponse.data !== undefined) return providerResponse.data;
  return providerResponse;
}

function renderProviderBalance(result) {
  const target = document.getElementById("provider-balance");
  target.replaceChildren();
  if (!result || !result.ok) {
    const empty = document.createElement("div");
    empty.className = "empty-activity";
    empty.textContent = result && result.error ? result.error : "لم تصل قراءة فعلية من المزوّد.";
    target.appendChild(empty);
    return;
  }
  const data = getPayloadData(result);
  let balances = data && Array.isArray(data.balances) ? data.balances : [];
  if (!balances.length && data && data.balance !== undefined) {
    balances = [{ balance: data.balance, currency: data.currency }];
  }
  if (!balances.length) {
    const empty = document.createElement("div");
    empty.className = "empty-activity";
    empty.textContent = "استجابة المزوّد لا تتضمن رصيداً قابلاً للعرض.";
    target.appendChild(empty);
    return;
  }
  balances.forEach(item => {
    const box = document.createElement("div");
    box.className = "live-balance-item";
    const amount = document.createElement("strong");
    amount.textContent = formatAmount(item.balance, item.currency);
    const currency = document.createElement("small");
    currency.textContent = item.currency || "عملة غير محددة";
    box.append(amount, currency);
    target.appendChild(box);
  });
}

function extractRecords(result) {
  const data = getPayloadData(result);
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== "object") return [];
  for (const key of ["transactions", "logs", "items", "records", "history", "incoming", "outgoing"]) {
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

function recordDirection(record, fallback) {
  const value = String(pickValue(record, ["type", "direction", "kind", "transaction_type"])).toLowerCase();
  if (["in", "incoming", "received", "deposit", "وارد"].includes(value)) return "incoming";
  if (["out", "outgoing", "sent", "withdraw", "صادر"].includes(value)) return "outgoing";
  return fallback;
}

function makeActivityItem(record, direction) {
  const row = document.createElement("article");
  row.className = "activity-item";
  const main = document.createElement("div");
  const name = document.createElement("div");
  name.className = "activity-name";
  name.textContent = String(pickValue(record, ["from_name", "sender_name", "to_name", "recipient_name", "name", "from", "to", "tx", "transaction_id"]) || "حركة مسجلة لدى المزوّد");
  const meta = document.createElement("div");
  meta.className = "activity-meta";
  const date = pickValue(record, ["created_at", "date", "datetime", "timestamp"]);
  const tx = pickValue(record, ["tx", "transaction_id", "id"]);
  meta.textContent = [date, tx ? "رقم " + tx : ""].filter(Boolean).join(" · ") || "تفاصيل حسب استجابة المزوّد";
  main.append(name, meta);
  const amount = document.createElement("div");
  amount.className = "activity-amount " + direction;
  const rawAmount = pickValue(record, ["amount", "value"]);
  const currency = pickValue(record, ["currency"]);
  const prefix = direction === "incoming" ? "+ " : "− ";
  amount.textContent = rawAmount === "" ? "—" : prefix + formatAmount(rawAmount, currency) + " " + String(currency || "");
  row.append(main, amount);
  return row;
}

function allProviderRecords() {
  if (!latestOverview) return [];
  const incoming = extractRecords(latestOverview.incoming).map(record => ({record,direction:"incoming"}));
  const outgoing = extractRecords(latestOverview.outgoing).map(record => ({record,direction:"outgoing"}));
  return incoming.concat(outgoing).sort((a,b) => {
    const at = Date.parse(pickValue(a.record, ["created_at", "date", "datetime"]) || "") || 0;
    const bt = Date.parse(pickValue(b.record, ["created_at", "date", "datetime"]) || "") || 0;
    return bt - at;
  });
}

function renderHomeActivity() {
  const target = document.getElementById("home-activity");
  target.replaceChildren();
  const records = allProviderRecords().slice(0,3);
  if (!records.length) {
    const empty = document.createElement("div");
    empty.className = "empty-activity";
    empty.textContent = "لا توجد حركات فعلية بعد. لن نعرض عمليات غير موجودة في سجل المزوّد.";
    target.appendChild(empty);
    return;
  }
  records.forEach(item => target.appendChild(makeActivityItem(item.record,item.direction)));
}

function renderHistory() {
  const target = document.getElementById("history-list");
  target.replaceChildren();
  const records = allProviderRecords().filter(item =>
    activeHistoryFilter === "all" || item.direction === activeHistoryFilter
  );
  if (!records.length) {
    const empty = document.createElement("div");
    empty.className = "empty-activity";
    empty.textContent = "لا توجد حركات في السجل الحالي من المزوّد.";
    target.appendChild(empty);
    return;
  }
  records.forEach(item => target.appendChild(makeActivityItem(item.record,item.direction)));
}

document.querySelectorAll("[data-history]").forEach(button => {
  button.addEventListener("click", () => {
    activeHistoryFilter = button.dataset.history;
    document.querySelectorAll("[data-history]").forEach(tab =>
      tab.classList.toggle("active", tab === button)
    );
    renderHistory();
  });
});

async function loadOverview() {
  const refresh = document.getElementById("refresh-button");
  refresh.disabled = true;
  refresh.textContent = "جارٍ التحديث…";
  try {
    const result = await requestJson("/api/wallet/overview");
    latestOverview = result;
    renderProviderBalance(result.balance);
    renderHomeActivity();
    renderHistory();
    const connected = Boolean(result.balance && result.balance.ok);
    const status = document.getElementById("provider-status");
    status.textContent = connected ? "متصل" : "بيانات غير مكتملة";
    status.classList.toggle("connected", connected);
    const stamp = new Date(result.refreshedAt || Date.now()).toLocaleString("ar-SY");
    document.getElementById("provider-updated").textContent = "آخر قراءة: " + stamp;
    notify(connected ? "تم تحديث بيانات الحساب المرتبط." : "لم تكتمل قراءة الرصيد الفعلي.");
  } catch (error) {
    latestOverview = null;
    renderProviderBalance({ok:false,error:error.message});
    renderHomeActivity();
    renderHistory();
    const status = document.getElementById("provider-status");
    status.textContent = error.status === 503 ? "غير مهيأ" : "تعذر الاتصال";
    status.classList.remove("connected");
    document.getElementById("provider-updated").textContent = error.message;
  } finally {
    refresh.disabled = false;
    refresh.textContent = "تحديث ↻";
  }
}

async function loadReceiveDetails() {
  const addressBox = document.getElementById("receive-address");
  const copyButton = document.getElementById("copy-receive-address");
  try {
    const result = await requestJson("/api/wallet/receive-details");
    receiveAddress = result.configured && result.address ? result.address : "";
    addressBox.textContent = receiveAddress || "لم يتم إعداد عنوان استقبال عام بعد.";
    copyButton.disabled = !receiveAddress;
  } catch {
    receiveAddress = "";
    addressBox.textContent = "تعذر قراءة بيانات الاستقبال من الخادم.";
    copyButton.disabled = true;
  }
}

document.getElementById("copy-receive-address").addEventListener("click", async () => {
  if (!receiveAddress) return;
  try {
    await navigator.clipboard.writeText(receiveAddress);
    notify("تم نسخ عنوان الاستقبال.");
  } catch {
    notify("تعذر النسخ تلقائياً؛ حدد العنوان وانسخه يدوياً.");
  }
});

document.getElementById("refresh-button").addEventListener("click", loadOverview);
document.getElementById("refresh-incoming").addEventListener("click", async () => {
  await loadOverview();
  notify("تمت محاولة تحديث سجل الوارد من المزوّد.");
});

document.getElementById("verify-recipient").addEventListener("click", async () => {
  const resultBox = document.getElementById("recipient-result");
  const toAddress = document.getElementById("recipient-address").value.trim();
  if (toAddress.length < 3) {
    resultBox.textContent = "أدخل عنوان مستفيد صحيحاً.";
    resultBox.className = "result-box error";
    return;
  }
  resultBox.textContent = "جارٍ طلب التحقق من المزوّد…";
  resultBox.className = "result-box";
  try {
    const result = await requestJson("/api/wallet/recipient/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ toAddress })
    });
    const data = result.data && result.data.data ? result.data.data : result.data;
    const name = data && (data.name || data.full_name || data.to_name);
    resultBox.textContent = name ? "أعاد المزوّد اسم المستفيد: " + name : "وصل رد من المزوّد. لم يتم إرسال أي مبلغ.";
    resultBox.className = "result-box success";
  } catch (error) {
    resultBox.textContent = error.message;
    resultBox.className = "result-box error";
  }
});

document.querySelectorAll("[data-amount-currency]").forEach(button => {
  button.addEventListener("click", () => {
    amountCurrency = button.dataset.amountCurrency;
    document.querySelectorAll("[data-amount-currency]").forEach(item =>
      item.classList.toggle("active", item === button)
    );
  });
});

document.getElementById("preview-transfer").addEventListener("click", () => {
  const amount = Number(document.getElementById("demo-amount").value);
  const recipient = document.getElementById("recipient-address").value.trim();
  const box = document.getElementById("transfer-preview");
  const available = DEMO_BALANCES[amountCurrency];
  if (!recipient) {
    box.textContent = "أدخل عنوان المستفيد أولاً لمعاينة البيانات.";
    box.className = "result-box error";
    return;
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    box.textContent = "أدخل مبلغاً تجريبياً صحيحاً.";
    box.className = "result-box error";
    return;
  }
  if (amount > available) {
    box.textContent = "المبلغ يتجاوز الرصيد التجريبي المحدد لهذه العملة.";
    box.className = "result-box error";
    return;
  }
  const remaining = available - amount;
  box.textContent = "معاينة محلية فقط، لا تمثل رصيداً قابلاً للتحويل: " + formatAmount(amount,amountCurrency) + " " + amountCurrency +
    " إلى العنوان " + recipient + ". الرصيد التجريبي المتبقي في المعاينة: " +
    formatAmount(remaining,amountCurrency) + " " + amountCurrency +
    ". لم يُخصم أي مبلغ ولم يُرسل أي طلب إلى شام كاش.";
  box.className = "result-box success";
});

document.getElementById("transaction-form").addEventListener("submit", async event => {
  event.preventDefault();
  const resultBox = document.getElementById("transaction-result");
  const tx = document.getElementById("transaction-id").value.trim();
  resultBox.textContent = "جارٍ البحث لدى المزوّد…";
  resultBox.className = "result-box";
  try {
    const result = await requestJson("/api/wallet/transaction?tx=" + encodeURIComponent(tx));
    resultBox.textContent = "استلمنا استجابة من المزوّد لرقم العملية. راجع سجل الحساب لتفاصيلها؛ لا تعني الاستجابة وحدها نجاح التحويل.";
    resultBox.className = "result-box success";
  } catch (error) {
    resultBox.textContent = error.message;
    resultBox.className = "result-box error";
  }
});

document.getElementById("check-provider").addEventListener("click", async () => {
  const element = document.getElementById("account-provider-status");
  element.textContent = "جارٍ فحص حالة الاتصال…";
  try {
    const result = await requestJson("/api/provider/status");
    element.textContent = "أعاد المزوّد استجابة ناجحة. حالة المفتاح حسب الخدمة: " +
      (result.data && (result.data.status || result.data.message) ? (result.data.status || result.data.message) : "استجابة ناجحة");
  } catch (error) {
    element.textContent = error.message;
  }
});

document.getElementById("notification-button").addEventListener("click", () => {
  notify("لا توجد إشعارات جديدة في هذه النسخة.");
});

document.getElementById("logout-button").addEventListener("click", async () => {
  try { await requestJson("/api/auth/logout", {method:"POST"}); } catch {}
  appView.hidden = true;
  loginView.hidden = false;
  showScreen("home-screen");
  clearPin("تم تسجيل الخروج.");
});

async function boot() {
  updateDemoBalance();
  try {
    const me = await requestJson("/api/me");
    if (me.setupRequired) setupNote.hidden = false;
    if (me.authenticated) {
      loginView.hidden = true;
      appView.hidden = false;
      await loadOverview();
      await loadReceiveDetails();
    } else {
      loginView.hidden = false;
      appView.hidden = true;
    }
  } catch {
    setPinMessage("تعذر الاتصال بالخادم. تحقق من تشغيل المحفظة.");
  }
}

boot();