/** 前端业务契约；数据字段及身份核验方式待与后端共同确认。 */
export type BookingStatus = 'reserved' | 'checked_in' | 'entered' | 'completed' | 'cancelled' | 'absent' | 'withdrawn'
export type SlotStatus = 'open' | 'full' | 'closed' | 'paused'
export interface Student {
  id: string
  name: string
  studentNo: string
  college: string
  className: string
}
export interface TestSlot {
  id: string
  startAt: string
  endAt: string
  cancelUntil: string
  roundId: string
  date: string
  time: string
  location: string
  remaining: number
  capacity: number
  status: SlotStatus
  statusText: string
  bookingDeadline: string
  checkInDeadline: string
}
export interface Booking {
  id: string
  slotId: string
  roundName: string
  date: string
  time: string
  location: string
  status: BookingStatus
  statusText: string
  credential: string
  notice: string
  actions: { cancel: boolean; reschedule: boolean; abandon: boolean }
}
export interface TestItem {
  scoreSource?: 'school_review'
  reviewReason?: string
  reviewBonus?: number
  id: string
  name: string
  value: number | null
  unit: string
  score: number | null
  status: 'measured' | 'missing' | 'exempt' | 'pending'
  statusText: string
}
export interface FitnessReport {
  source?: 'import' | 'exempt'
  scoringVersion?: string
  sex?: 'male' | 'female'
  collegeYear?: 1 | 2 | 3 | 4
  id: string
  academicYear: string
  batch: string
  date: string
  totalScore: number | null
  grade: string
  updatedAt: string
  items: TestItem[]
}
export interface ResultQuery { academicYear?: string }
export interface MutationContext { requestId: string }
export interface BookingInput extends MutationContext { slotId: string }
export interface BookingChange extends BookingInput { bookingId: string }
export interface BindingInput { studentNo: string; name: string }
export interface IdentityService {
  getStudent(): Promise<Student | null>
  bindStudent(input: BindingInput): Promise<Student>
}
export interface AppointmentService {
  getSlots(): Promise<TestSlot[]>
  getSlot(id: string): Promise<TestSlot>
  getBookings(query?:{status?:'active';slotId?:string}): Promise<Booking[]>
  getBooking(id: string): Promise<Booking>
  createBooking(input: BookingInput): Promise<Booking>
  cancelBooking(id: string, context: MutationContext): Promise<Booking>
  rescheduleBooking(input: BookingChange): Promise<Booking>
  abandonBooking(id: string, context: MutationContext): Promise<Booking>
}
export interface ResultService {
  getReports(query?: ResultQuery): Promise<FitnessReport[]>
  getReport(id: string): Promise<FitnessReport>
}

