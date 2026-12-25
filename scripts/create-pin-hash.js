const crypto = require("node:crypto");

if (!process.stdin.isTTY || !process.stdin.setRawMode) {
  process.stderr.write("شغّل هذا الأمر من نافذة طرفية تفاعلية.\\n");
  process.exit(1);
}

const input = process.stdin;
let pin = "";
let finished = false;

process.stdout.write("أدخل رمز دخول محفظتك المستقلة (4 أرقام): ");
input.setRawMode(true);
input.resume();
input.setEncoding("utf8");

function finish() {
  if (finished) return;
  finished = true;
  input.setRawMode(false);
  input.pause();
  process.stdout.write("\\n");
  if (!/^\\d{4}$/.test(pin)) {
    process.stderr.write("يجب أن يتكون الرمز من أربعة أرقام بالضبط.\\n");
    process.exitCode = 1;
    return;
  }
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pin, salt, 64);
  process.stdout.write("ADMIN_PIN_HASH=scrypt$" + salt.toString("hex") + "$" + hash.toString("hex") + "\\n");
  pin = "";
}

input.on("data", (chunk) => {
  for (const character of chunk) {
    if (character === "\\u0003") {
      process.stdout.write("\\nتم الإلغاء.\\n");
      process.exit(1);
    }
    if (character === "\\r" || character === "\\n") {
      finish();
      return;
    }
    if (character === "\\u007f" || character === "\\b") {
      pin = pin.slice(0, -1);
      continue;
    }
    if (/^\\d$/.test(character) && pin.length < 4) pin += character;
  }
});