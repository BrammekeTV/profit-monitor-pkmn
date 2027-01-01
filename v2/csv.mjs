// Lists as a file for Excel: semicolons and decimal commas, the way Dutch Excel reads them.
export function csvText(head, rows) {
  const cell = value => {
    if (value === null || value === undefined) return '';
    if (typeof value === 'number') return String(Math.round(value * 100) / 100).replace('.', ',');
    // Text that starts like a formula would be calculated by Excel.
    const text = String(value).replace(/^(?=[=+\-@\t\r])/, "'");
    return /[";\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return [head, ...rows].map(row => row.map(cell).join(';')).join('\r\n');
}

export function downloadCsv(name, head, rows) {
  const url = URL.createObjectURL(new Blob([`\ufeff${csvText(head, rows)}`], { type: 'text/csv;charset=utf-8' }));
  Object.assign(document.createElement('a'), { href: url, download: `${name}-${new Date().toLocaleDateString('sv-SE')}.csv` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
