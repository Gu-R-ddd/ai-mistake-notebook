const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const subjects = ['高等数学', '线性代数', '其他'];
const photo = 'data:image/jpeg;base64,aGVsbG8=';

function client(fetch) {
  const context = vm.createContext({window:{},fetch,AbortController,setTimeout,clearTimeout,TypeError});
  for (const name of ['prompts.js','ai.js']) vm.runInContext(fs.readFileSync(path.join(__dirname,'..',name),'utf8'),context);
  return context.window.NotebookAI;
}
function response(content, finish = 'stop') {
  return {ok:true,status:200,json:async()=>({choices:[{finish_reason:finish,message:{content}}]})};
}
const result = JSON.stringify({question:'求 f(x)=x²−2x 的最小值。',subject:'高等数学',knowledgePoint:'函数最值',needsReview:false,uncertainParts:[]});

test('图片请求经公开 Worker 发送结构化输入，前端不发送密钥', async () => {
  let request;
  const ai = client(async (url,init) => { request={url,init}; return response(result); });
  const actual = await ai.recognizeImage(photo,subjects);
  assert.equal(actual.question,'求 f(x)=x²−2x 的最小值。');
  assert.equal(actual.subject,'高等数学');
  assert.equal(actual.knowledgePoint,'函数最值');
  assert.equal(request.url,'https://103.207.68.206:8443/chat/completions');
  const body = JSON.parse(request.init.body);
  assert.equal(body.messages[0].content[1].image_url.url,photo);
  assert.equal(body.response_format.type,'json_object');
  assert.ok(body.messages[0].content[0].text.includes('不要解题'));
  assert.equal('Authorization' in request.init.headers,false);
});
test('无法辨认的图片不产生空白题目', async () => {
  const ai=client(async()=>response('{"question":"","subject":"其他"}'));
  await assert.rejects(ai.recognizeImage(photo,subjects),/没有识别到清晰/);
});
test('不合法的输出返回可操作的错误', async () => {
  const ai=client(async()=>response('不是 JSON'));
  await assert.rejects(ai.recognizeImage(photo,subjects),/格式异常/);
});
test('认证失败不向页面转发上游密钥错误内容', async () => {
  let calls=0;
  const ai=client(async()=>{calls++;return {ok:false,status:401,json:async()=>({error:'private-value'})};});
  await assert.rejects(ai.recognizeImage(photo,subjects),/认证失败/);
  assert.equal(calls,1);
});
test('不确定的科目回退到其他并保留核对提示', async () => {
  const ai=client(async()=>response('{"question":"题目","subject":"未知科目","uncertainParts":["第二个符号不清楚"]}'));
  const actual=await ai.recognizeImage(photo,subjects);
  assert.equal(actual.subject,'其他');
  assert.equal(actual.needsReview,true);
  assert.ok(actual.uncertainParts.includes('第二个符号不清楚'));
});
test('超时会中止请求并提示重试', async () => {
  const ai=client((url,init)=>new Promise((resolve,reject)=>{
    init.signal.addEventListener('abort',()=>{ const error=new Error('aborted');error.name='AbortError';reject(error); },{once:true});
  }));
  await assert.rejects(ai.recognizeImage(photo,subjects,{timeoutMs:15}),/识别超时/);
});
test('被截断的结果不被当作完整识别内容', async () => {
  const ai=client(async()=>response(result,'length'));
  await assert.rejects(ai.recognizeImage(photo,subjects),/未完整返回/);
});
test('持续网络失败最多尝试两次并给出友好提示', async () => {
  let calls=0;
  const ai=client(async()=>{calls++;throw new TypeError('network');});
  await assert.rejects(ai.recognizeImage(photo,subjects,{retryDelayMs:0}),/网络连接失败/);
  assert.equal(calls,2);
});
test('临时连接关闭后自动重试一次并返回识别结果',async()=>{
  let calls=0;
  const ai=client(async()=>{calls++;if(calls===1)throw new TypeError('ERR_CONNECTION_CLOSED');return response(result);});
  const actual=await ai.recognizeImage(photo,subjects,{retryDelayMs:0});
  assert.equal(calls,2);
  assert.equal(actual.subject,'高等数学');
  assert.equal(actual.question,'求 f(x)=x²−2x 的最小值。');
});
test('非支持图片不会发起 API 请求', async () => {
  let called=false;
  const ai=client(async()=>{ called=true; });
  await assert.rejects(ai.recognizeImage('data:image/svg+xml;base64,AA==',subjects),/请先选择/);
  assert.equal(called,false);
});

test('逐行转录作答，保留错误步骤、空行和看不清的标记', async () => {
  const lines = ['3(y+4)=21', '  3y+4=21', '', '3y=【看不清】', 'y=17/3'];
  const ai = client(async (url, init) => {
    const body = JSON.parse(init.body);
    const [prompt, image] = body.messages[0].content;
    assert.match(prompt.text, /看得清的错误步骤和错误答案也要照抄/);
    assert.match(prompt.text, /【看不清】/);
    assert.equal(image.image_url.url, photo);
    return response(JSON.stringify({lines}));
  });
  assert.equal(await ai.recognizeAnswerImage(photo), lines.join('\n'));
});

test('完全看不清的作答和格式错误的结果不可用于替换作答', async () => {
  const unreadable = client(async () => response(JSON.stringify({lines:['【看不清】', '']})));
  await assert.rejects(unreadable.recognizeAnswerImage(photo), /没有识别到可读的作答/);
  const invalid = client(async () => response(JSON.stringify({lines:[12]})));
  await assert.rejects(invalid.recognizeAnswerImage(photo), /格式异常/);
});

test('把算式缺字处的遮挡方块转为核对标记，保留证明结尾的实心方块', async () => {
  const ai = client(async () => response(JSON.stringify({lines:['Check: m=■', '证毕 ■', 'y=�/3']})));
  assert.equal(await ai.recognizeAnswerImage(photo), 'Check: m=【看不清】\n证毕 ■\ny=【看不清】/3');
});
