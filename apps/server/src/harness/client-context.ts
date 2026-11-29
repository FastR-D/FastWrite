import {AsyncLocalStorage} from 'node:async_hooks'
import {HarnessClient} from '@fastrd/harness-client'
import {applicationClient} from '@fastrd/harness-client/node'
export const harnessRequestContext=new AsyncLocalStorage<{token:()=>Promise<string>}>()
export function requestHarnessClient(){const context=harnessRequestContext.getStore();if(context)return new HarnessClient({url:process.env.FASTHARNESS_URL??'http://127.0.0.1:4780/api/harness/v1',token:context.token});if(process.env.FASTHARNESS_URL?.startsWith('https:'))throw new Error('Cloud Harness requires an authenticated FastCAS request');return applicationClient()}
