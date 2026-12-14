const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const input={question:'解方程 2(x+3)=10。',studentAnswer:'2x+3=10，所以 x=3.5。',subject:'高等数学',knowledgePoint:'去括号'};
const analysis={verdict:'incorrect',errorLocation:'去括号漏乘常数项',reason:'2 应同时乘两项',solution:['2x+6=10','x=2'],tip:'逐项核对'};
const practice={status:'ok',goal:'练习去括号',questions:[1,2,3].map(id=>({id,question:'练习'+id,answer:'答案'+id,solution:['第一步','第二步']}))};
function setup(overrides={}) {
  const ctx=vm.createContext({window:{}});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'..','workflow.js'),'utf8'),ctx);
  const count={ocr:0,analysis:0,practice:0,save:0};
  const state={input:{...input},analysis:null,practice:null};
  const events=[];
  const handlers={
    recognizeImage:async()=>{count.ocr++;return {question:input.question,subject:input.subject,knowledgePoint:input.knowledgePoint,needsReview:false,uncertainParts:[]};},
    analyzeError:async()=>{count.analysis++;return analysis;},
    generatePractice:async()=>{count.practice++;return practice;},
    save:async value=>{count.save++;return {id:1,...value};},
    onOCR:value=>{state.input={...state.input,question:value.question,subject:value.subject,knowledgePoint:value.knowledgePoint};},
    onAnalysis:value=>{state.analysis={sourceSignature:JSON.stringify(state.input),result:value};},
    onPractice:value=>{state.practice=value;},
    onStep:event=>events.push(event),
  };
  Object.assign(handlers,overrides(count,state,events));
  const processor=ctx.window.NotebookWorkflow.createProcessor(handlers);
  const request=extra=>({input:{...state.input},analysis:state.analysis,practice:state.practice,subjects:['高等数学'],...extra});
  return {processor,count,state,events,request};
}
const plain=value=>JSON.parse(JSON.stringify(value));

