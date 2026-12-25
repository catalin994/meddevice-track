import { DeviceStatus, MedicalDevice } from '../types';
import { PRAGURI } from './termene';
import { valabilitatea } from './valabilitate';

export function checks(devices: MedicalDevice[], today = new Date()) {
  return devices.filter(d => d.status !== DeviceStatus.RETIRED).flatMap(device =>
    (['metrologie', 'cncan'] as const)
      .filter(kind => kind === 'metrologie' ? device.metrologyRequired : device.isCNCAN)
      .map(kind => {
        const date = (kind === 'metrologie' ? device.metrologyExpiry : device.cncanExpiry)?.slice(0,10);
        const days = valabilitatea(date, today)?.zile;
        const state = days == null ? 'Dată lipsă sau invalidă' : days < 0 ? 'Expirat'
          : days <= PRAGURI[kind] ? 'Expiră curând' : 'În termen';
        return {device, type: kind === 'cncan' ? 'CNCAN' : 'Metrologie', date, days, state};
      })
  ).sort((a,b) => (a.days ?? Infinity) - (b.days ?? Infinity));
}
export type Check = ReturnType<typeof checks>[number];
