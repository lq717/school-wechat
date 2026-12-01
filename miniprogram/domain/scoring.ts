import type { FitnessReport, TestItem } from '../models/fitness'
import { collegeTables } from './standards/college-2014'

export interface ScoredItem {
  score: number | null
  bonus: number
  grade: string
  reason: string
  standards: { score: string; threshold: string }[]
}
export interface ScoreRow extends ScoredItem {
  id: string; name: string; unit: string; valueText: string; weight: number; tone: string
}
const round = (value: number) => Math.round((value + Number.EPSILON) * 10) / 10
export function scoreGrade(score: number): string {
  return score >= 90 ? '优秀' : score >= 80 ? '良好' : score >= 60 ? '及格' : '不及格'
}
export function measurement(id: string, value: number): string {
  return id === 'run1000' || id === 'run800' ? Math.floor(value / 60) + '′' + String(value % 60).padStart(2, '0') + '″' : String(value)
}
export function scoreItem(id: string, value: number, sex: string, year: number): ScoredItem {
  const none = (reason: string, grade = '待评定'): ScoredItem => ({score:null,bonus:0,grade,reason,standards:[]})
  if (!['male','female'].includes(sex) || ![1,2,3,4].includes(year)) return none('性别或测试年级信息待完善')
  const table = collegeTables[sex]?.[id]
  if (!table) return none('本项目不适用该性别的大学评分表')
  if (!Number.isFinite(value) || (id !== 'reach' && value < 0) || (['vital','sprint','run1000','run800'].includes(id) && value === 0) || (['pullup','situp'].includes(id) && !Number.isInteger(value))) return none('测量值有误，请核实')
  const rows = table.bands[year <= 2 ? 0 : 1]
  const standards = rows.map(([score, threshold]) => ({score:String(score),threshold:(table.lowerIsBetter ? '≤ ' : '≥ ') + measurement(id,threshold)}))
  const match = rows.find(([,threshold]) => table.lowerIsBetter ? value <= threshold : value >= threshold)
  if (!match) return {...none('未达到表列最低计分档，需学校核分','不及格'),standards}
  let bonus = 0
  const best = rows[0][1]
  if (id === 'pullup') bonus = Math.min(10, Math.max(0, value - best))
  const extras = id === 'situp' ? [2,4,6,7,8,9,10,11,12,13] : id === 'run1000' ? [4,8,12,16,20,23,26,29,32,35] : id === 'run800' ? [5,10,15,20,25,30,35,40,45,50] : []
  const difference = id === 'situp' ? value - best : best - value
  if (extras.length) bonus = extras.filter(threshold => difference >= threshold).length
  return {score:match[0],bonus,grade:scoreGrade(match[0]),reason:table.source + ' · ' + (year <= 2 ? '大一大二' : '大三大四'),standards}
}
export function evaluateReport(report: Pick<FitnessReport,'sex'|'collegeYear'|'items'|'source'>) {
  const sex = report.sex || '', year = report.collegeYear || 0
  const validContext = ['male','female'].includes(sex) && [1,2,3,4].includes(year)
  // Only a server-recognized whole-report exemption receives the fixed score.
  const wholeExempt = validContext && report.source === 'exempt' && report.items.length === 8
    && report.items.every(item => item.status === 'exempt' && item.value === null)
  const strength = sex === 'female' ? 'situp' : 'pullup', endurance = sex === 'female' ? 'run800' : 'run1000'
  const definitions: [string,string,string,number][] = [
    ['height','身高','cm',0],['weight','体重','kg',0],['bmi','体重指数 BMI','kg/m²',15],
    ['vital','肺活量','mL',15],['sprint','50 米跑','秒',20],['reach','坐位体前屈','cm',10],
    ['jump','立定跳远','cm',10],[strength,sex === 'female' ? '1 分钟仰卧起坐' : '引体向上','次',10],
    [endurance,sex === 'female' ? '800 米跑' : '1000 米跑','分秒',20],
  ]
  const input = (id: string) => report.items.find(item => item.id === id)
  const measured = (item: TestItem | undefined) => !!item && item.status === 'measured' && item.value !== null && Number.isFinite(item.value)
  const rows: ScoreRow[] = definitions.map(([id,name,unit,weight]) => {
    const item = input(id)
    let value = item?.value ?? null
    let result: ScoredItem = {score:null,bonus:0,grade:'待评定',reason:'',standards:[]}
    if (id === 'bmi') {
      const height = input('height'), mass = input('weight')
      if (measured(height) && measured(mass) && height!.value! > 0 && mass!.value! > 0 && height!.unit === 'cm' && mass!.unit === 'kg') {
        value = round(mass!.value! / Math.pow(height!.value! / 100,2))
        if (validContext) {
          const low = sex === 'male' ? 17.9 : 17.2
          const label = value < low ? '低体重' : value < 24 ? '正常' : value < 28 ? '超重' : '肥胖'
          result = {score:label === '正常' ? 100 : label === '肥胖' ? 60 : 80,bonus:0,grade:label,
            reason:'BMI＝体重(kg)／身高(m)²；保留1位小数匹配区间',
            standards:[{score:'100',threshold:low + '～23.9（正常）'},{score:'80',threshold:'≤' + (low - 0.1).toFixed(1) + '（低体重）'},{score:'80',threshold:'24.0～27.9（超重）'},{score:'60',threshold:'≥28.0（肥胖）'}]}
        }
      } else result.grade = '待完善'
    } else if (!measured(item)) {
      value = null
      result.grade = item?.status === 'exempt' ? '免测' : item?.status === 'pending' ? '未发布' : '缺测'
    } else if (id === 'height' || id === 'weight') {
      result.grade = value! > 0 && item!.unit === unit ? '已测量' : '数据异常'
      result.reason = '用于计算 BMI，不单独计分'
    } else if (item!.unit !== unit && !(unit === '分秒' && item!.unit === '秒')) result.reason = '计量单位不匹配，请核实'
    else result = scoreItem(id,value!,sex,year)
    if (validContext && weight > 0 && id !== 'bmi' && measured(item) && item?.scoreSource === 'school_review'
      && typeof item.score === 'number' && item.score >= 0 && item.score <= 100 && item.reviewReason) {
      const bonus = item.reviewBonus || 0
      result = {score:item.score,bonus,grade:scoreGrade(item.score),reason:'学校核分：' + item.reviewReason,standards:result.standards}
    }
    if (wholeExempt) {
      value = null
      result = {score:null,bonus:0,grade:'免测',reason:'整次免测，单项不计分',standards:[]}
    }
    const tone = ['优秀','正常','良好'].includes(result.grade) ? 'success' : ['不及格','数据异常'].includes(result.grade) ? 'danger' : ['及格','超重','低体重','肥胖'].includes(result.grade) ? 'warning' : 'neutral'
    return {id,name,unit,weight,valueText:value === null ? '—' : measurement(id,value),tone,...result}
  })
  const complete = wholeExempt || validContext && rows.filter(row => row.weight > 0).every(row => row.score !== null)
  const standardScore = wholeExempt ? 60 : complete ? round(rows.reduce((sum,row) => sum + (row.score || 0) * row.weight / 100,0)) : null
  const bonusScore = rows.reduce((sum,row) => sum + row.bonus,0)
  const totalScore = standardScore === null ? null : round(standardScore + bonusScore)
  const issues: Record<string,number>={}
  rows.filter(row=>row.weight>0 && row.score===null).forEach(row=>{
    const label=['缺测','免测','未发布'].includes(row.grade)?row.grade:'待核分'
    issues[label]=(issues[label] || 0)+1
  })
  const pendingSummary=complete?'':(!validContext?'评分身份待完善':Object.entries(issues).map(([label,count])=>count+'项'+label).join(' · '))
  return {recognitionText:wholeExempt ? '整次免测，按 60 分认定' : '',pendingSummary,rows,standardScore,bonusScore,totalScore,grade:totalScore === null ? '待评定' : scoreGrade(totalScore),
    context:validContext ? (sex === 'male' ? '男生' : '女生') + ' · ' + ['','大一','大二','大三','大四'][year] : '评分身份待完善',
    group:validContext ? (year <= 2 ? '大一大二组' : '大三大四组') : '组别待确认', complete}
}
