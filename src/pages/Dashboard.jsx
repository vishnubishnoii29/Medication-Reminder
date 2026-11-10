import { useState, useEffect, useCallback } from 'react';

import { 
  Brain, Pill, Activity, Clock, 
  CheckCircle, AlertTriangle, MoreVertical
} from 'lucide-react';
import { 
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, 
  ResponsiveContainer, PieChart, Pie, Cell 
} from 'recharts';
import axios from 'axios';
import toast from 'react-hot-toast';
import { API_BASE } from '../config/api';
import adherenceApi from '../config/adherenceApi';
import ErrorState from '../components/ErrorState';

const STATUS_CHIPS = {
  taken: { label: 'Taken', cls: 'text-emerald-500' },
  missed: { label: 'Missed', cls: 'text-red-500' },
  pending: { label: 'Due now', cls: 'text-amber-500' },
  upcoming: { label: 'Upcoming', cls: 'text-slate-400' },
};

const Dashboard = () => {
  const [user, setUser] = useState(() => {
    const savedUser = JSON.parse(localStorage.getItem('user') || '{}');
    return savedUser.name ? savedUser : { name: 'User' };
  });
  const [loading, setLoading] = useState(true);
  const [medicines, setMedicines] = useState([]);
  const [schedule, setSchedule] = useState([]);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [stats, setStats] = useState(null);
  const [prediction, setPrediction] = useState(null);

  // Bug #15 fix: dynamic time-of-day greeting
  const getGreeting = () => {
    const hour = new Date().getHours();
    if (hour < 12) return 'Good Morning';
    if (hour < 17) return 'Good Afternoon';
    return 'Good Evening';
  };

  const loadAll = useCallback(async (isMounted = () => true) => {
    const token = localStorage.getItem('token');
    const headers = { Authorization: `Bearer ${token}` };
    try {
      const [userRes, medsRes, statsRes, predictRes, today] = await Promise.all([
        axios.get(`${API_BASE}/api/v1/auth/me`, { headers }),
        axios.get(`${API_BASE}/api/v1/medicines`, { headers }),
        axios.get(`${API_BASE}/api/v1/analytics`, { headers }),
        axios.post(`${API_BASE}/api/v1/analytics/predict`, {}, { headers }),
        adherenceApi.today(token),
      ]);
      if (!isMounted()) return;
      if (userRes.data.status === 'success') setUser(userRes.data.data);
      setMedicines(medsRes.data.data);
      setStats(statsRes.data.data);
      setPrediction(predictRes.data.data.prediction);
      setSchedule(today);
      setError('');
    } catch (err) {
      if (isMounted()) {
        console.error('Failed to fetch dashboard data:', err);
        setError('Could not load your dashboard. Check your connection and try again.');
      }
    } finally {
      if (isMounted()) setLoading(false);
    }
  }, []);

  // Refresh only the schedule and stats after a dose action
  const refreshAfterAction = useCallback(async () => {
    const token = localStorage.getItem('token');
    try {
      const [today, statsRes] = await Promise.all([
        adherenceApi.today(token),
        axios.get(`${API_BASE}/api/v1/analytics`, { headers: { Authorization: `Bearer ${token}` } }),
      ]);
      setSchedule(today);
      setStats(statsRes.data.data);
    } catch (err) {
      console.error('Failed to refresh schedule:', err);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadAll(() => mounted);
    return () => { mounted = false; };
  }, [loadAll]);

  // Alerts handled in Layout fire this event
  useEffect(() => {
    window.addEventListener('adherence-updated', refreshAfterAction);
    return () => window.removeEventListener('adherence-updated', refreshAfterAction);
  }, [refreshAfterAction]);

  const handleDose = async (item, action) => {
    const token = localStorage.getItem('token');
    setBusyId(item.reminderId);
    try {
      if (action === 'taken') {
        await adherenceApi.markTaken(token, item.reminderId);
        toast.success('Marked as taken');
      } else {
        await adherenceApi.snooze(token, item.reminderId, 10);
        toast.success('Snoozed for 10 minutes');
      }
      await refreshAfterAction();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Action failed');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="min-h-screen p-6">
      <div className="space-y-6 max-w-7xl mx-auto">
      {/* Welcome Banner */}
      <div className="rounded-3xl p-6 relative overflow-hidden bg-gradient-premium opacity-90 text-white shadow-xl shadow-primary/20">
        <div className="absolute top-0 right-0 w-64 h-64 bg-white/10 rounded-full blur-3xl transform translate-x-1/2 -translate-y-1/2"></div>
        <div className="relative z-10 max-w-2xl">
          <span className="text-sm font-bold bg-white/20 px-3 py-1 rounded-full backdrop-blur-sm mb-4 inline-block">SYSTEM STATUS: ACTIVE</span>
          <h2 className="text-3xl md:text-4xl font-extrabold mb-2">{getGreeting()}, {user.name}!</h2>
          <p className="text-white/80 font-medium max-w-lg text-sm md:text-base">
            Your AI health assistant has analyzed your data. You have a <span className="font-bold text-cyan-200">{stats?.adherence_rate ? `${stats.adherence_rate}%` : '--'}</span> adherence rate this week. Keep it up!
          </p>
        </div>
        {/* Abstract Graphic */}
        <div className="absolute right-8 bottom-0 top-0 hidden lg:flex items-center">
          <div className="w-32 h-32 rounded-3xl bg-white/10 backdrop-blur-sm border border-white/20 transform rotate-12 flex items-center justify-center text-white shadow-2xl">
            <Brain size={48} />
          </div>
          <div className="w-16 h-16 rounded-2xl bg-cyan-400/20 backdrop-blur-sm border border-cyan-200/20 transform -rotate-12 -translate-x-6 translate-y-10 flex items-center justify-center text-cyan-200 shadow-2xl">
            <Activity size={24} />
          </div>
        </div>
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        {[
          { label: 'Total Medicines', value: stats?.total_reminders ?? medicines.length ?? '--', icon: <Pill size={20} />, color: 'bg-primary' },
          { label: 'Active Reminders', value: stats?.active_reminders ?? '--', icon: <CheckCircle size={20} />, color: 'bg-emerald-500' },
          { label: 'Missed Doses', value: stats?.missed_reminders ?? '--', icon: <AlertTriangle size={20} />, color: 'bg-red-500' },
          { label: 'Adherence Rate', value: stats?.adherence_rate ? `${stats.adherence_rate}%` : '--', icon: <Activity size={20} />, color: 'bg-cyan-500' }
        ].map((stat, idx) => (
          <div 
            key={idx}
            className="glass p-6 rounded-2xl shadow-sm hover:shadow-md transition-all cursor-pointer group hover:-translate-y-1 dark:bg-black dark:border-slate-800 border-white/60"
          >
            <div className="flex justify-between items-center mb-4">
              <div className={`w-10 h-10 rounded-xl ${stat.color} text-white flex items-center justify-center shadow-lg group-hover:scale-110 transition-transform`}>
                {stat.icon}
              </div>
              <span className="text-slate-400 dark:text-slate-500 hover:text-primary"><MoreVertical size={16} /></span>
            </div>
            <h3 className="text-sm font-medium text-slate-500 dark:text-slate-400">{stat.label}</h3>
            <p className="text-2xl font-bold text-slate-900 dark:text-white mt-1">{stat.value}</p>
          </div>
        ))}
      </div>

      {/* Main Grid: Schedule & Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        
        {/* Today's Schedule */}
        <div className="lg:col-span-8 space-y-6">
          <div className="glass p-6 rounded-2xl dark:bg-black dark:border-slate-800 border-white/60 shadow-sm">
            <div className="flex justify-between items-center mb-6">
              <div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white">Today's Schedule</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">Swipe or click to manage doses</p>
              </div>
            </div>

            <div className="space-y-4">
              {loading ? (
                <div className="py-10 text-center text-slate-500">Loading schedule...</div>
              ) : error ? (
                <ErrorState message={error} onRetry={() => { setLoading(true); loadAll(); }} />
              ) : schedule.length === 0 ? (
                <div className="py-10 text-center text-slate-500">No medicines scheduled for today.</div>
              ) : schedule.map((item) => {
                const chip = STATUS_CHIPS[item.status] || STATUS_CHIPS.upcoming;
                return (
                <div
                  key={item.reminderId}
                  className={`p-4 rounded-xl flex flex-col md:flex-row md:items-center justify-between gap-3 border transition-all ${
                    item.status === 'taken'
                      ? 'bg-emerald-50/50 dark:bg-emerald-900/10 border-emerald-100 dark:border-emerald-900/30 opacity-70'
                      : item.status === 'missed'
                      ? 'bg-red-50/50 dark:bg-red-900/10 border-red-100 dark:border-red-900/30'
                      : 'bg-white dark:bg-black border-slate-100 dark:border-slate-700 shadow-sm hover:shadow-md'
                  }`}
                >
                  <div className="flex items-center gap-4">
                    <div className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 ${
                      item.status === 'taken' ? 'bg-emerald-100 text-emerald-600 dark:bg-emerald-900/50' :
                      item.status === 'missed' ? 'bg-red-100 text-red-600 dark:bg-red-900/50' :
                      'bg-primary/10 text-primary dark:bg-primary/20'
                    }`}>
                      <Pill size={24} />
                    </div>
                    <div>
                      <h4 className="font-bold text-slate-800 dark:text-white flex items-center gap-2">
                        {item.title}
                        <span className={`${chip.cls} text-xs font-bold flex items-center gap-1`}>
                          {item.status === 'taken' && <CheckCircle size={12}/>}
                          {item.status === 'missed' && <AlertTriangle size={12}/>}
                          {(item.status === 'pending' || item.status === 'upcoming') && <Clock size={12}/>}
                          {chip.label}
                        </span>
                      </h4>
                      <div className="text-slate-500 dark:text-slate-400 text-xs font-medium space-x-2">
                        <span>{item.medicine?.name || item.medicine}</span>
                        <span>•</span>
                        <span className="text-primary dark:text-cyan-400 font-bold">{item.time}</span>
                      </div>
                    </div>
                  </div>
                  {item.status === 'pending' && (
                    <div className="flex gap-2">
                      <button
                        disabled={busyId === item.reminderId}
                        onClick={() => handleDose(item, 'taken')}
                        className="px-3 py-1.5 bg-emerald-500 hover:bg-emerald-600 text-white rounded-lg text-xs font-bold disabled:opacity-60"
                      >
                        Taken
                      </button>
                      <button
                        disabled={busyId === item.reminderId}
                        onClick={() => handleDose(item, 'snooze')}
                        className="px-3 py-1.5 bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg text-xs font-bold disabled:opacity-60"
                      >
                        Snooze 10 min
                      </button>
                    </div>
                  )}
                </div>
                );
              })}
            </div>
          </div>

          {/* Analytics: Weekly Adherence */}
          <div className="glass p-6 rounded-2xl dark:bg-black dark:border-slate-800 border-white/60 shadow-sm">
            <div className="flex justify-between items-center mb-6">
              <div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white">Weekly Adherence</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">Real-time tracking of completion</p>
              </div>
            </div>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={stats?.weekly_trends || []} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                  <defs>
                    <linearGradient id="colorAdherence" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#2563EB" stopOpacity={0.3}/>
                      <stop offset="95%" stopColor="#2563EB" stopOpacity={0}/>
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="name" stroke="#64748b" tick={{ fontSize: 12 }} />
                  <YAxis stroke="#64748b" tick={{ fontSize: 12 }} domain={[0, 100]} />
                  <Tooltip 
                    contentStyle={{ 
                      borderRadius: '12px',
                      boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)',
                      fontSize: '12px'
                    }} 
                  />
                  <Area type="monotone" dataKey="percentage" stroke="#2563EB" strokeWidth={2} fillOpacity={1} fill="url(#colorAdherence)" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>

        {/* Right Column: AI Insights & Small Charts */}
        <div className="lg:col-span-4 space-y-6">
          
          {/* AI Insights Panel */}
          <div className="glass p-6 rounded-2xl dark:bg-black dark:border-slate-800 border-white/60 shadow-sm relative overflow-hidden group">
            <div className="absolute -top-10 -right-10 w-24 h-24 bg-gradient-to-br from-ai to-cyan-400 opacity-20 blur-2xl group-hover:scale-125 transition-transform duration-500"></div>
            <div className="flex items-center gap-3 mb-4">
              <div className="w-9 h-9 rounded-xl bg-ai/10 flex items-center justify-center text-ai border border-ai/20">
                <Brain size={18} />
              </div>
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">AI Prediction</h3>
              {prediction?.fallback && (
                <span className="ml-auto text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300">Estimate only - AI service unavailable</span>
              )}
              {prediction && !prediction.fallback && prediction.trained_on !== 'real' && (
                <span className="ml-auto text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300">Estimate - model trained on sample data</span>
              )}
            </div>
            
            <div className="bg-gradient-to-br from-slate-50 to-slate-100 dark:from-slate-800 dark:to-slate-800/50 p-4 rounded-xl border dark:border-slate-700 mb-4 shadow-sm">
              <div className="flex justify-between items-center mb-1">
                <span className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase">Missed Dose Risk</span>
                <span className={`text-xs font-bold flex items-center gap-1 ${
                  prediction?.risk_level === 'Low' ? 'text-emerald-500' : 'text-amber-500'
                }`}>
                  {prediction?.risk_level === 'Low' ? <CheckCircle size={12}/> : <AlertTriangle size={12}/>}
                  {prediction?.risk_level || '--'}
                </span>
              </div>
              <div className="text-2xl font-bold text-slate-800 dark:text-white">
                {prediction?.missed_dose_probability != null ? `${Math.round(prediction.missed_dose_probability * 100)}%` : '--'}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-medium mt-1">
                {prediction?.recommendation || 'No prediction available yet.'}
              </p>
            </div>

            <div className="space-y-3">
              {[
                { label: 'Suggested Best Time', val: stats?.best_time || '--', icon: <Clock size={14}/> },
                { label: 'Worst Time', val: stats?.worst_time || '--', icon: <AlertTriangle size={14}/> }
              ].map((item, idx) => (
                <div key={idx} className="flex items-center justify-between text-xs border-b dark:border-slate-700/50 pb-2">
                  <span className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5">{item.icon} {item.label}</span>
                  <span className="font-bold text-slate-800 dark:text-white">{item.val}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Medicine Distribution (Pie Chart) */}
          <div className="glass p-6 rounded-2xl dark:bg-black dark:border-slate-800 border-white/60 shadow-sm">
            <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-4">Meds Distribution</h3>
            <div className="h-44">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={stats?.medicine_distribution || []}
                    innerRadius={50}
                    outerRadius={70}
                    paddingAngle={5}
                    dataKey="value"
                  >
                    {(stats?.medicine_distribution || []).map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip contentStyle={{ fontSize: '12px', borderRadius: '8px' }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div className="grid grid-cols-2 gap-2 mt-2">
              {(stats?.medicine_distribution || []).map((item, idx) => (
                <div key={idx} className="flex items-center gap-1.5 text-xs">
                  <div className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: item.color }}></div>
                  <span className="text-slate-500 dark:text-slate-400 font-medium">{item.name}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Recent Activity Timeline */}
          <div className="glass p-6 rounded-2xl dark:bg-black dark:border-slate-800 border-white/60 shadow-sm">
            <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-4">Recent Activity</h3>
            <div className="space-y-4 text-xs font-medium relative before:absolute before:left-2 before:top-2 before:bottom-2 before:w-0.5 before:bg-slate-100 dark:before:bg-slate-800">
              {(stats?.recent_activity || []).length === 0 && (
                <p className="text-slate-400 pl-6">No recent activity yet.</p>
              )}
              {(stats?.recent_activity || []).map((act, idx) => (
                <div key={idx} className="flex items-center justify-between pl-6 relative">
                  <div className={`absolute left-0 w-4 h-4 ${act.color} border-2 border-white dark:border-slate-900 rounded-full`}></div>
                  <span className="text-slate-700 dark:text-slate-300">{act.text}</span>
                  <span className="text-slate-400">{act.time}</span>
                </div>
              ))}
            </div>
          </div>

        </div>
      </div>
    </div>
    </div>
  );
};

export default Dashboard;
