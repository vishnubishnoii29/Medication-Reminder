import axios from 'axios';
import { API_BASE } from './api';

const auth = (token) => ({ headers: { Authorization: `Bearer ${token}` } });

const adherenceApi = {
  // -> [{ reminderId, title, medicine, time, status: 'taken'|'missed'|'pending'|'upcoming' }]
  today: async (token) => {
    const res = await axios.get(`${API_BASE}/api/v1/adherence/today`, auth(token));
    return res.data.data;
  },
  markTaken: async (token, reminderId) => {
    const res = await axios.post(`${API_BASE}/api/v1/adherence`, { reminderId }, auth(token));
    return res.data.data;
  },
  snooze: async (token, reminderId, minutes) => {
    const res = await axios.post(`${API_BASE}/api/v1/reminders/${reminderId}/snooze`, { minutes }, auth(token));
    return res.data.data;
  },
};

export default adherenceApi;
