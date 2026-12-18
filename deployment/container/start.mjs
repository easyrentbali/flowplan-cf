// SQL, files and keys are external; Redis is an ephemeral local coordination bus.
import {spawn} from 'node:child_process';
import {mkdirSync,writeFileSync} from 'node:fs';
const dir=process.env.FLOWPLAN_DATA_DIR;
if(!dir || !process.env.DATABASE_URL?.startsWith('postgres') || !process.env.S3_BUCKET || !process.env.FLOWPLAN_SECRETS_KEY) throw Error('Persistent database,object storage and stable key are required');
mkdirSync(dir,{recursive:true});
if(process.env.FLOWPLAN_PUSH_KEYS_JSON)writeFileSync(dir+'/web-push-keys.json',process.env.FLOWPLAN_PUSH_KEYS_JSON,{mode:0o600});
const redis=spawn('redis-server',['--bind','127.0.0.1','--port','6379','--save','','--appendonly','no'],{stdio:'inherit'});
const app=spawn(process.execPath,['server.js'],{stdio:'inherit',env:process.env});
let stopping=false;
const stop=()=>{if(stopping)return;stopping=true;app.kill('SIGTERM');redis.kill('SIGTERM')};
process.on('SIGTERM',stop);process.on('SIGINT',stop);
app.on('exit',code=>{stop();process.exit(code??1)});redis.on('exit',()=>{if(!stopping)stop()});
