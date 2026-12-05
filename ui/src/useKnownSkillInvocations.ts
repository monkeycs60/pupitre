import { useEffect, useState } from 'react'
import { listSkills } from './api'

/** Invocations des skills connus, chargées dès qu'un `$` apparaît. */
export function useKnownSkillInvocations(projectId: string, wanted: boolean): ReadonlySet<string> {
  const [loaded, setLoaded] = useState<{ projectId: string; invocations: ReadonlySet<string> } | null>(null)
  const ready = loaded?.projectId === projectId

  useEffect(() => {
    if (!wanted || ready) return
    const controller = new AbortController()
    void listSkills({ favoriteProjectId: projectId, signal: controller.signal })
      .then((skills) => setLoaded({
        projectId,
        invocations: new Set(skills
          .filter((skill) => skill.project_id === null || skill.project_id === projectId)
          .map((skill) => skill.invocation)),
      }))
      .catch(() => {
        // Sans liste, aucun `$` n'est teint : le message part tel quel.
      })
    return () => controller.abort()
  }, [wanted, ready, projectId])

  return ready ? loaded.invocations : EMPTY
}

const EMPTY: ReadonlySet<string> = new Set()
