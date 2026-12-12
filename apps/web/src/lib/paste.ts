/** Should a paste be treated as an upload? Office apps put a PICTURE of the copied cells or words next to the text: that is a text
 *  paste, not a file. A copied file may carry its own name as text, which is still a file. */
export function isFilePaste(files: { name: string; type: string }[], text: string): boolean {
  if (!files.length) return false;
  const t = text.trim();
  if (!t || files.some((f) => !f.type.startsWith("image/"))) return true;
  return t.split(/\r?\n/).every((line) => files.some((f) => line.trim().endsWith(f.name)));
}
const stamp = (d: Date) => { const p = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}.${p(d.getSeconds())}`; };
/** Screenshots all arrive as "image.png", which would ask "replace the other image.png?" every time: give each a dated name. */
export function pastedName(name: string, index: number, when: Date): string {
  const m = /^image\.(png|jpe?g|gif|webp|bmp)$/i.exec(name);
  return m ? `Pasted image ${stamp(when)}${index ? ` (${index + 1})` : ""}.${m[1]!.toLowerCase()}` : name;
}
export function pastedFiles(data: DataTransfer | null, when = new Date()): File[] {
  const files = [...(data?.files ?? [])];
  if (!isFilePaste(files, data?.getData("text/plain") ?? "")) return [];
  return files.map((f, i) => { const n = pastedName(f.name, i, when); return n === f.name ? f : new File([f], n, { type: f.type }); });
}
