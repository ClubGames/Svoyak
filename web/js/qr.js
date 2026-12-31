// Генерация QR-кодов прямо в браузере (библиотека qrcode-generator, MIT).
import qrcode from "./vendor/qrcode.mjs";

/** Возвращает data-URL картинки QR-кода для строки text. */
export function makeQR(text, cellSize = 4, margin = 8) {
  try {
    const qr = qrcode(0, "M");
    qr.addData(text);
    qr.make();
    return qr.createDataURL(cellSize, margin);
  } catch {
    // Слишком длинный текст — уменьшим коррекцию.
    try {
      const qr = qrcode(0, "L");
      qr.addData(text);
      qr.make();
      return qr.createDataURL(cellSize, margin);
    } catch {
      return "";
    }
  }
}

if (typeof window !== "undefined") window.__makeQR = makeQR;
