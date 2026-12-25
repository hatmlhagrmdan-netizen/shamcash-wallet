const crypto = require("node:crypto");

if (!process.stdin.isTTY || !process.stdin.setRawMode) {
  process.stderr.write("شغّل هذا الأمر من نافذة طرفية تفاعلية.\n");
  process.exit(1);
}

const input = process.stdin;
let password = "";
let confirmed = false;

process.stdout.write("أدخل كلمة مرور المدير (12 محرفاً على الأقل): ");
input.setRawMode(true);
input.resume();
input.setEncoding("utf8");

function finish() {
  if (confirmed) return;
  confirmed = true;
  input.setRawMode(false);
  input.pause();
  process.stdout.write("\n");
  if (password.length < 12) {
    process.stderr.write("كلمة المرور قصيرة؛ استخدم 12 محرفاً على الأقل.\n");
    process.exitCode = 1;
    return;
  }
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  process.stdout.write("ADMIN_PASSWORD_HASH=scrypt$" + salt.toString("hex") + "$" + hash.toString("hex") + "\n");
  password = "";
}

input.on("data", (chunk) => {
  for (const character of chunk) {
    if (character === "\u0003") {
      process.stdout.write("\nتم الإلغاء.\n");
      process.exit(1);
    }
    if (character === "\r" || character === "\n") {
      finish();
      return;
    }
    if (character === "\u007f" || character === "\b") {
      password = password.slice(0, -1);
      continue;
    }
    if (character >= " " && character !== "\u007f") password += character;
  }
});