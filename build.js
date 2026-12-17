// Vercel build step: if the Supabase key is provided as an environment variable
// (for example by the Supabase <-> Vercel integration), write it into config.js.
const fs = require('fs');
const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
if (url && key) {
  fs.writeFileSync('config.js', `window.BOOKCLUB_CONFIG = ${JSON.stringify({ supabaseUrl: url, supabaseAnonKey: key })};\n`);
  console.log('config.js written from environment');
} else console.log('Using config.js as committed');
