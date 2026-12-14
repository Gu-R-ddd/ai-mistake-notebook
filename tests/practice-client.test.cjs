const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const analysis={verdict:'incorrect',errorLocation:'去括号漏乘常数项',reason:'2 应同时乘括号内两项',solution:['2x+6=10','x=2'],tip:'逐项核对乘法分配律'};
const input={question:'解方程 2(x+3)=10。',studentAnswer:'2x+3=10，所以 x=3.5',subject:'高等数学',knowledgePoint:'去括号',errorAnalysis:analysis,privateNote:'DO_NOT_TRANSMIT_PRIVATE_NOTE'};
const result={status:'ok',goal:'练习乘法分配律与方程检验',questions:[
  {id:1,level:'基础巩固',question:'解方程 3(x+2)=15。',answer:'x=3',solution:['3x+6=15','3x=9，x=3'],checkPoint:'常数项也要乘以 3'},
  {id:2,level:'同类应用',question:'解方程 4(x-1)=12。',answer:'x=4',solution:['4x-4=12','4x=16，x=4'],checkPoint:'检查常数项的负号'},
  {id:3,level:'适度进阶',question:'解方程 2(x+1)=x+5。',answer:'x=3',solution:['2x+2=x+5','x=3，代回两边都等于 8'],checkPoint:'移项后代回原方程'}
]};
function client(fetch){
  const ctx=vm.createContext({window:{},fetch,AbortController,setTimeout,clearTimeout,TypeError});
  for(const file of ['prompts.js','ai.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,'..',file),'utf8'),ctx);
  return ctx.window.NotebookAI;
}
function response(value,finish='stop'){return {ok:true,status:200,json:async()=>({choices:[{finish_reason:finish,message:{content:JSON.stringify(value)}}]})};}

test('练习根据原错因生成完整三题，只发送白名单资料，不发送额外笔记或密钥',async()=>{
  let payload;
  const ai=client(async(url,init)=>{assert.equal(url,'https://103.207.68.206:8443/chat/completions');assert.equal('Authorization' in init.headers,false);payload=JSON.parse(init.body);return response(result);});
  const actual=await ai.generatePractice(input);
  assert.equal(actual.questions.length,3);
  assert.equal(actual.questions[0].answer,'x=3');
  assert.equal(actual.promptVersion,'v3');
  assert.equal(actual.reviewPromptVersion,'v1');
  assert.equal(payload.response_format.type,'json_object');
  assert.ok(payload.messages[0].content.includes(analysis.errorLocation));
  assert.ok(!payload.messages[0].content.includes(input.privateNote));
});
test('缺少分析或分析为信息不足时不发送生成请求',async()=>{
  let calls=0;
  const ai=client(async()=>{calls++;return response(result);});
  for(const errorAnalysis of [null,{...analysis,verdict:'insufficient'}])await assert.rejects(ai.generatePractice({...input,errorAnalysis}),/先补全题目/);
  assert.equal(calls,0);
});
test('正确作答也可练习同一知识点，不需要伪造错误',async()=>{
  const ai=client(async()=>response(result));
  const actual=await ai.generatePractice({...input,errorAnalysis:{...analysis,verdict:'correct',errorLocation:'未发现错误'}});
  assert.equal(actual.status,'ok');
  assert.equal(actual.questions.length,3);
});
test('一题缺少答案时拒绝整组结果，不把残缺内容当作成功',async()=>{
  const invalid=structuredClone(result);delete invalid.questions[1].answer;
  const ai=client(async()=>response(invalid));
  await assert.rejects(ai.generatePractice(input),/不完整/);
});
test('重复原题或组内重复的练习会被拒绝',async()=>{
  for(const source of [input.question,result.questions[0].question]){
    const invalid=structuredClone(result);invalid.questions[1].question=source;
    const ai=client(async()=>response(invalid));
    await assert.rejects(ai.generatePractice(input),/重复/);
  }
});
test('生成服务认为信息不足时保留补充要求，不展示猜测出来的题目',async()=>{
  const ai=client(async()=>response({...result,status:'insufficient',message:'请补充原题中的图形条件。'}));
  const actual=await ai.generatePractice(input);
  assert.equal(actual.questions.length,0);
  assert.match(actual.message,/图形条件/);
});
test('练习生成连续截断时停止重试并保留原题、作答和分析',async()=>{
  let calls = 0;
  const before=JSON.stringify(input);
  const ai=client(async()=>{ calls++; return response(result,'length'); });
  await assert.rejects(ai.generatePractice(input),/练习生成内容未完整返回/);
  assert.equal(calls,2);
  assert.equal(JSON.stringify(input),before);
});
test('生成和独立核题截断时各补试一次，核题沿用同一份初稿',async()=>{
  const requests = [];
  const retries = [];
  const draft = structuredClone(result);
  draft.questions[0].answer = 'x=99';
  const ai = client(async (url, init) => {
    requests.push(JSON.parse(init.body));
    if (requests.length === 1 || requests.length === 3) return response({},'length');
    return response(requests.length === 2 ? draft : result);
  });
  const actual = await ai.generatePractice(input, {onProgress:event => {
    if (event.phase === 'output-retry') retries.push(event.task);
  }});
  assert.equal(requests.length, 4);
  assert.deepEqual(retries, ['练习生成','练习核对']);
  for (const [first, retry] of [[requests[0], requests[1]], [requests[2], requests[3]]]) {
    assert.deepEqual(retry.messages, first.messages);
    assert.ok(retry.max_tokens > first.max_tokens);
    assert.equal(retry.reasoning_effort, 'low');
  }
  assert.match(requests[3].messages[0].content, /x=99/);
  assert.equal(actual.questions.length, 3);
  assert.equal(actual.questions[0].answer, 'x=3');
});
test('核题连续截断时停在核题，不重新生成或返回未核对的初稿',async()=>{
  let calls = 0;
  const ai = client(async()=>++calls === 1 ? response(result) : response(result,'length'));
  await assert.rejects(ai.generatePractice(input),/练习核对内容未完整返回/);
  assert.equal(calls,3);
});
test('仅展示独立核对后的结果，不展示答案有误的初稿',async()=>{
  const draft=structuredClone(result);draft.questions[0].answer='x=99';
  let calls=0;
  const ai=client(async()=>response(++calls === 1 ? draft : result));
  const actual=await ai.generatePractice(input);
  assert.equal(calls,2);
  assert.equal(actual.questions[0].answer,'x=3');
});
test('复核请求失败时整体报错，原始资料不变，不回退显示初稿',async()=>{
  let calls=0;
  const before=JSON.stringify(input);
  const ai=client(async()=>++calls === 1 ? response(result) : {ok:false,status:503});
  await assert.rejects(ai.generatePractice(input),/练习核对服务暂时不可用/);
  assert.equal(calls,2);
  assert.equal(JSON.stringify(input),before);
});
test('printf 格式字符串不展示多余转义，内部合法的引号转义仍保留',async()=>{
  const slash=String.fromCharCode(92);
  const draft=structuredClone(result);
  draft.questions[0].question='输出 int a=9,b=4; printf('+slash+'"%d'+slash+'", a/b); 的结果。';
  draft.questions[1].question='阅读 printf("say '+slash+'"hi'+slash+'"", x); 的转义字符。';
  const ai=client(async()=>response(draft));
  const actual=await ai.generatePractice(input);
  assert.ok(actual.questions[0].question.includes('printf("%d", a/b)'));
  assert.ok(actual.questions[1].question.includes(slash+'"hi'+slash+'"'));
});
