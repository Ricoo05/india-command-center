import { useEffect, useState } from 'react';
import type { TrafficFeed } from '../../shared/tracking';

export function useWorldAviation(enabled: boolean) {
  const [feed, setFeed] = useState<TrafficFeed | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    async function refresh() {
      setLoading(true);
      try {
        const result = await fetch('/api/aviation/world', {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(43000)]),
        });
        if (!result.ok) throw Error('Aviation overview unavailable');
        const next: TrafficFeed = await result.json();
        if (controller.signal.aborted) return;
        setFeed(next);
        setError('');
      } catch {
        if (!controller.signal.aborted) setError('The aviation overview could not be refreshed.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void refresh();
    const timer = setInterval(() => { if (!document.hidden) void refresh(); }, 90000);
    return () => { clearInterval(timer); controller.abort(); };
  }, [enabled]);
  return { feed, loading: enabled && loading, error };
}
