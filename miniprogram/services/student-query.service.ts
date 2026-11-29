import {callCloud} from './cloud-client'
import type {Booking,FitnessReport,TestSlot} from '../models/fitness'
export interface QueryPage<T>{items:T[];total:number;page:number;pageSize:number}
export const studentQueryService={
 slotBrowser:(query:{date?:string;month?:string;page:number;period:string;bookingId?:string})=>callCloud<QueryPage<TestSlot&{activeBookingId?:string}>&{calendar:Pick<TestSlot,'date'|'status'|'remaining'>[];months:{first:string;last:string};date:string;booking:Booking|null;bookingId:string}>('appointment','getSlotBrowser',[{...query,pageSize:20}]),
 bookings:(page:number,status:string)=>callCloud<QueryPage<Booking>>('appointment','getBookingPage',[{page,pageSize:20,status}]),
 reports:(page:number)=>callCloud<QueryPage<FitnessReport>>('fitness','getReportPage',[{page,pageSize:20}]),
}
