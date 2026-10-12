/** Quotes a CSV field when it contains a comma, quote or line break. */
export const csvField = (value: string | number | boolean | null | undefined) => {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export function toCsv(header: Array<string>, rows: Array<Array<string | number | boolean | null | undefined>>) {
  return [header, ...rows].map((r) => r.map(csvField).join(',')).join('\r\n');
}

/** Saves text content as a file through the browser. */
export function downloadText(filename: string, content: string, mime = 'text/csv;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
