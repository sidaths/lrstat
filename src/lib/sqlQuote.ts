export function sqlQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}
