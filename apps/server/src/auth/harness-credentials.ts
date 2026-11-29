import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {open,mkdir} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join} from 'node:path';
import type {FastCAS} from '@fastrd/fastcas/server';
import type {DatabaseState,JsonDatabase} from '../storage/database';
import type {Principal} from './auth-service';
import {ApiError} from '../http';

type Session=DatabaseState['sessions'][number];
export interface HarnessCredential {subject:string;expiresAt:number;sealed:string}
interface Tokens {access_token:string;expires_in?:number;refresh_token?:string;scope?:string;token_type?:string}
const required=()=>new ApiError(401,'harness_fastcas_login_required','请重新使用 FastCAS 登录以授权云端 Harness');

/** One credential per login family, encrypted with a local 0600 key outside the database.
 * Application refresh rotation stays in that family; a separate login never shares it. */
export class HarnessCredentials {
  private key:Promise<Buffer>|undefined;
  private readonly refreshing=new Map<string,Promise<void>>();
  constructor(private database:JsonDatabase,private sdk:FastCAS){}
  private async encryptionKey(){
    return this.key??=this.loadKey().catch(error=>{this.key=undefined;throw error});
  }
  private async loadKey(){
    await mkdir(this.database.dataDirectory,{recursive:true});
    const path=join(this.database.dataDirectory,'harness-session-vault.key');
    try {
      const file=await open(path,constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY|constants.O_NOFOLLOW,0o600);
      try{await file.writeFile(randomBytes(32));await file.sync()}finally{await file.close()}
    }catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error}
    const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
    try{const stat=await file.stat();if(!stat.isFile()||(stat.mode&0o077)!==0)throw new Error('Harness credential key must be a private regular file');const key=await file.readFile();if(key.length!==32)throw new Error('Invalid Harness credential key');return key}finally{await file.close()}
  }
  private aad(session:Session,saved:Pick<HarnessCredential,'subject'|'expiresAt'>){
    return Buffer.from(JSON.stringify([this.sdk.config.issuer,this.sdk.config.clientId,session.userId,session.familyId??session.id,session.casLinkId,saved.subject,saved.expiresAt]));
  }
  private async seal(session:Session,subject:string,tokens:Tokens):Promise<HarnessCredential>{
    const lifetime=tokens.expires_in??300;
    if(!tokens.access_token||!Number.isFinite(lifetime)||lifetime<=0||lifetime>604800||tokens.token_type&&tokens.token_type.toLowerCase()!=='bearer'||tokens.scope&&!tokens.scope.split(' ').includes('harness:use'))throw required();
    const saved={subject,expiresAt:Date.now()+lifetime*1000},iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',await this.encryptionKey(),iv);
    cipher.setAAD(this.aad(session,saved));
    const encrypted=Buffer.concat([cipher.update(JSON.stringify({access_token:tokens.access_token,refresh_token:tokens.refresh_token}),'utf8'),cipher.final()]);
    return {...saved,sealed:Buffer.concat([iv,cipher.getAuthTag(),encrypted]).toString('base64url')};
  }
  private async unseal(session:Session,saved:HarnessCredential):Promise<Tokens>{
    try{const bytes=Buffer.from(saved.sealed,'base64url'),cipher=createDecipheriv('aes-256-gcm',await this.encryptionKey(),bytes.subarray(0,12));cipher.setAAD(this.aad(session,saved));cipher.setAuthTag(bytes.subarray(12,28));return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]).toString('utf8')) as Tokens}catch{throw required()}
  }
  private session(principal:Principal,state=this.database.snapshot()){
    const session=state.sessions.find(s=>s.id===principal.sessionId&&s.userId===principal.user.id&&!s.revokedAt&&s.expiresAt>new Date().toISOString());
    const user=state.users.find(u=>u.id===principal.user.id&&u.status==='active'&&u.authzVersion===principal.user.authzVersion);
    if(!session||!user||session.authSource!=='fastcas'||session.casIssuer!==this.sdk.config.issuer||!session.casHarness||!state.fastcasLinks.some(l=>l.userId===user.id&&l.issuer===this.sdk.config.issuer&&l.link.id===session.casLinkId&&l.link.subject===session.casHarness!.subject&&l.link.state==='active'))throw required();
    return session;
  }
  async save(principal:Principal,subject:string,tokens:Tokens){
    const session=this.database.snapshot().sessions.find(s=>s.id===principal.sessionId&&s.userId===principal.user.id);
    if(!session)throw required();
    const saved=await this.seal(session,subject,tokens);
    await this.database.mutate(state=>{const current=state.sessions.find(s=>s.id===session.id&&!s.revokedAt);if(!current)throw required();current.casHarness=saved;this.session(principal,state)});
  }
  async token(principal:Principal):Promise<string>{
    let session=this.session(principal);
    const saved=session.casHarness!;
    if(saved.expiresAt<=Date.now()+30_000){
      const family=session.familyId??session.id;
      let pending=this.refreshing.get(family);
      if(!pending){pending=this.refresh(session);this.refreshing.set(family,pending);void pending.finally(()=>this.refreshing.delete(family)).catch(()=>{})}
      await pending;session=this.session(principal);
    }
    const current=session.casHarness!;
    if(current.expiresAt<=Date.now())throw required();
    const tokens=await this.unseal(session,current);
    // Re-check after async key reads / network refresh: logout cannot resurrect authorization.
    if(this.session(principal).casHarness!.sealed!==current.sealed)return this.token(principal);
    return tokens.access_token;
  }
  private async refresh(session:Session){
    const saved=session.casHarness!,tokens=await this.unseal(session,saved),family=session.familyId??session.id;
    if(!tokens.refresh_token){if(saved.expiresAt>Date.now())return;throw required()}
    let next:Tokens;
    try{next=await this.sdk.refresh(tokens.refresh_token)}catch(error){
      const e=error as {error?:string;cause?:{error?:string}};
      if(e.error==='invalid_grant'||e.cause?.error==='invalid_grant'){
        await this.database.mutate(state=>{for(const s of state.sessions)if((s.familyId??s.id)===family)delete s.casHarness});throw required();
      }
      throw new ApiError(503,'harness_fastcas_unavailable','FastCAS 暂时不可用，请稍后重试');
    }
    try{const claims=await this.sdk.verifyAccessToken(next.access_token,this.sdk.config.clientId,['harness:use']);if(claims.sub!==saved.subject)throw required()}catch{
      await this.database.mutate(state=>{for(const s of state.sessions)if((s.familyId??s.id)===family)delete s.casHarness});throw required();
    }
    const renewed=await this.seal(session,saved.subject,{...next,refresh_token:next.refresh_token??tokens.refresh_token});
    await this.database.mutate(state=>{
      for(const s of state.sessions)if((s.familyId??s.id)===family&&!s.revokedAt&&s.casHarness?.sealed===saved.sealed)s.casHarness=renewed;
    });
  }
}
