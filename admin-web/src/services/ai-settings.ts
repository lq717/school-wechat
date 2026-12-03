import {callCloud} from './cloud-client'
import type {AiSettings,ModelConnectionResult} from '../../../shared/ai-settings'
export const aiSettingsService={
 test:(input:AiSettings)=>callCloud<ModelConnectionResult>('admin','testModelConnection',[input]),
 get:()=>callCloud<AiSettings>('admin','getAiSettings'),
 save:(input:AiSettings)=>callCloud<AiSettings>('admin','saveAiSettings',[input]),
}
