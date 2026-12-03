import {callCloud} from './cloud-client'
import type {AutomationSettings,AutomationEvent,HealthAlert} from '../../../shared/system-events'
export const systemEventsService={
 settings:()=>callCloud<AutomationSettings>('admin','getAutomationSettings'),
 save:(value:AutomationSettings)=>callCloud<AutomationSettings>('admin','saveAutomationSettings',[value]),
 events:(page:number)=>callCloud<{items:AutomationEvent[];total:number}>('admin','getAutomationEventPage',[{page,pageSize:20}]),
 check:()=>callCloud('admin','runSystemChecks'),
 alerts:(query:{page:number;pageSize:number;kind:string;search:string;college:string})=>callCloud<{items:HealthAlert[];total:number}>('admin','getHealthAlertPage',[query]),
}
