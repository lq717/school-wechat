import type { AppointmentService } from '../models/fitness'
import { callCloud } from './cloud-client'
export const appointmentService: AppointmentService = {
  getSlots: () => callCloud('appointment', 'getSlots'),
  getSlot: id => callCloud('appointment', 'getSlot', [id]),
  getBookings: query => callCloud('appointment', 'getBookings',query?[query]:[]),
  getBooking: id => callCloud('appointment', 'getBooking', [id]),
  createBooking: input => callCloud('appointment', 'createBooking', [input]),
  cancelBooking: (id, context) => callCloud('appointment', 'cancelBooking', [id, context]),
  rescheduleBooking: input => callCloud('appointment', 'rescheduleBooking', [input]),
  abandonBooking: (id, context) => callCloud('appointment', 'abandonBooking', [id, context]),
}

