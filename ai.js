/* 前端只保存公开的 Worker 地址，API Key 始终由 Worker 的 Secret 读取。 */
(function (global) {
  'use strict';
  const ENDPOINT = 'https://ai-notebook-proxy.zhengziyi827.workers.dev/chat/completions';

  function normalizeResult(content, subjects) {
    if (typeof content !== 'string' || !content.trim()) throw new Error('识别结果为空，请换一张清晰图片后重试。');
    let parsed;
    try { parsed = JSON.parse(content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')); }
    catch { throw new Error('识别结果格式异常，请重试。'); }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('识别结果格式异常，请重试。');
    const question = typeof parsed.question === 'string' ? parsed.question.trim() : '';
    if (!question) throw new Error('没有识别到清晰的单道题目，请裁剪图片后重试，或手动录入。');
    if (question.length > 12000) throw new Error('识别内容过长，请将图片裁剪到一道题后重试。');
    const subject = subjects.includes(parsed.subject) ? parsed.subject : '其他';
    const warnings = Array.isArray(parsed.uncertainParts)
      ? parsed.uncertainParts.filter(item => typeof item === 'string' && item.trim()).slice(0, 6) : [];
    if (!subjects.includes(parsed.subject)) warnings.push('科目尚未确定，请手动选择。');
    return {
      question,
      subject,
      knowledgePoint: typeof parsed.knowledgePoint === 'string' ? parsed.knowledgePoint.trim().slice(0, 160) : '',
      needsReview: parsed.needsReview === true || warnings.length > 0,
      uncertainParts: warnings
    };
  }

  function normalizeAnalysis(content) {
    if (typeof content !== 'string' || !content.trim()) throw new Error('分析结果为空，请稍后重试。');
    let parsed;
    try { parsed=JSON.parse(content.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'')); }
    catch { throw new Error('分析结果格式异常，请重试。'); }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)
      || !['incorrect','correct','insufficient'].includes(parsed.verdict)) throw new Error('分析结果格式异常，请重试。');
    const fields={};
    for (const key of ['errorLocation','reason','tip']) {
      if (typeof parsed[key] !== 'string' || !parsed[key].trim() || parsed[key].length > 4000) {
        throw new Error('分析结果字段不完整，请重试。');
      }
      fields[key]=parsed[key].trim();
    }
    let solution=[];
    if (parsed.verdict !== 'insufficient') {
      if (!Array.isArray(parsed.solution) || !parsed.solution.length || parsed.solution.length > 12
        || parsed.solution.some(step=>typeof step !== 'string' || !step.trim() || step.length > 3000)) {
        throw new Error('分析结果缺少完整解法，请重试。');
      }
      solution=parsed.solution.map(step=>step.trim());
    }
    const additionalInfo=Array.isArray(parsed.additionalInfo)
      ? parsed.additionalInfo.filter(item=>typeof item==='string'&&item.trim()).map(item=>item.trim()).slice(0,6) : [];
    return {verdict:parsed.verdict,...fields,solution,additionalInfo};
  }

  function responseError(status, task) {
    if (status === 401 || status === 403) return `${task}服务认证失败，请联系项目维护者检查配置。`;
    if (status === 402) return `${task}服务额度不足，请联系项目维护者。`;
    if (status === 429) return `${task}请求较多，请稍后重试。`;
    if (status === 413) return '图片过大，请裁剪或缩小后重试。';
    return `${task}服务暂时不可用，请稍后重试，输入内容已保留。`;
  }

  async function requestContent(messages, options = {}, task = '识别', maxTokens = 1500) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs || 60000);
    try {
      const requestOptions = {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model: 'deepseek-flash',
          messages,
          response_format: { type: 'json_object' },
          max_tokens: maxTokens,
          stream: false
        })
      };
      let response;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          response = await fetch(ENDPOINT, requestOptions);
          break;
        } catch (error) {
          // 仅对未取得 HTTP 响应的网络错误重试一次，认证等 HTTP 错误不重试。
          if (error.name === 'AbortError' || !(error instanceof TypeError) || attempt > 0) throw error;
          await new Promise(resolve => setTimeout(resolve, options.retryDelayMs ?? 600));
        }
      }
      if (!response.ok) throw new Error(responseError(response.status,task));
      let data;
      try { data = await response.json(); } catch { throw new Error(`${task}服务返回异常，请重试。`); }
      const choice = data.choices && data.choices[0];
      if (choice && choice.finish_reason === 'length') throw new Error(`${task}内容未完整返回，请缩短输入后重试。`);
      return choice && choice.message && choice.message.content;
    } catch (error) {
      if (error.name === 'AbortError') throw new Error(`${task}超时，输入内容已保留，请稍后重试。`);
      if (error instanceof TypeError) throw new Error('网络连接失败，请检查网络后重试。');
      throw error;
    } finally { clearTimeout(timer); }
  }

  async function recognizeImage(imageDataUrl, subjects, options = {}) {
    if (typeof imageDataUrl !== 'string' || !/^data:image\/(?:jpeg|png|webp);base64,/i.test(imageDataUrl)) {
      throw new Error('请先选择一张 JPG、PNG 或 WebP 图片。');
    }
    if (!global.NotebookPrompts || typeof global.NotebookPrompts.buildOCRPrompt !== 'function') {
      throw new Error('识别组件加载不完整，请刷新页面后重试。');
    }
    const content=await requestContent([{role:'user',content:[
      {type:'text',text:global.NotebookPrompts.buildOCRPrompt(subjects)},
      {type:'image_url',image_url:{url:imageDataUrl}}
    ]}],options);
    return normalizeResult(content,subjects);
  }

  async function analyzeError(input, options = {}) {
    if (!input || typeof input.question !== 'string' || !input.question.trim()) throw new Error('请先输入题目内容。');
    if (typeof input.studentAnswer !== 'string' || !input.studentAnswer.trim()) throw new Error('请填写你的答案或解题过程。');
    if (input.question.length > 12000 || input.studentAnswer.length > 8000) throw new Error('题目或作答内容过长，请保留当前这一题的关键内容后重试。');
    if (!global.NotebookPrompts || typeof global.NotebookPrompts.buildAnalysisPrompt !== 'function') throw new Error('分析组件加载不完整，请刷新后重试。');
    const version=global.NotebookPrompts.ANALYSIS_VERSION;
    const content=await requestContent([{role:'user',content:global.NotebookPrompts.buildAnalysisPrompt(input,version)}],options,'分析',2400);
    return {...normalizeAnalysis(content),promptVersion:version};
  }
  global.NotebookAI = Object.freeze({ recognizeImage, analyzeError });
})(window);
