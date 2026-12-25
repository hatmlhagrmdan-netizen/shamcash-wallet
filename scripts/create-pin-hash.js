const crypto = require("node:crypto");

if (!process.stdin.isTTY || !process.stdin.setRawMode) {
  process.stderr.write("شغّل هذا الأمر من نافذة طرفية تفاعلية." + String.fromCharCode(10));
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
  process.stdout.write(String.fromCharCode(10));
  if (!/^[0-9]{4}$/.test(pin)) {
    process.stderr.write("يجب أن يتكون الرمز من أربعة أرقام بالضبط." + String.fromCharCode(10));
    process.exitCode = 1;
    return;
  }
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pin, salt, 64);
  process.stdout.write("ADMIN_PIN_HASH=scrypt$" + salt.toString("hex") + "$" + hash.toString("hex") + String.fromCharCode(10));
  pin = "";
}

input.on("data", (chunk) => {
  for (const character of chunk) {
    const code = character.charCodeAt(0);
    if (code === 3) {
      process.stdout.write(String.fromCharCode(10) + "تم الإلغاء." + String.fromCharCode(10));
      process.exit(1);
    }
    if (code === 13 || code === 10) {
      finish();
      return;
    }
    if (code === 8 || code === 127) {
      pin = pin.slice(0, -1);
      continue;
    }
    if (code >= 48 && code <= 57 && pin.length < 4) pin += character;
  }
});