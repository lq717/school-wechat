import type { AdminService } from '../../../miniprogram/admin/models'
import { callCloud } from './cloud-client'
export const adminService: AdminService = {
  getSessions: () => callCloud('admin', 'getSessions'),
  getSession: id => callCloud('admin', 'getSession', [id]),
  saveSession: (input, id, version) => callCloud('admin', 'saveSession', [input, id, version]),
  setSessionState: (id, state, version) => callCloud('admin', 'setSessionState', [id, state, version]),
  getBookings: id => callCloud('admin', 'getBookings', id ? [id] : []),
  getBookingPage: query => callCloud('admin', 'getBookingPage', [query]),
  findCredential: credential => callCloud('checkin', 'findCredential', [credential]),
  changeBooking: (id, action, version) => callCloud('checkin', 'changeBooking', [id, action, version]),
  getStudents: () => callCloud('admin', 'getStudents'),
  updateStudents: (ids, patch) => callCloud('admin', 'updateStudents', [ids, patch]),
  importStudents: csv => callCloud('admin', 'importStudents', [csv]),
  getResultBatches: () => callCloud('admin', 'getResultBatches'),
  setPublished: (id, published, version) => callCloud('admin', 'setPublished', [id, published, version]),
  previewImport: (csv, meta) => callCloud('admin', 'previewImport', [csv, meta]),
  confirmImport: token => callCloud('admin', 'confirmImport', [token]),
}
export type {
  AdminStudent, AdminSession, AdminBooking, SessionInput, SessionState,
  ResultBatch, ResultRecord, ImportPreview,
} from '../../../miniprogram/admin/models'

