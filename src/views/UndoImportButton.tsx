import { useEffect, useRef, useState } from 'react'
import { ActionIcon } from './ActionIcon'

export function UndoImportButton({ targetId, targetName, tile = false, onConfirm }: { targetId: string | null; targetName?: string; tile?: boolean; onConfirm: () => void | boolean | Promise<boolean> }) {
  const [armedTarget, setArmedTarget] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const busyRef = useRef(false)
  const armed = targetId !== null && armedTarget === targetId

  useEffect(() => {
    if (!armed || busy) return
    const timeout = window.setTimeout(() => setArmedTarget(null), 5000)
    return () => window.clearTimeout(timeout)
  }, [armed, armedTarget, busy])

  return <><button
    className={`${tile ? 'manage-tile' : 'btn btn--ghost btn--small'} undo-import${armed ? ' undo-import--armed' : ''}`}
    type="button"
    aria-label={tile && !busy ? armed ? 'Confirm undo' : 'Undo import' : undefined}
    title={`Undo the latest account change${targetName ? ` for ${targetName}` : ''}. Requires a second tap and remains available after reload.`}
    disabled={!targetId || busy}
    onClick={async () => {
      if (busyRef.current) return
      setError('')
      if (!armed) {
        setArmedTarget(targetId)
        return
      }
      busyRef.current = true
      setBusy(true)
      try {
        if (await onConfirm() !== false) setArmedTarget(null)
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'The account change could not be undone.')
      } finally {
        busyRef.current = false
        setBusy(false)
      }
    }}
  >
    {tile && <ActionIcon name="undo" />}
    <span>{busy ? 'Undoing…' : tile ? armed ? 'Confirm' : 'Undo' : armed ? 'Confirm undo' : 'Undo import'}</span>
  </button>{error && <p className="hint down" role="alert">{error}</p>}</>
}
