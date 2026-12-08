import type { Student, FitnessReport, TestItem } from '../../../miniprogram/models/fitness'
export const students: Student[] = [
  { id: 'demo-student', name: '陈同学', studentNo: '243101401001',
    college: '人工智能与机器人学院', className: '网络工程 2401 班' },
  { id: 'demo-student-2', name: '李同学', studentNo: '243101402002',
    college: '人工智能与机器人学院', className: '人工智能 2401 班' },
  { id: 'demo-student-3', name: '王同学', studentNo: '243101403003',
    college: '人工智能与机器人学院', className: '计算机科学与技术 2401 班' },
]
// 学院名称参考学校公开信息；姓名、学号和班级均为虚构测试数据。
const programs = [
  ['人工智能与机器人学院', '网络工程'],
  ['人工智能与机器人学院', '人工智能'],
  ['人工智能与机器人学院', '计算机科学与技术'],
  ['外国语学院', '商务英语'],
  ['经济管理学院', '会计学'],
  ['教育科学学院', '心理学'],
  ['法学与公共管理学院', '社会工作'],
  ['文学与历史文化学院', '汉语国际教育'],
]
const surnames = ['张', '赵', '刘', '周', '吴', '郑', '杨', '徐', '孙', '胡', '林', '何']
const givenNames = ['雨桐', '宇航', '思远', '欣怡', '明轩']
students.push(...Array.from({length:57}, (_, index): Student => {
  const [college, major] = programs[index % programs.length]
  const cohort = 23 + index % 4
  const classNumber = Math.floor(index / programs.length) % 3 + 1
  return {
    id: 'demo-student-' + (index + 4),
    name: surnames[index % surnames.length] + givenNames[Math.floor(index / surnames.length)],
    studentNo: '24310140' + (index % 9 + 1) + '0' + String(index + 4).padStart(2, '0'),
    college,
    className: major + ' ' + cohort + '0' + classNumber + ' 班',
  }
}))
// 学生端默认展示第一位学生；扩充名单供多学院、专业、班级样例使用。
export const student: Student = students[0]
function item(id: string, name: string, value: number | null, unit: string): TestItem {
  return {id,name,value,unit,score:null,status:value === null ? 'missing' : 'measured',statusText:value === null ? '缺测' : '已测量'}
}
// Mock 测量数据；分数由同一份2014大学国标规则生成，不再独立写死总分。
export const reports: FitnessReport[] = [
  { id: 'report-2026', academicYear: '2026—2027', batch: '秋季体测 · 第一批', sex: 'male', collegeYear: 3,
    date: '2026-11-10', totalScore: null, grade: '', updatedAt: '2026-11-18 16:30',
    items: [
      item('height','身高',172,'cm'), item('weight','体重',62,'kg'), item('vital','肺活量',3800,'mL'),
      item('sprint','50米跑',7.8,'秒'), item('jump','立定跳远',230,'cm'), item('reach','坐位体前屈',0,'cm'),
      item('pullup','引体向上',12,'次'), item('run1000','1000米跑',245,'秒'),
    ] },
  { id: 'report-2025', academicYear: '2025—2026', batch: '秋季体测 · 第一批', sex: 'male', collegeYear: 2,
    date: '2025-11-12', totalScore: null, grade: '', updatedAt: '2025-11-20 09:00',
    items: [
      item('height','身高',171,'cm'), item('weight','体重',60,'kg'), item('vital','肺活量',3700,'mL'),
      item('sprint','50米跑',8.1,'秒'), item('jump','立定跳远',null,'cm'), item('reach','坐位体前屈',5.1,'cm'),
      item('pullup','引体向上',11,'次'), item('run1000','1000米跑',255,'秒'),
    ] },
]

