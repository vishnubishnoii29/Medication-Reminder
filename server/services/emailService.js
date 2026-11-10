const axios = require('axios');
const nodemailer = require('nodemailer');
const logger = require('../config/logger');

let transporter;
const getTransporter = () => {
  if (transporter !== undefined) return transporter;
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS } = process.env;
  transporter = SMTP_HOST && SMTP_USER && SMTP_PASS
    ? nodemailer.createTransport({
        host: SMTP_HOST,
        port: Number(SMTP_PORT) || 587,
        secure: Number(SMTP_PORT) === 465,
        auth: { user: SMTP_USER, pass: SMTP_PASS }
      })
    : null;
  return transporter;
};

// Sends an email, or logs it when SMTP is not configured (dev / unconfigured deploys).
exports.sendEmail = async ({ to, subject, text }) => {
  // Preferred: Brevo HTTP API (works on hosts that block SMTP ports, e.g. Render free tier)
  if (process.env.BREVO_API_KEY) {
    const from = process.env.EMAIL_FROM || process.env.SMTP_USER;
    await axios.post('https://api.brevo.com/v3/smtp/email', {
      sender: { name: 'MediMind.ai', email: from },
      to: [{ email: to }],
      subject,
      textContent: text
    }, { headers: { 'api-key': process.env.BREVO_API_KEY }, timeout: 15000 });
    return { sent: true };
  }

  const t = getTransporter();
  if (!t) {
    logger.warn(`SMTP not configured; email to ${to} not sent. Subject: ${subject}`);
    logger.debug(text);
    return { sent: false };
  }
  await t.sendMail({
    from: process.env.EMAIL_FROM || `MediMind.ai <${process.env.SMTP_USER}>`,
    to, subject, text
  });
  return { sent: true };
};
