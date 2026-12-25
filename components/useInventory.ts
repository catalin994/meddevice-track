import { useCallback, useEffect, useState } from 'react';

type Scans = Map<string, number>;
type Session = { key: string; scans: Scans; saved: boolean };

function restore(key: string): Session {
  try {
    const rows = JSON.parse(localStorage.getItem(key) || '[]');
    if (!Array.isArray(rows) || !rows.every(r => Array.isArray(r) &&
      typeof r[0] === 'string' && Number.isFinite(r[1]))) throw new Error();
    return {key, scans: new Map(rows), saved: true};
  } catch {
    return {key, scans: new Map(), saved: false};
  }
}

// Keep only device IDs and scan times on this browser, scoped to the signed-in user.
export function useInventory(userId?: string) {
  const key = userId ? 'biomedic:inventory:v1:' + userId : '';
  const [session, setSession] = useState<Session>();
  useEffect(() => {
    setSession(key ? restore(key) : undefined);
    const refresh = (event: StorageEvent) => {
      if (key && (event.key === key || event.key === null)) setSession(restore(key));
    };
    window.addEventListener('storage', refresh);
    return () => window.removeEventListener('storage', refresh);
  }, [key]);
  const update = useCallback((scans: Scans) => {
    if (!key) return;
    try {
      if (scans.size) localStorage.setItem(key, JSON.stringify([...scans]));
      else localStorage.removeItem(key);
      setSession({key, scans, saved: true});
    } catch {
      setSession({key, scans, saved: false});
    }
  }, [key]);
  const current = session?.key === key ? session : undefined;
  return {userId, checked: current?.scans ?? new Map<string, number>(), update, saved: current?.saved};
}

export type InventorySession = ReturnType<typeof useInventory>;
