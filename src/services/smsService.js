'use strict';

const env = require('../config/environment');

function isLiveSmsConfigured() {
  const p = env.otp.provider;
  if (p === 'sslwireless') {
    return Boolean(env.otp.smsApiUrl && env.otp.smsApiToken && env.otp.smsSid);
  }
  if (p === 'bulksmsbd') {
    return Boolean(env.otp.smsApiUrl && env.otp.smsApiKey && env.otp.smsSenderId);
  }
  return false;
}

/**
 * Modular Bangladesh SMS OTP Delivery Adapter.
 * Supports:
 *  - "dev": Local development simulated OTP (NEVER sends external SMS; NEVER exposes OTP in production)
 *  - "sslwireless": SSL Wireless Bangladesh HTTPS API
 *  - "bulksmsbd": BulkSMSBD HTTPS API
 *
 * Always handles missing credentials and network failures safely without crashing
 * and NEVER logs API tokens or OTP codes.
 */
async function sendOtpSms({ phone, message }) {
  const provider = env.otp.provider;

  if (!isLiveSmsConfigured()) {
    if (!env.isTest && !env.isProd) {
      console.log('[SMS:LocalFallback] Simulated OTP only (no external SMS gateway configured).');
    }
    return {
      sent: false,
      simulated: true,
      mode: 'local_simulated'
    };
  }

  if (!phone) {
    return {
      sent: false,
      simulated: false,
      mode: provider,
      error: 'Phone number is missing on user profile.'
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), env.otp.timeoutMs);

  try {
    let response;
    if (provider === 'sslwireless') {
      response = await fetch(env.otp.smsApiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          api_token: env.otp.smsApiToken,
          sid: env.otp.smsSid,
          msisdn: String(phone).replace(/[^\d+]/g, ''),
          sms: message,
          csms_id: `lf-${Date.now()}`
        }),
        signal: controller.signal
      });
    } else if (provider === 'bulksmsbd') {
      const params = new URLSearchParams({
        api_key: env.otp.smsApiKey,
        type: 'text',
        number: String(phone).replace(/[^\d]/g, ''),
        senderid: env.otp.smsSenderId,
        message
      });
      response = await fetch(`${env.otp.smsApiUrl}?${params.toString()}`, {
        method: 'GET',
        signal: controller.signal
      });
    }

    if (!response || !response.ok) {
      return {
        sent: false,
        simulated: false,
        mode: provider,
        error: `SMS gateway returned HTTP ${response ? response.status : 'unknown'}`
      };
    }

    return {
      sent: true,
      simulated: false,
      mode: provider
    };
  } catch (err) {
    console.error(`[SMS] External gateway (${provider}) request failed:`, err.message);
    return {
      sent: false,
      simulated: false,
      mode: provider,
      error: 'External SMS gateway is currently unreachable.'
    };
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = {
  isLiveSmsConfigured,
  sendOtpSms
};
