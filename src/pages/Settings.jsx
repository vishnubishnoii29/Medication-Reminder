import { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import toast from 'react-hot-toast';
import axios from 'axios';
import { API_BASE } from '../config/api';
import { getThemePref, applyTheme } from '../config/theme';
import { Settings as SettingsIcon, User, Bell, Moon, Sun, 
  Smartphone, Globe, Volume2, LogOut, ShieldCheck
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import DataPrivacyPanel from '../components/DataPrivacyPanel';

const Settings = () => {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState('profile');
  const [themePref, setThemePref] = useState(getThemePref);
  const [notifPermission, setNotifPermission] = useState(
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
  );
  const [notifications, setNotifications] = useState({
    email: true,
    push: true,
    sms: false,
    sound: true
  });
  const [timezone, setTimezone] = useState('Asia/Kolkata');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');


  useEffect(() => {
    const fetchUser = async () => {
      const token = localStorage.getItem('token');
      try {
        const res = await axios.get(`${API_BASE}/api/v1/auth/me`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (res.data.status === 'success') {
          const userData = res.data.data;
          setName(userData.name);
          setTimezone(userData.settings?.timezone || 'Asia/Kolkata');
          setEmail(userData.email);
          setNotifications(userData.settings?.notifications || { email: true, push: true, sms: false, sound: true });
          
          // Prefer the locally stored preference to prevent flipping
          if (localStorage.getItem('theme') === null && userData.settings?.theme) {
            setThemePref(userData.settings.theme);
            applyTheme(userData.settings.theme);
          }
        }
      } catch (err) {
        console.error('Failed to fetch user in settings:', err);
        toast.error('Failed to load settings');
      }
    };
    fetchUser();
  }, []);

  const chooseTheme = (pref) => {
    setThemePref(pref);
    applyTheme(pref);
  };

  const enableBrowserNotifications = async () => {
    if (typeof Notification === 'undefined') return;
    const result = await Notification.requestPermission();
    setNotifPermission(result);
    if (result === 'granted') toast.success('Browser notifications enabled');
  };

  const tabs = [
    { id: 'profile', label: 'Profile', icon: <User size={18} /> },
    { id: 'notifications', label: 'Notifications', icon: <Bell size={18} /> },
    { id: 'appearance', label: 'Appearance', icon: <Moon size={18} /> },
    { id: 'data', label: 'Data & Privacy', icon: <ShieldCheck size={18} /> }
  ];

  const handleToggle = (key) => {
    setNotifications(prev => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto">
      {/* Header Section */}
      <div>
        <h1 className="text-3xl font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
          <SettingsIcon className="text-primary" size={32} /> Settings & Preferences
        </h1>
        <p className="text-slate-500 font-medium mt-1">Manage your account, personalize your experience, and control your data.</p>
      </div>

      <div className="flex flex-col lg:flex-row gap-8 mt-8">
        {/* Sidebar */}
        <div className="w-full lg:w-64 space-y-2 shrink-0">
          {tabs.map(tab => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-semibold transition-all ${
                activeTab === tab.id 
                  ? 'bg-gradient-premium text-white shadow-lg shadow-primary/20' 
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {tab.icon}
              {tab.label}
            </button>
          ))}
          
          <div className="pt-4 mt-4 border-t border-slate-200">
            <button 
              className="w-full flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-semibold text-red-600 hover:bg-red-50 transition-colors"
              onClick={async () => {
                const token = localStorage.getItem('token');
                try {
                  await axios.post(`${API_BASE}/api/v1/auth/logout`, {}, {
                    headers: { Authorization: `Bearer ${token}` }
                  });
                } catch { /* proceed even if server call fails */ }
                localStorage.removeItem('token');
                localStorage.removeItem('user');
                navigate('/login');
              }}
            >
              <LogOut size={18} />
              Sign Out
            </button>
          </div>
        </div>

        {/* Main Content Area */}
        <div className="flex-1">
          <motion.div 
            key={activeTab}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3 }}
            className="glass dark:bg-black dark:border-slate-800 p-8 rounded-3xl border-white/60 shadow-sm min-h-[500px]"
          >
            {/* Profile Tab */}
            {activeTab === 'profile' && (
              <div className="space-y-6">
                <h2 className="text-2xl font-bold text-slate-900 dark:text-white mb-6">Profile Information</h2>
                
                <div className="grid md:grid-cols-2 gap-6">
                  <div>
                    <label className="text-sm font-medium text-slate-700 block mb-2">Full Name</label>
                    <input type="text" value={name} onChange={(e) => setName(e.target.value)} className="w-full px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700 focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none transition-all bg-white/50 dark:bg-black dark:text-white" />
                  </div>
                  <div>
                    <label className="text-sm font-medium text-slate-700 block mb-2">Email Address</label>
                    <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700 focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none transition-all bg-white/50 dark:bg-black dark:text-white" />
                  </div>
                  <div>
                    <label className="text-sm font-medium text-slate-700 block mb-2">Timezone</label>
                    <select value={timezone} onChange={(e) => setTimezone(e.target.value)} className="w-full px-4 py-3 rounded-xl border border-slate-200 focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none transition-all bg-white/50 text-slate-600">
                      {[
                        ['Asia/Kolkata', 'India (IST)'],
                        ['Asia/Dubai', 'Gulf (GST)'],
                        ['Europe/London', 'London (GMT/BST)'],
                        ['Europe/Berlin', 'Central Europe (CET)'],
                        ['America/New_York', 'Eastern Time (US & Canada)'],
                        ['America/Chicago', 'Central Time (US & Canada)'],
                        ['America/Los_Angeles', 'Pacific Time (US & Canada)'],
                        ['Asia/Singapore', 'Singapore (SGT)'],
                        ['Australia/Sydney', 'Sydney (AEST)'],
                        ['UTC', 'UTC']
                      ].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                  </div>
                </div>

                <div className="pt-6">
                  <button 
                    onClick={async () => {
                      const token = localStorage.getItem('token');
                      try {
                        const res = await axios.patch(`${API_BASE}/api/v1/auth/updateMe`, {
                          name,
                          settings: {
                            notifications,
                            theme: themePref,
                            timezone
                          }
                        }, {
                          headers: { Authorization: `Bearer ${token}` }
                        });
                        if (res.data.status === 'success') {
                          toast.success('Settings updated successfully!');
                          localStorage.setItem('user', JSON.stringify(res.data.data));
                        }
                      } catch {
                        toast.error('Failed to update settings');
                      }
                    }} 
                    className="px-6 py-3 bg-gradient-premium text-white rounded-xl font-semibold shadow-lg shadow-primary/20 hover:shadow-primary/30 transition-all hover:-translate-y-0.5"
                  >
                    Save Changes
                  </button>
                </div>
              </div>
            )}

            {/* Notifications Tab */}
            {activeTab === 'notifications' && (
              <div className="space-y-6">
                <h2 className="text-2xl font-bold text-slate-900 dark:text-white mb-6">Notification Preferences</h2>
                
                {notifPermission !== 'unsupported' && (
                  <div className="flex items-center justify-between p-4 bg-slate-50 dark:bg-black border border-slate-100 dark:border-slate-700 rounded-2xl">
                    <div>
                      <h4 className="font-bold text-slate-800 dark:text-white">Browser Notifications</h4>
                      <p className="text-xs text-slate-500 font-medium">
                        {notifPermission === 'granted' ? 'Enabled on this browser.' : notifPermission === 'denied' ? 'Blocked. Allow notifications for this site in your browser settings.' : 'Show a system notification when a dose is due.'}
                      </p>
                    </div>
                    {notifPermission === 'default' && (
                      <button onClick={enableBrowserNotifications} className="px-4 py-2 bg-gradient-premium text-white rounded-xl text-sm font-semibold">Enable</button>
                    )}
                  </div>
                )}

                <div className="space-y-4">
                  {[
                    { key: 'push', title: 'Push Notifications', desc: 'Receive alerts directly on your device', icon: <Bell size={20} className="text-blue-500" /> },
                    { key: 'email', title: 'Email Alerts', desc: 'Get daily summaries and missed dose warnings via email', icon: <Globe size={20} className="text-purple-500" /> },
                    { key: 'sound', title: 'Notification Sounds', desc: 'Play sounds for reminders and alerts', icon: <Volume2 size={20} className="text-amber-500" /> }
                  ].map(item => (
                    <div key={item.key} className="flex items-center justify-between p-4 bg-slate-50 dark:bg-black border border-slate-100 dark:border-slate-700 rounded-2xl">
                      <div className="flex items-center gap-4">
                        <div className="w-10 h-10 rounded-xl bg-white dark:bg-black border border-slate-100 dark:border-slate-700 flex items-center justify-center shadow-sm">
                          {item.icon}
                        </div>
                        <div>
                          <h4 className="font-bold text-slate-800 dark:text-white">{item.title}</h4>
                          <p className="text-xs text-slate-500 font-medium">{item.desc}</p>
                        </div>
                      </div>
                      <button 
                        onClick={() => handleToggle(item.key)}
                        className={`w-12 h-6 rounded-full transition-colors relative ${notifications[item.key] ? 'bg-emerald-500' : 'bg-slate-300'}`}
                      >
                        <div className={`w-5 h-5 bg-white rounded-full absolute top-0.5 transition-transform ${notifications[item.key] ? 'translate-x-6' : 'translate-x-0.5'}`}></div>
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Data & Privacy Tab */}
            {activeTab === 'data' && <DataPrivacyPanel />}

            {/* Appearance Tab */}
            {activeTab === 'appearance' && (
              <div className="space-y-6">
                <h2 className="text-2xl font-bold text-slate-900 dark:text-white mb-6">Appearance</h2>
                
                <div>
                  <h4 className="text-sm font-bold text-slate-800 dark:text-white mb-4">Theme Preference</h4>
                  <div className="grid grid-cols-3 gap-4">
                    {[
                      { id: 'light', label: 'Light', icon: Sun },
                      { id: 'dark', label: 'Dark', icon: Moon },
                      { id: 'system', label: 'System', icon: Smartphone },
                    ].map(({ id, label, icon: Icon }) => (
                      <button
                        key={id}
                        onClick={() => chooseTheme(id)}
                        className={`p-4 rounded-2xl border-2 transition-all flex flex-col items-center gap-3 ${themePref === id ? 'border-primary bg-primary/5' : 'border-slate-200 hover:border-slate-300 bg-slate-50'}`}
                      >
                        <Icon size={24} className={themePref === id ? 'text-primary' : 'text-slate-400'} />
                        <span className="font-bold text-slate-700 text-sm">{label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

          </motion.div>
        </div>
      </div>
    </div>
  );
};

export default Settings;
