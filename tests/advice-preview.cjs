const {test}=require('node:test'),assert=require('node:assert/strict')
const {createAdvicePreview}=require('./fixtures/analysis-preview.cjs')
test('local advice fixture supplies summary, priorities and four independently selectable weeks',()=>{
 const report={date:'2026-11-30',academicYear:'2026—2027',sex:'male'}
 const value=createAdvicePreview(report)
 assert.equal(value.status,'ready');assert.equal(value.reportDate,report.date);assert.equal(value.academicYear,report.academicYear)
 assert(value.advice.summary);assert(value.advice.shorts.every(item=>item.reason));assert(value.advice.weaks.every(item=>item.reason))
 assert.equal(value.advice.weeks.length,4);assert.equal(value.advice.weeks[0].days.length,3)
 assert.notEqual(value.advice.weeks[0].stageNote,value.advice.weeks[1].stageNote)
 value.advice.weeks[0].days.length=0
 assert.equal(createAdvicePreview(report).advice.weeks[0].days.length,3,'fixture results must not share mutable arrays')
})
