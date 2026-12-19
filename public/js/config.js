// Copper Lite Worker pool (works on any static host). Scramjet/Ultraviolet need the Node server (node/server.js).
// COPPER_LITE takes one URL or an array of URLs. Copper pings every worker and uses the fastest one.
// window.COPPER_LITE = ['https://worker-a.example.workers.dev', 'https://worker-b.example.workers.dev'];
window.COPPER_LITE = 'https://copperlite.zeoghost.workers.dev';

// Normalizes one URL or an array into a clean, deduped list of worker origins.
window.copperLiteList = value => {
  const raw = Array.isArray(value) ? value : [value], out = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const url = item.trim().replace(/\/+$/, '');
    if (!/^https?:\/\/[^\s]+$/i.test(url) || out.includes(url)) continue;
    out.push(url);
  }
  return out;
};

// Google Analytics 4 Measurement ID, e.g. 'G-ABC123XYZ'. Leave empty to turn analytics off completely.
window.COPPER_GA = 'G-5H7TYD1VQT';

// Google Tag Manager container, e.g. 'GTM-ABC1234'. It loads with the same switch as analytics:
// turning visits off in settings stops both this container and the GA4 tag above.
window.COPPER_GTM = 'GTM-MVV4XNRT';

// Your own movie API (the movies-api/ folder in this project). Set it to the deployed
// origin, e.g. 'https://movies-api.example.workers.dev', and the shelf, its rows, search
// and a single film all come from there — the TMDB key below only answers when it is down.
// Leave empty to use TMDB directly, as before.
window.COPPER_MOVIES_API = 'https://movies-api.gghh.workers.dev';

// Free TMDB API key (themoviedb.org/settings/api) for the movies page. Leave empty to show only the free classics.
window.COPPER_TMDB = '0c22ee2775077bb20cf5675d3c3795be';
// Analytics counts every visit automatically (visitors can switch it off in settings > data).
// Set to true to count visits without cookies (less detail, friendlier to EU privacy rules).
window.COPPER_GA_COOKIELESS = false;
// Shown in settings > credit. Example: 'contact: you@example.com'
window.COPPER_CONTACT = '';
// Chat (Supabase). Put your own values in config.local.js, not here:
// window.COPPER_SUPABASE = { url: 'https://YOUR-PROJECT.supabase.co', key: 'YOUR-ANON-OR-PUBLISHABLE-KEY' };
// (optional) emailDomain: 'members.copper-chat.app' is the default hidden login domain. Only change it together with the 'email_domain' row in bot_config, and before anyone signs up.
// Use the anon / publishable key only. NEVER the service_role / secret key.
