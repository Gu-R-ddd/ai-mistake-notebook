const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const input={question:'解方程 2(x+3)=10',studentAnswer:'2x+3=10，所以 x=3.5',subject:'高等数学',knowledgePoint:'去括号',expected:'DO_NOT_SEND_EXPECTED_ANSWER'};
const analysis={verdict:'incorrect',errorLocation:'去括号时漏乘常数项',reason:'应为 2x+6',solution:['2x+6=10','x=2'],tip:'检查括号内每一项是否都乘以 2。',additionalInfo:[]};
function client(fetch){
  const ctx=vm.createContext({window:{},fetch,AbortController,setTimeout,clearTimeout,TypeError});
  for(const file of ['prompts.js','ai.js']) vm.runInContext(fs.readFileSync(path.join(__dirname,'..',file),'utf8'),ctx);
  return ctx.window.NotebookAI;
}
function response(result,finish='stop'){return {ok:true,status:200,json:async()=>({choices:[{finish_reason:finish,message:{content:JSON.stringify(result)}}]})};}

test('分析发送真实作答而不包含测试标准答案，保留四个字段和版本',async()=>{
  let body;
  const ai=client(async(url,init)=>{body=JSON.parse(init.body);assert.equal('Authorization' in init.headers,false);return response(analysis);});
  const actual=await ai.analyzeError(input);
  assert.equal(actual.verdict,'incorrect');
  assert.equal(actual.solution[1],'x=2');
  assert.equal(actual.promptVersion,'v3');
  assert.ok(body.messages[0].content.includes('2x+3=10'));
  assert.ok(!body.messages[0].content.includes(input.expected));
  assert.equal(body.response_format.type,'json_object');
});
test('正确作答保留 correct，不强制生成错误',async()=>{
  const ai=client(async()=>response({...analysis,verdict:'correct',errorLocation:'未发现错误'}));
  assert.equal((await ai.analyzeError(input)).verdict,'correct');
});
test('信息不足时不展示假定解法，并保留补充条件',async()=>{
  const ai=client(async()=>response({...analysis,verdict:'insufficient',solution:['不应展示的假定解法'],additionalInfo:['请补充图形和尺寸']}));
  const actual=await ai.analyzeError(input);
  assert.equal(actual.solution.length,0);
  assert.equal(actual.additionalInfo[0],'请补充图形和尺寸');
});
test('没有学生作答时不会调用模型',async()=>{
  let calls=0;
  const ai=client(async()=>{calls++;return response(analysis);});
  await assert.rejects(ai.analyzeError({...input,studentAnswer:'  '}),/填写你的答案/);
  assert.equal(calls,0);
});
test('不完整的分析结果不被用于页面',async()=>{
  const ai=client(async()=>response({...analysis,solution:[]}));
  await assert.rejects(ai.analyzeError(input),/缺少完整解法/);
});
test('分析截断时使用相同输入补试一次，并保留推理', async () => {
  const requests = [];
  const progress = [];
  const ai = client(async (url, init) => {
    requests.push(JSON.parse(init.body));
    if (requests.length === 1) return response({}, 'length');
    return response(analysis);
  });
  assert.equal((await ai.analyzeError(input, {onProgress:event => progress.push(event.phase)})).verdict, 'incorrect');
  assert.equal(requests.length, 2);
  assert.equal(requests[0].reasoning_effort, undefined);
  assert.equal(requests[1].reasoning_effort, 'low');
  assert.ok(requests[1].max_tokens > requests[0].max_tokens);
  assert.deepEqual(requests[1].messages, requests[0].messages);
  assert.deepEqual(progress, ['analysis-retry']);
});

test('两次分析都截断时保留原始输入并提示重试',async()=>{
  const original=JSON.stringify(input);
  let calls = 0;
  const ai=client(async()=>{ calls++; return response(analysis,'length'); });
  await assert.rejects(ai.analyzeError(input),/分析内容未完整返回/);
  assert.equal(calls, 2);
  assert.equal(JSON.stringify(input),original);
});
