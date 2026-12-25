
import React from 'react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend } from 'recharts';

interface MonthlySpend {
  month: string;
  total: number;
  previous: number;
}

interface FinanceChartsProps {
  monthlyData: MonthlySpend[];
  currency: string;
}

const FinanceCharts: React.FC<FinanceChartsProps> = ({ monthlyData, currency }) => {
  return (
    <div className="h-64">
      <ResponsiveContainer>
        <BarChart data={monthlyData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
          <XAxis dataKey="month" tick={{ fontSize: 10, fontWeight: 700, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
          <YAxis tick={{ fontSize: 10, fontWeight: 700, fill: '#94a3b8' }} axisLine={false} tickLine={false} width={60} />
          <Tooltip
            formatter={(value: any) => `${Number(value).toLocaleString('ro-RO')} ${currency}`}
            contentStyle={{ borderRadius: 16, border: '1px solid #e2e8f0', fontSize: 12, fontWeight: 700 }}
          />
          <Legend wrapperStyle={{fontSize: 12}} />
          <Bar dataKey="previous" name="Aceeași lună anul trecut" fill="#94a3b8" radius={[4,4,0,0]} maxBarSize={28} />
          <Bar dataKey="total" name="Ultimele 12 luni" fill="#2563eb" radius={[4,4,0,0]} maxBarSize={28} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
};

export default FinanceCharts;
