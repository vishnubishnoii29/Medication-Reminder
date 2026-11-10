import { useEffect, useState } from 'react';
import axios from 'axios';
import {
  ShieldCheck, Users, Activity, Brain, Server
} from 'lucide-react';
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { API_BASE } from '../config/api';

const AdminDashboard = () => {
  const [stats, setStats] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const token = localStorage.getItem('token');
    axios.get(`${API_BASE}/api/v1/admin/stats`, { headers: { Authorization: `Bearer ${token}` } })
      .then(res => setStats(res.data.data))
      .catch(() => setError('Could not load admin stats.'));
  }, []);

  if (error) return <div className="p-6 text-red-600 font-medium">{error}</div>;
  if (!stats) return <div className="p-6 text-slate-500">Loading...</div>;

  const cards = [
    { label: 'Total Users', value: stats.totalUsers, icon: <Users size={20} />, color: 'bg-primary', trend: `+${stats.newUsers} this week` },
    { label: 'Medicines Tracked', value: stats.totalMedicines, icon: <Brain size={20} />, color: 'bg-ai', trend: `${stats.totalReminders} reminders` },
    { label: 'Avg. Adherence', value: `${stats.adherenceRate}%`, icon: <Activity size={20} />, color: 'bg-emerald-500', trend: 'All users' },
    { label: 'Active Reminders', value: stats.activeReminders, icon: <Server size={20} />, color: 'bg-amber-500', trend: `of ${stats.totalReminders} total` }
  ];

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto">
      {/* Header Section */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h1 className="text-3xl font-extrabold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="text-red-500" size={32} /> Admin Control Center
          </h1>
          <p className="text-slate-500 font-medium mt-1">Platform monitoring, user management, and system health.</p>
        </div>
        <div className="flex items-center gap-2">
        </div>
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        {cards.map((stat, idx) => (
          <div key={idx} className="glass p-6 rounded-2xl border-white/60 shadow-sm relative overflow-hidden group">
            <div className={`absolute top-0 right-0 w-16 h-16 ${stat.color} opacity-10 rounded-full blur-xl group-hover:scale-150 transition-transform`}></div>
            <div className="flex justify-between items-center mb-4">
              <div className={`w-10 h-10 rounded-xl ${stat.color} text-white flex items-center justify-center shadow-lg`}>
                {stat.icon}
              </div>
            </div>
            <h3 className="text-sm font-medium text-slate-500">{stat.label}</h3>
            <p className="text-2xl font-bold text-slate-900 mt-1">{stat.value}</p>
            <p className="text-xs font-bold text-emerald-500 mt-2">{stat.trend}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Main Chart */}
        <div className="lg:col-span-2 glass p-6 rounded-2xl border-white/60 shadow-sm">
          <div className="flex justify-between items-center mb-6">
            <h3 className="text-lg font-bold text-slate-900">Daily Adherence (last 7 days)</h3>
          </div>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={stats.daily} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                <defs>
                  <linearGradient id="colorUsers" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#2563EB" stopOpacity={0.3}/>
                    <stop offset="95%" stopColor="#2563EB" stopOpacity={0}/>
                  </linearGradient>
                  <linearGradient id="colorAlerts" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#ef4444" stopOpacity={0.3}/>
                    <stop offset="95%" stopColor="#ef4444" stopOpacity={0}/>
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="date" stroke="#64748b" tick={{ fontSize: 12 }} />
                <YAxis stroke="#64748b" tick={{ fontSize: 12 }} />
                <Tooltip contentStyle={{ borderRadius: '12px', fontSize: '12px' }} />
                <Area type="monotone" dataKey="adherence" stroke="#2563EB" strokeWidth={2} fillOpacity={1} fill="url(#colorUsers)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Recent users */}
        <div className="glass p-6 rounded-2xl border-white/60 shadow-sm flex flex-col">
          <h3 className="text-lg font-bold text-slate-900 mb-6">Newest Users</h3>
          <div className="flex-1 overflow-y-auto space-y-4 no-scrollbar">
            {stats.recentUsers.map(u => (
              <div key={u._id} className="text-sm border-b border-slate-100 pb-3">
                <p className="font-medium text-slate-800">{u.name} <span className="text-xs text-slate-400">({u.role})</span></p>
                <p className="text-xs text-slate-400 font-medium mt-0.5">{u.email} · {new Date(u.createdAt).toLocaleDateString()}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

export default AdminDashboard;
