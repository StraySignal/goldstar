export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] ?? c)
  );
}

export function formatMs(ms: number): string {
  if (ms <= 0) return "0h";
  const hours = Math.floor(ms / 3_600_000);
  const days  = Math.floor(hours / 24);
  if (days >= 1) {
    const rem = hours % 24;
    return rem > 0 ? `${days}d ${rem}h` : `${days}d`;
  }
  return `${hours}h`;
}

export function formatLockDate(d: Date): string {
  const now     = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  return new Intl.DateTimeFormat(undefined, sameDay
    ? { hour: "2-digit", minute: "2-digit" }
    : { month: "short", day: "numeric", year: d.getFullYear() !== now.getFullYear() ? "numeric" : undefined }
  ).format(d);
}

export function formatDateTime(ms: number): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(ms));
}

/** Value for <input type="datetime-local">, in the browser's local time. */
export function toLocalInput(ms: number | null): string {
  if (!ms) return "";
  const d = new Date(ms);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}

/** Value for <input type="date">, in the browser's local time. */
export function toLocalDateInput(ms: number | null): string {
  return toLocalInput(ms).slice(0, 10);
}

export function flash(btn: HTMLButtonElement, label: string) {
  const orig = btn.dataset.label ?? btn.textContent ?? "Save";
  btn.dataset.label = orig;
  btn.textContent = label;
  btn.disabled = true;
  setTimeout(() => { btn.textContent = orig; btn.disabled = false; }, 1500);
}

export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
