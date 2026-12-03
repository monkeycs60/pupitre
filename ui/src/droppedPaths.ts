function quoted(path: string): string {
  return /\s/.test(path) ? `"${path}"` : path
}

export function insertPaths(message: string, caret: number, paths: string[]): { message: string; caret: number } {
  const before = message.slice(0, caret)
  const after = message.slice(caret)
  const lead = before === '' || /\s$/.test(before) ? '' : ' '
  const trail = /^\s/.test(after) ? '' : ' '
  const inserted = `${lead}${paths.map(quoted).join(' ')}${trail}`
  return { message: `${before}${inserted}${after}`, caret: caret + inserted.length }
}
