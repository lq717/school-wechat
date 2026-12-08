import type { AdminStudent } from '../../../miniprogram/admin/models'

// 模拟院系、专业和学生档案，不代表学校真实组织、招生或个人信息。
const programs = [
  ['人工智能与机器人学院', '网络工程'],
  ['人工智能与机器人学院', '人工智能'],
  ['人工智能与机器人学院', '计算机科学与技术'],
  ['人工智能与机器人学院', '网络工程'],
  ['人工智能与机器人学院', '人工智能'],
  ['人工智能与机器人学院', '计算机科学与技术'],
  ['电子信息与人工智能学院', '电子信息工程'],
  ['文学与新闻学院', '汉语言文学'],
  ['外国语学院', '英语'],
  ['经济管理学院', '会计学'],
  ['数学与信息科学学院', '数学与应用数学'],
  ['体育学院', '体育教育'],
]

export function createStudentSeeds(): AdminStudent[] {
  // 前六位保留稳定标识，供扫码、成绩模板及回归场景使用。
  const examples: AdminStudent[] = [
    { id: 'stu-1', name: '陈同学', studentNo: '2026001001', college: programs[0][0], className: '网络工程 2601 班', sex: 'male', collegeYear: 1 },
    { id: 'stu-2', name: '李同学', studentNo: '2026001002', college: programs[1][0], className: '人工智能 2502 班', sex: 'female', collegeYear: 2 },
    { id: 'stu-3', name: '王同学', studentNo: '2026001003', college: programs[2][0], className: '计算机科学与技术 2401 班', sex: 'male', collegeYear: 3 },
    { id: 'stu-4', name: '周同学', studentNo: '2026001004', college: '经济管理学院', className: '会计学 2301 班', sex: 'female', collegeYear: 4 },
    { id: 'stu-5', name: '刘同学', studentNo: '2026001005', college: programs[0][0], className: '网络工程 2602 班', sex: 'male', collegeYear: 1 },
    { id: 'stu-6', name: '赵同学', studentNo: '2026001006', college: '外国语学院', className: '英语 2502 班', sex: 'female', collegeYear: 2 },
  ]
  const surnames = ['张', '李', '王', '赵', '刘', '陈', '杨', '黄', '周', '吴', '徐', '孙', '胡', '朱', '高', '林', '何', '郭', '马', '罗', '梁', '宋', '郑', '谢', '韩', '唐', '冯', '于', '董', '萧']
  const names = ['子涵', '雨桐', '嘉宁', '宇航', '思远', '欣怡', '明轩', '若溪', '文博', '梓宁']
  return examples.concat(Array.from({ length: 294 }, (_, index): AdminStudent => {
    const program = programs[index % programs.length]
    const collegeYear = (Math.floor(index / programs.length) % 4 + 1) as 1 | 2 | 3 | 4
    const cohort = 27 - collegeYear
    return {
      id: 'stu-' + (index + 7),
      studentNo: String(2026001007 + index),
      name: surnames[index % surnames.length] + names[Math.floor(index / surnames.length)],
      college: program[0],
      className: program[1] + ' ' + cohort + '0' + (Math.floor(index / 48) % 3 + 1) + ' 班',
      sex: index % 2 === 0 ? 'male' : 'female',
      collegeYear,
    }
  }))
}
