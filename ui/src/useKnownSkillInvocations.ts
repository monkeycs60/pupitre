import { useEffect, useState } from 'react'
import { listSkills } from './api'

const FRESH_MS = 30_000
const EMPTY: ReadonlySet<string> = new Set()

/** Une seule requête pour tous les messages du fil qui citent un `$`. */
const loads = new Map<string, { at: number; invocations: Promise<ReadonlySet<string>> }>()

function loadInvocations(projectId: string | null): Promise<ReadonlySet<string>> {
  const key = projectId ?? ''
  const cached = loads.get(key)
  if (cached && Date.now() - cached.at < FRESH_MS) return cached.invocations
  const invocations = listSkills(projectId === null ? {} : { favoriteProjectId: projectId })
    .then((skills): ReadonlySet<string> => new Set(skills
      .filter((skill) => projectId === null || skill.project_id === null || skill.project_id === projectId)
      .map((skill) => skill.invocation)))
  const entry = { at: Date.now(), invocations }
  loads.set(key, entry)
  invocations.catch(() => {
    if (loads.get(key) === entry) loads.delete(key)
  })
  return invocations
}

/** Invocations des skills connus, chargées dès qu'un `$` apparaît. Sans
 *  projet, celles de tous les projets. */
export function useKnownSkillInvocations(projectId: string | null, wanted: boolean): ReadonlySet<string> {
  const key = projectId ?? ''
  const [loaded, setLoaded] = useState<{ key: string; invocations: ReadonlySet<string> } | null>(null)
  const ready = loaded?.key === key

  useEffect(() => {
    if (!wanted || ready) return
    let ignore = false
    loadInvocations(projectId)
      .then((invocations) => { if (!ignore) setLoaded({ key, invocations }) })
      .catch(() => {
        // Sans liste, aucun `$` n'est teint : le message part tel quel.
      })
    return () => { ignore = true }
  }, [wanted, ready, key, projectId])

  return ready ? loaded.invocations : EMPTY
}
