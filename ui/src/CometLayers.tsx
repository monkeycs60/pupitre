/** Contour et halo de la comète d'un élément `.comet` (styles/tokens.css). */
export function CometLayers({ glow = false }: { glow?: boolean }) {
  return (
    <>
      <span className="comet-ring" aria-hidden="true"><i /></span>
      {glow ? <span className="comet-glow" aria-hidden="true"><i /></span> : null}
    </>
  )
}
