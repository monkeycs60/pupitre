export function VoiceLevel({ level }: { level: number }) {
  return <span className="voice-level" data-level={level} aria-hidden="true"><i /><i /><i /><i /></span>
}
