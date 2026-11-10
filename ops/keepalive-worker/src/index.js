import { ping } from './ping.js';

export default {
  // Runs on the cron schedule in wrangler.toml
  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      const result = await ping(env.SERVER_URL);
      // Visible with `npx wrangler tail`
      console.log(JSON.stringify({ at: new Date(event.scheduledTime).toISOString(), ...result }));
    })());
  },

  // Open the worker's URL in a browser to test it by hand
  async fetch(request, env) {
    return Response.json(await ping(env.SERVER_URL));
  }
};
