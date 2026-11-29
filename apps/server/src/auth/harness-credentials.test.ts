import {afterEach,expect,test} from 'bun:test';
import {mkdtemp,rm,readFile,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {FastCAS,type Link} from '@fastrd/fastcas/server';
import {JsonDatabase} from '../storage/database';
import {AuthService} from './auth-service';
import {HarnessCredentials} from './harness-credentials';
const dirs:string[]=[];
afterEach(async()=>{await Promise.all(dirs.splice(0).map(path=>rm(path,{recursive:true,force:true})))});
const request=(token:string)=>new Request('https://write.test',{headers:{authorization:`Bearer ${token}`}});
async function setup(){
 const dir=await mkdtemp(join(tmpdir(),'write-credential-'));dirs.push(dir);const db=new JsonDatabase(dir);await db.initialize();const auth=new AuthService(db);
 const registered=await auth.register({email:'author@example.test',password:'long-test-password-123'});
 const link:Link={id:'link',client_id:'write',local_account_ref:registered.user.id,subject:'subject',state:'active',version:1,verified_at:new Date().toISOString()};
 await db.mutate(s=>s.fastcasLinks.push({issuer:'https://cas.test',userId:registered.user.id,link}));
 const sdk=new FastCAS({issuer:'https://cas.test',clientId:'write',clientSecret:'test-client-secret',redirectUri:'https://write.test/callback'},{put:async()=>{},take:async()=>undefined});
 sdk.verifyAccessToken=async()=>({sub:'subject'});
 const vault=new HarnessCredentials(db,sdk);
 async function login(label='first',expires_in=3600,refresh_token:string|undefined='refresh-'+label){const result=await auth.loginFastCAS({issuer:'https://cas.test',subject:'subject',emailVerified:false},link);const principal=auth.principal(request(result.token))!;await vault.save(principal,'subject',{access_token:'access-'+label,expires_in,...(refresh_token?{refresh_token}:{})});return {result,principal}}
 return {dir,db,auth,sdk,vault,login};
}
test('credentials are encrypted, survive restart, and remain bound to independent login families',async()=>{
 const {dir,db,auth,sdk,vault,login}=await setup();const a=await login('a'),b=await login('b');
 expect(await vault.token(a.principal)).toBe('access-a');expect(await vault.token(b.principal)).toBe('access-b');
 const disk=await readFile(join(dir,'database.json'),'utf8');expect(disk).not.toContain('access-a');expect(disk).not.toContain('refresh-a');expect((await stat(join(dir,'harness-session-vault.key'))).mode&0o777).toBe(0o600);
 const restarted=new JsonDatabase(dir);await restarted.initialize();expect(await new HarnessCredentials(restarted,sdk).token(a.principal)).toBe('access-a');
 await auth.logout(request(a.result.token));await expect(vault.token(a.principal)).rejects.toMatchObject({status:401});expect(await vault.token(b.principal)).toBe('access-b');expect(db.snapshot().sessions.find(s=>s.id===a.principal.sessionId)?.casHarness).toBeUndefined();
});
test('application refresh carries only its family credential and replay revokes that family',async()=>{
 const {auth,vault,login}=await setup();const a=await login('a'),b=await login('b');
 const req=new Request('https://write.test',{headers:{cookie:`fastwrite.refresh=${a.result.refreshToken}`}});const rotated=await auth.refresh(req);const principal=auth.principal(request(rotated.token))!;
 await expect(vault.token(a.principal)).rejects.toMatchObject({status:401});expect(await vault.token(principal)).toBe('access-a');
 await expect(auth.refresh(req)).rejects.toMatchObject({code:'refresh_replayed'});await expect(vault.token(principal)).rejects.toMatchObject({status:401});expect(await vault.token(b.principal)).toBe('access-b');
});
test('concurrent expiry refreshes once and persists rotated refresh tokens',async()=>{
 const {db,sdk,vault,login}=await setup();const a=await login('a',1);let count=0;
 sdk.refresh=async token=>{expect(token).toBe('refresh-a');count++;await Bun.sleep(10);return {access_token:'renewed',refresh_token:'rotated',expires_in:3600,token_type:'bearer'}};
 expect(await Promise.all(Array.from({length:12},()=>vault.token(a.principal)))).toEqual(Array(12).fill('renewed'));expect(count).toBe(1);
 expect(await new HarnessCredentials(db,sdk).token(a.principal)).toBe('renewed');
});
test('logout during upstream refresh cannot restore credentials',async()=>{
 const {auth,db,sdk,vault,login}=await setup();const a=await login('a',1);let finish!:(v:any)=>void;let started!:()=>void;const ready=new Promise<void>(r=>started=r);
 sdk.refresh=()=>{started();return new Promise(r=>finish=r)};const pending=vault.token(a.principal);void pending.catch(()=>{});await ready;await auth.logout(request(a.result.token));finish({access_token:'late',expires_in:3600,token_type:'bearer'});
 await expect(pending).rejects.toMatchObject({status:401});expect(db.snapshot().sessions.find(s=>s.id===a.principal.sessionId)?.casHarness).toBeUndefined();
});
test('network outage preserves credentials, invalid grant clears them, and tampering fails closed',async()=>{
 const {db,sdk,vault,login}=await setup();const a=await login('a',1);sdk.refresh=async()=>{throw new Error('offline')};await expect(vault.token(a.principal)).rejects.toMatchObject({status:503});expect(db.snapshot().sessions.find(s=>s.id===a.principal.sessionId)?.casHarness).toBeDefined();
 sdk.refresh=async()=>{throw Object.assign(new Error('invalid grant'),{cause:{error:'invalid_grant'}})};await expect(vault.token(a.principal)).rejects.toMatchObject({status:401});expect(db.snapshot().sessions.find(s=>s.id===a.principal.sessionId)?.casHarness).toBeUndefined();
 const b=await login('b');await db.mutate(s=>{s.sessions.find(s=>s.id===b.principal.sessionId)!.casHarness!.expiresAt+=1000});await expect(vault.token(b.principal)).rejects.toMatchObject({status:401});
});
test('refresh identity substitution and revoked link never grant cloud access',async()=>{
 const {db,sdk,vault,login}=await setup();const a=await login('a',1);sdk.refresh=async()=>({access_token:'other-subject',expires_in:3600,token_type:'bearer'});sdk.verifyAccessToken=async()=>({sub:'mallory'});await expect(vault.token(a.principal)).rejects.toMatchObject({status:401});
 const b=await login('b');await db.mutate(s=>{s.fastcasLinks[0]!.link.state='revoked'});await expect(vault.token(b.principal)).rejects.toMatchObject({status:401});
});

test('local session rotation copies the latest committed credential, never a stale snapshot',async()=>{
 const {db,auth,vault,login}=await setup();const a=await login('a');const b=await login('b');
 // This race only needs an opaque credential marker: no decryption occurs until after rotation.
 const latest={...db.snapshot().sessions.find(s=>s.id===a.principal.sessionId)!.casHarness!,sealed:'newer-committed-ciphertext'};
 let release!:()=>void;const hold=new Promise<void>(r=>release=r);
 const blocker=db.mutate(()=>{},()=>hold);
 const update=db.mutate(s=>{s.sessions.find(s=>s.id===a.principal.sessionId)!.casHarness=latest});
 const rotation=auth.refresh(new Request('https://write.test',{headers:{cookie:`fastwrite.refresh=${a.result.refreshToken}`}}));
 release();await blocker;await update;const result=await rotation;
 const principal=auth.principal(request(result.token))!;expect(db.snapshot().sessions.find(s=>s.id===principal.sessionId)?.casHarness).toEqual(latest);
 expect(await vault.token(b.principal)).toBe('access-b');
});

test('access expiry without offline authorization fails explicitly and disabled users cannot reuse cached principals',async()=>{
 const {db,vault,login}=await setup();const a=await login('short',0.001,'');await Bun.sleep(5);await expect(vault.token(a.principal)).rejects.toMatchObject({code:'harness_fastcas_login_required'});
 const b=await login('disabled');await db.mutate(s=>{s.users.find(u=>u.id===b.principal.user.id)!.status='disabled'});await expect(vault.token(b.principal)).rejects.toMatchObject({status:401});
});
