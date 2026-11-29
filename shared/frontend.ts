// 类型出口以现有前端模型为准；不引入运行时依赖。
export type {
  Student, TestSlot, Booking, BookingStatus, FitnessReport, TestItem,
  IdentityService, AppointmentService, ResultService,
  BookingInput, BookingChange, MutationContext, BindingInput,
} from '../miniprogram/models/fitness'
export type {
  AdminService, AdminStudent, AdminSession, AdminBooking, BookingPageQuery,
  BookingPage, SessionInput, ResultBatch, ImportMeta, ImportPreview,
} from '../miniprogram/admin/models'