test('文字题按分析→练习→保存顺序完成，保存完整字段',async()=>{
  const h=setup(()=>({}));
  const result=await h.processor.processMistake(h.request());
  assert.equal(result.ok,true);
  assert.deepEqual(h.count,{ocr:0,analysis:1,practice:1,save:1});
  assert.equal(result.record.studentAnswer,input.studentAnswer);
  assert.equal(result.record.practiceSet.questions.length,3);
  assert.deepEqual(h.events.filter(e=>e.state==='running').map(e=>e.step),['analysis','practice','save']);
});
test('图片流程先识别，题目更新后分析，但学生作答保持原样',async()=>{
  let observed;
  const h=setup(count=>({analyzeError:async value=>{count.analysis++;observed=plain(value);return analysis;}}));
  h.state.input.question='';
  const result=await h.processor.processMistake(h.request({imageDataUrl:'image-A'}));
  assert.equal(result.ok,true);
  assert.equal(observed.question,input.question);
  assert.equal(observed.studentAnswer,input.studentAnswer);
  assert.equal(h.count.ocr,1);
});
test('缺少作答时不消耗任何 AI 请求',async()=>{
  const h=setup(()=>({}));
  const result=await h.processor.processMistake(h.request({input:{...input,studentAnswer:''},imageDataUrl:'image-A'}));
  assert.equal(result.step,'validation');
  assert.equal(result.ok,false);
  assert.deepEqual(h.count,{ocr:0,analysis:0,practice:0,save:0});
});
test('OCR失败后不执行下游，原题和作答不变',async()=>{
  const h=setup(count=>({recognizeImage:async()=>{count.ocr++;throw Error('识别网络连接失败');}}));
  const before=JSON.stringify(h.state.input);
  const result=await h.processor.processMistake(h.request({imageDataUrl:'image-A'}));
  assert.equal(result.step,'ocr');assert.equal(result.retryable,true);
  assert.deepEqual(h.count,{ocr:1,analysis:0,practice:0,save:0});
  assert.equal(JSON.stringify(h.state.input),before);
});
test('分析超时后继续，不重复OCR，保留已识别题目',async()=>{
  const h=setup(count=>({analyzeError:async()=>{count.analysis++;if(count.analysis===1)throw Error('分析超时');return analysis;}}));
  const first=await h.processor.processMistake(h.request({imageDataUrl:'image-A'}));
  assert.equal(first.step,'analysis');assert.equal(first.ok,false);
  assert.equal(h.state.input.studentAnswer,input.studentAnswer);
  const second=await h.processor.processMistake(h.request({imageDataUrl:'image-A'}));
  assert.equal(second.ok,true);
  assert.deepEqual(h.count,{ocr:1,analysis:2,practice:1,save:1});
});
test('练习失败后继续，只重试练习和保存，不重做分析',async()=>{
  const h=setup(count=>({generatePractice:async()=>{count.practice++;if(count.practice===1)throw Error('练习核对连接失败');return practice;}}));
  assert.equal((await h.processor.processMistake(h.request())).step,'practice');
  assert.equal(h.state.analysis.result.verdict,'incorrect');
  assert.equal((await h.processor.processMistake(h.request())).ok,true);
  assert.deepEqual(h.count,{ocr:0,analysis:1,practice:2,save:1});
});
test('保存失败后继续复用全部AI结果，完成保存',async()=>{
  const h=setup(count=>({save:async value=>{count.save++;if(count.save===1)throw Error('存储空间不足');return {id:1,...value};}}));
  assert.equal((await h.processor.processMistake(h.request())).step,'save');
  assert.equal(h.state.practice.questions.length,3);
  assert.equal((await h.processor.processMistake(h.request())).ok,true);
  assert.deepEqual(h.count,{ocr:0,analysis:1,practice:1,save:2});
});
test('不确定的OCR先暂停，明确核对后沿用人工修正文字继续',async()=>{
  let seen;
  const h=setup(count=>({
    recognizeImage:async()=>{count.ocr++;return {question:'待核对题目',subject:'高等数学',knowledgePoint:'去括号',needsReview:true,uncertainParts:['常数不清楚']};},
    analyzeError:async value=>{count.analysis++;seen=value.question;return analysis;},
  }));
  const first=await h.processor.processMistake(h.request({imageDataUrl:'image-A'}));
  assert.equal(first.paused,true);assert.equal(first.step,'ocr');assert.equal(h.count.analysis,0);
  h.state.input.question='人工核对后的完整题目';
  assert.equal((await h.processor.processMistake(h.request({imageDataUrl:'image-A'}))).paused,true);
  const done=await h.processor.processMistake(h.request({imageDataUrl:'image-A',confirmReview:true}));
  assert.equal(done.ok,true);assert.equal(seen,'人工核对后的完整题目');assert.equal(h.count.ocr,1);
});
test('分析信息不足时展示结果并停止，不能自动生成或保存',async()=>{
  const h=setup(count=>({analyzeError:async()=>{count.analysis++;return {...analysis,verdict:'insufficient',solution:[]};}}));
  const result=await h.processor.processMistake(h.request());
  assert.equal(result.paused,true);assert.equal(result.step,'analysis');
  assert.equal(h.state.analysis.result.verdict,'insufficient');
  assert.equal(h.count.practice,0);assert.equal(h.count.save,0);
});
test('输入变动后不复用旧分析或旧练习',async()=>{
  const h=setup(()=>({}));
  assert.equal((await h.processor.processMistake(h.request())).ok,true);
  h.state.input.studentAnswer='修改后的新作答';
  assert.equal((await h.processor.processMistake(h.request())).ok,true);
  assert.equal(h.count.analysis,2);assert.equal(h.count.practice,2);
});
test('双击或并发调用不会产生两份AI请求或重复保存',async()=>{
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  const h=setup(count=>({analyzeError:async()=>{count.analysis++;await gate;return analysis;}}));
  const first=h.processor.processMistake(h.request());
  const second=await h.processor.processMistake(h.request());
  assert.equal(second.ok,false);assert.equal(second.step,'validation');
  release();assert.equal((await first).ok,true);
  assert.equal(h.count.analysis,1);assert.equal(h.count.save,1);
});
test('重试与独立核对进度可见，但不暴露原始上游错误',async()=>{
  const h=setup(count=>({
    analyzeError:async(value,options)=>{count.analysis++;options.onProgress({phase:'output-retry',task:'分析'});return analysis;},
    generatePractice:async(value,options)=>{count.practice++;options.onProgress({phase:'retry'});options.onProgress({phase:'review'});options.onProgress({phase:'output-retry',task:'练习核对'});return practice;},
  }));
  assert.equal((await h.processor.processMistake(h.request())).ok,true);
  assert.ok(h.events.some(e=>e.step==='analysis' && e.message.includes('分析返回不完整')));
  assert.ok(h.events.some(e=>e.step==='practice' && e.message.includes('练习核对返回不完整')));
  assert.ok(h.events.some(e=>e.message.includes('正在重试一次')));
  assert.ok(h.events.some(e=>e.message.includes('核对题意与答案')));
});
