/** Rend le tableau précédent lui-même quand rien n'a changé : le setState
 *  qui le reçoit ne provoque alors aucun rendu. */
export function reuseUnchanged<T extends { id: string }>(previous: T[], next: T[]): T[] {
  const byId = new Map(previous.map((item) => [item.id, item]))
  let identical = previous.length === next.length
  const merged = next.map((item, index) => {
    const before = byId.get(item.id)
    const kept = before !== undefined && JSON.stringify(before) === JSON.stringify(item) ? before : item
    if (kept !== previous[index]) identical = false
    return kept
  })
  return identical ? previous : merged
}

export function sameContent<T>(previous: T, next: T): T {
  return JSON.stringify(previous) === JSON.stringify(next) ? previous : next
}
