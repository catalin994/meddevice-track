import {useEffect, useRef, useState} from 'react';
import {supabase} from '../services/supabase';

type Scan = {device:string; owner:string; time:number};
type Snapshot = {prefix:string; checked:Map<string,number>; mine:Set<string>};

// A separate row per round, device and operator. Undo only changes this operator's row.
export function useTeamInventory(userId:string|undefined, round:string, visible:boolean) {
  const prefix = 'inventory:v1:'+round+':';
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [busy, setBusy] = useState(false);
  const [error,setError] = useState('');
  const [revision,refresh] = useState(0);
  const pending = useRef(false);
  useEffect(()=>{
    if(!round || !visible || !supabase || !userId) {
      setSnapshot(undefined);
      setError('');
      return;
    }
    const client = supabase;
    let cancelled = false, running = false;
    async function read() {
      if(running || pending.current || document.hidden) return;
      running=true;
      try {
        const mine = new Set<string>(), checked = new Map<string,number>();
        let cursor = '';
        while(!cancelled) {
          const {data,error} = await client.from('setari').select('cheie, valoare')
            .like('cheie',prefix+'%').gt('cheie',cursor).order('cheie').limit(500);
          if(error || !data) throw new Error();
          if(!data.length) break;
          for(const row of data) {
            const v = row.valoare as Scan;
            if(!v || !Number.isFinite(v.time) || v.time<=0 || typeof v.device !== 'string') continue;
            checked.set(v.device, Math.min(checked.get(v.device) ?? Infinity,v.time));
            if(v.owner===userId) mine.add(v.device);
          }
          cursor=data[data.length-1].cheie;
          if(data.length<500) break;
        }
        if(!cancelled && !pending.current) {
          setSnapshot({prefix,checked,mine});
          setError('');
        }
      } catch {
        if(!cancelled) setError('Sincronizare indisponibilă. Reîncercăm automat. Lista poate fi incompletă.');
      } finally { running=false; }
    }
    void read();
    const timer=setInterval(read,15000);
    document.addEventListener('visibilitychange',read);
    return ()=>{cancelled=true; clearInterval(timer);document.removeEventListener('visibilitychange',read);};
  },[userId,prefix,round,visible,revision]);

  const current=snapshot?.prefix===prefix ? snapshot : undefined;
  async function write(device:string, undo=false) {
    if(!userId || !supabase || !current || pending.current || !round || (undo && !current.mine.has(device))) return false;
    pending.current=true;
    setBusy(true);
    try {
      const cheie=prefix+encodeURIComponent(device)+':'+userId;
      const valoare:Scan={device,owner:userId,time:undo?0:Date.now()};
      const {error}=await supabase.from('setari').upsert({cheie,valoare,updated_at:new Date().toISOString()},
        {onConflict:'cheie'}).select('cheie').single();
      if(error) return false;
      setSnapshot(undefined);
      return true;
    } catch {return false;}
    finally {pending.current=false;setBusy(false);refresh(r=>r+1);}
  }
  return {available:!!supabase && !!userId, current, busy, error, write, refresh:()=>refresh(r=>r+1)};
}
