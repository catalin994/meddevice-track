import { DeviceStatus, MaintenanceType, MedicalDevice } from '../types';
import { areDovadaVerificarii } from './termene';

// Indicativ pentru ordonarea reviziilor administrative. Nu certifică siguranța.
export function servicePriority(d: MedicalDevice, today = new Date()) {
  const reasons: string[] = [];
  let score = 0;
  function add(points: number, label: string) {
    score += points;
    reasons.push(label + ' +' + points);
  }
  const tenYearsAgo = new Date(today);
  tenYearsAgo.setFullYear(today.getFullYear() - 10);
  if (d.status === DeviceStatus.BROKEN) add(40, 'Defect');
  if (areDovadaVerificarii(d) && d.nextMaintenanceDate &&
      d.nextMaintenanceDate.slice(0, 10) < today.toLocaleDateString('sv-SE') &&
      Number.isFinite(Date.parse(d.nextMaintenanceDate))) add(30, 'Mentenanță restantă');
  if (Date.parse(d.purchaseDate) <= tenYearsAgo.getTime()) add(10, 'Achiziție acum cel puțin 10 ani');
  const repairs = (d.maintenanceHistory || []).filter(r => r.completed && r.type === MaintenanceType.CORRECTIVE);
  if (repairs.length) add(Math.min(20, repairs.length * 5), 'Reparații înregistrate');
  return { score, reasons };
}
