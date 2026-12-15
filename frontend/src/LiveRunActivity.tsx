import { useEffect, useRef, useState } from 'react'
import { Terminal } from 'lucide-react'

type StepEvent = {
  runId: string
  step: string
  workerId: string
  details: string
  timestamp: number
}

type Props = {
  runId: string
  isActive: boolean
}

export function LiveRunActivity({ runId, isActive }: Props) {
  const [events, setEvents] = useState<StepEvent[]>([])
  const [connected, setConnected] = useState(false)
  const containerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const es = new EventSource(`/api/stream/runs/${encodeURIComponent(runId)}/steps`)

    es.onopen = () => setConnected(true)
    es.onerror = () => setConnected(false)

    es.addEventListener('step', (e: MessageEvent) => {
      try {
        const parsed = JSON.parse(e.data) as StepEvent
        setEvents(prev => {
          const exists = prev.some(
            item => item.timestamp === parsed.timestamp && item.step === parsed.step
          )
          return exists ? prev : [...prev, parsed]
        })
      } catch {
        // Ignore malformed SSE payload
      }
    })

    return () => {
      es.close()
    }
  }, [runId])

  useEffect(() => {
    if (containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight
    }
  }, [events])

  return (
    <div
      style={{
        marginTop: 10,
        background: '#141415',
        color: '#e4e4e7',
        borderRadius: 8,
        border: '1px solid rgba(255, 255, 255, 0.09)',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        fontSize: 11.5,
        overflow: 'hidden'
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '6px 10px',
          background: '#1d1d20',
          borderBottom: '1px solid rgba(255, 255, 255, 0.09)',
          color: '#a1a1aa'
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Terminal size={12} />
          Live Agent Activity
        </span>
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            fontSize: 10.5,
            color: isActive && connected ? '#4ade80' : '#889590'
          }}
        >
          <span
            style={{
              width: 6,
              height: 6,
              borderRadius: '50%',
              background: isActive && connected ? '#4ade80' : '#64748b'
            }}
          />
          {isActive ? (connected ? 'LIVE' : 'CONNECTING') : 'COMPLETED'}
        </span>
      </div>

      <div
        ref={containerRef}
        style={{
          maxHeight: 160,
          overflowY: 'auto',
          padding: '8px 10px',
          display: 'flex',
          flexDirection: 'column',
          gap: 4
        }}
      >
        {events.length === 0 ? (
          <div style={{ color: '#7a8f88' }}>
            {isActive ? 'Waiting for worker telemetry...' : 'No step events recorded for this session.'}
          </div>
        ) : (
          events.map((ev, idx) => (
            <div key={`${ev.timestamp}-${idx}`} style={{ lineHeight: 1.4 }}>
              <span style={{ color: '#6b827b', marginRight: 8 }}>
                {new Date(ev.timestamp).toLocaleTimeString()}
              </span>
              {ev.workerId && (
                <span style={{ color: '#60a5fa', marginRight: 8 }}>[{ev.workerId}]</span>
              )}
              <span style={{ color: '#e6f4ef' }}>{ev.step}</span>
            </div>
          ))
        )}
      </div>
    </div>
  )
}
