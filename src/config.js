import 'dotenv/config';
const required=['DISCORD_TOKEN','DISCORD_CLIENT_ID','DISCORD_CLIENT_SECRET','SESSION_SECRET'];
export function validateConfig(){const missing=required.filter(k=>!process.env[k]);if(missing.length)throw new Error(`Missing environment variables: ${missing.join(', ')}. Copy .env.example to .env.`);}
export const config={token:process.env.DISCORD_TOKEN,clientId:process.env.DISCORD_CLIENT_ID,clientSecret:process.env.DISCORD_CLIENT_SECRET,redirectUri:process.env.DISCORD_REDIRECT_URI||'http://localhost:3000/auth/discord/callback',dashboardOrigin:process.env.DASHBOARD_ORIGIN||'http://localhost:3000',sessionSecret:process.env.SESSION_SECRET,port:Number(process.env.PORT||3000),host:process.env.HOST||'127.0.0.1',nodeEnv:process.env.NODE_ENV||'development'};
