const assert = require('node:assert/strict');
exports.run = () => {
  const { scoreItem, evaluateReport } = require('../miniprogram/domain/scoring.ts');
  assert.equal(scoreItem('vital',3100,'male',1).score,60);
  assert.equal(scoreItem('vital',3100,'male',3).score,50);
  assert.equal(scoreItem('vital',3100,'female',3).score,80);
  assert.equal(scoreItem('sprint',9.1,'male',1).score,60);
  assert.equal(scoreItem('sprint',9.11,'male',1).score,50);
  assert.equal(scoreItem('reach',0,'male',1).score,20);
  assert.equal(scoreItem('pullup',14,'male',1).score,76);
  assert.equal(scoreItem('pullup',0,'male',1).score,null);
  assert.equal(scoreItem('run1000',193,'male',1).bonus,1);
  assert.equal(scoreItem('run800',148,'female',1).bonus,10);
  const values = {height:170,weight:60,vital:5040,sprint:6.7,reach:24.9,jump:273,pullup:29,run1000:162};
  const units={height:'cm',weight:'kg',vital:'mL',sprint:'秒',reach:'cm',jump:'cm',pullup:'次',run1000:'秒'};
  const report = {sex:'male',collegeYear:1,items:Object.entries(values).map(([id,value])=>({id,value,unit:units[id],status:'measured'}))};
  const rated=evaluateReport(report);
  assert.equal(rated.standardScore,100);assert.equal(rated.bonusScore,20);assert.equal(rated.totalScore,120);assert.equal(rated.grade,'优秀');
  assert.equal(evaluateReport({...report,items:report.items.filter(row=>row.id!=='jump')}).totalScore,null);
  assert.equal(evaluateReport({...report,sex:undefined}).totalScore,null);
  const missing = {...report,items:report.items.map(row=>row.id==='jump'?{...row,status:'missing'}:row)};
  assert.equal(evaluateReport(missing).rows.find(row=>row.id==='jump').valueText,'—');
  const bmi=rated.rows.find(row=>row.id==='bmi');assert.equal(bmi.score,100);
  assert.equal(rated.rows.find(row=>row.id==='height').score,null);
  const femaleValues={height:160,weight:52,vital:3450,sprint:7.4,reach:26.3,jump:208,situp:70,run800:146};
  const femaleUnits={...units,situp:'次',run800:'秒'};
  const female={sex:'female',collegeYear:4,items:Object.entries(femaleValues).map(([id,value])=>({id,value,unit:femaleUnits[id],status:'measured'}))};
  assert.equal(evaluateReport(female).totalScore,120);
  assert(evaluateReport(female).rows.some(row=>row.id==='run800'));
  assert(!evaluateReport(female).rows.some(row=>row.id==='run1000'));
  const { collegeTables } = require('../miniprogram/domain/standards/college-2014.ts');
  for (const [sex,tables] of Object.entries(collegeTables)) for (const [id,table] of Object.entries(tables)) {
    for (let band=0;band<2;band++) for (const [score,value] of table.bands[band]) {
      assert.equal(scoreItem(id,value,sex,band===0?1:3).score,score,`${sex}/${id}/${band}/${value}`);
    }
  }
  console.log('PASS 男女/年级、分档边界、有效零值、BMI、附加分和缺测总分');
};
