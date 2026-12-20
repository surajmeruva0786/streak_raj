// Set APP_ORIGIN and CRON_SECRET on the Worker. Never follow redirects with credentials.
export default {
  async scheduled(_event,env) {
    const url = new URL('/api/reminders',env.APP_ORIGIN);
    if (url.protocol !== 'https:' || !env.CRON_SECRET) throw Error('Check scheduler configuration.');
    const response = await fetch(url,{method:'POST',redirect:'error',
      headers:{Authorization:'Bearer ' + env.CRON_SECRET}});
    if (!response.ok) throw Error('Reminder check failed with HTTP ' + response.status);
  },
};
