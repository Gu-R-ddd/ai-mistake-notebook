/* 前端只保存公开的 Worker 地址，API Key 始终由 Worker 的 Secret 读取。 */
(function (global) {
  'use strict';
  const ENDPOINT = 'https://103.207.68.206:8443/chat/completions';
  const OUTPUT_TRUNCATED = 'AI_OUTPUT_TRUNCATED';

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

  function normalizePractice(content, sourceQuestion) {
    if (typeof content !== 'string' || !content.trim()) throw new Error('练习结果为空，请稍后重试。');
    let parsed;
    try { parsed=JSON.parse(content.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'')); }
    catch { throw new Error('练习结果格式异常，请重试。'); }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('练习结果格式异常，请重试。');
    if (parsed.status === 'insufficient') {
      if (typeof parsed.message !== 'string' || !parsed.message.trim() || parsed.message.length > 1000) throw new Error('练习结果缺少补充信息，请重试。');
      return {status:'insufficient',goal:'',message:parsed.message.trim(),questions:[]};
    }
    if (parsed.status !== 'ok' || typeof parsed.goal !== 'string' || !parsed.goal.trim() || parsed.goal.length > 500
      || !Array.isArray(parsed.questions) || parsed.questions.length !== 3) throw new Error('练习结果不是完整的三道题，请重试。');
    const levels=['基础巩固','同类应用','适度进阶'];
    const seen=new Set();
    // 只修复 printf 格式字符串边界多出的一层转义，保留内部合法转义。
    const cleanText=value=>value.trim().replace(/(\bprintf\s*\(\s*)\\"([^"\\\r\n]*)\\"(?=\s*,)/g,'$1"$2"');
    const comparable=value=>value.replace(/\s+/g,'').replace(/[。.!！?？:：]/g,'');
    const questions=parsed.questions.map((item,index)=>{
      if (!item || item.id !== index+1 || item.level !== levels[index]) throw new Error('练习顺序或难度标记异常，请重试。');
      const fields={};
      for (const [key,max] of [['question',4000],['answer',3000],['checkPoint',1000]]) {
        if (typeof item[key] !== 'string' || !item[key].trim() || item[key].length > max) throw new Error('练习题目或答案不完整，请重试。');
        fields[key]=cleanText(item[key]);
      }
      const key=comparable(fields.question);
      if (key === comparable(sourceQuestion) || seen.has(key)) throw new Error('练习重复了原题或其他练习，请重新生成。');
      seen.add(key);
      if (!Array.isArray(item.solution) || item.solution.length < 2 || item.solution.length > 8
        || item.solution.some(step=>typeof step !== 'string' || !step.trim() || step.length > 3000)) throw new Error('练习解析不完整，请重试。');
      return {id:index+1,level:levels[index],...fields,solution:item.solution.map(cleanText)};
    });
    return {status:'ok',goal:parsed.goal.trim(),message:'',questions};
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
          stream: false,
          ...(options.reasoningEffort ? { reasoning_effort: options.reasoningEffort } : {})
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
          if (typeof options.onProgress === 'function') options.onProgress({phase:'retry',task,attempt:2});
          await new Promise(resolve => setTimeout(resolve, options.retryDelayMs ?? 600));
        }
      }
      if (!response.ok) throw new Error(responseError(response.status,task));
      let data;
      try { data = await response.json(); } catch { throw new Error(`${task}服务返回异常，请重试。`); }
      const choice = data.choices && data.choices[0];
      if (choice && choice.finish_reason === 'length') {
        const error = new Error(`${task}内容未完整返回，请缩短输入后重试。`);
        error.code = OUTPUT_TRUNCATED;
        throw error;
      }
      return choice && choice.message && choice.message.content;
    } catch (error) {
      if (error.name === 'AbortError') throw new Error(`${task}超时，输入内容已保留，请稍后重试。`);
      if (error instanceof TypeError) throw new Error('网络连接失败：浏览器没有收到 AI 服务响应。可点击“检查 AI 连接”再重试，已输入内容仍保留。');
      throw error;
    } finally { clearTimeout(timer); }
  }

  async function requestTextWithTruncationRetry(prompt, options, task, maxTokens) {
    const messages = [{role:'user',content:prompt}];
    try { return await requestContent(messages, options, task, maxTokens); }
    catch (error) {
      if (error.code !== OUTPUT_TRUNCATED) throw error;
      // 推理也会消耗返回额度。降低推理强度并留出更多空间给结果。
      if (typeof options.onProgress === 'function') options.onProgress({phase:'output-retry',task});
      return requestContent(messages, {...options, reasoningEffort:'low'}, task, 9500);
    }
  }

  function requestImageContent(imageDataUrl, prompt, options, task, maxTokens) {
    if (typeof imageDataUrl !== 'string' || !/^data:image\/(?:jpeg|png|webp);base64,/i.test(imageDataUrl)) {
      throw new Error('请先选择一张 JPG、PNG 或 WebP 图片。');
    }
    return requestContent([{role:'user',content:[
      {type:'text',text:prompt},
      {type:'image_url',image_url:{url:imageDataUrl}}
    ]}],options,task,maxTokens);
  }

  async function recognizeImage(imageDataUrl, subjects, options = {}) {
    if (!global.NotebookPrompts || typeof global.NotebookPrompts.buildOCRPrompt !== 'function') {
      throw new Error('识别组件加载不完整，请刷新页面后重试。');
    }
    const content = await requestImageContent(imageDataUrl, global.NotebookPrompts.buildOCRPrompt(subjects), options);
    return normalizeResult(content,subjects);
  }

  async function recognizeAnswerImage(imageDataUrl, options = {}) {
    const prompts = global.NotebookPrompts;
    if (!prompts?.buildAnswerOCRPrompt) throw new Error('作答识别组件加载不完整，请刷新页面后重试。');
    const content = await requestImageContent(imageDataUrl, prompts.buildAnswerOCRPrompt(), options, '作答识别', 4000);
    let lines;
    try { lines = JSON.parse(content.trim().replace(/^\x60\x60\x60(?:json)?\s*/i, '').replace(/\s*\x60\x60\x60$/, '')).lines; }
    catch { throw new Error('作答识别结果格式异常，请重试。'); }
    if (!Array.isArray(lines) || lines.some(line => typeof line !== 'string')) {
      throw new Error('作答识别结果格式异常，请重试。');
    }
    const marker = prompts.ANSWER_OCR_MARKER;
    const transcription = lines.join('\n')
      .replace(/�+/g, marker)
      .replace(/([=＝+\-−×÷\/][ \t]*)[■█]+/g, (match, operator) => operator + marker);
    if (!transcription.replaceAll(marker, '').trim()) {
      throw new Error('没有识别到可读的作答，请裁剪作答区域或换一张清晰图片。');
    }
    if (transcription.length > 8000) throw new Error('识别内容过长，请只保留这一题的作答照片。');
    return transcription;
  }

  async function analyzeError(input, options = {}) {
    if (!input || typeof input.question !== 'string' || !input.question.trim()) throw new Error('请先输入题目内容。');
    if (typeof input.studentAnswer !== 'string' || !input.studentAnswer.trim()) throw new Error('请填写你的答案或解题过程。');
    if (input.question.length > 12000 || input.studentAnswer.length > 8000) throw new Error('题目或作答内容过长，请保留当前这一题的关键内容后重试。');
    if (!global.NotebookPrompts || typeof global.NotebookPrompts.buildAnalysisPrompt !== 'function') throw new Error('分析组件加载不完整，请刷新后重试。');
    const version=global.NotebookPrompts.ANALYSIS_VERSION;
    const content = await requestTextWithTruncationRetry(global.NotebookPrompts.buildAnalysisPrompt(input,version), options, '分析', 2400);
    return {...normalizeAnalysis(content),promptVersion:version};
  }
  async function generatePractice(input, options = {}) {
    if (!input || typeof input.question !== 'string' || !input.question.trim()) throw new Error('请先输入题目并完成错因分析。');
    if (typeof input.studentAnswer !== 'string' || !input.studentAnswer.trim()) throw new Error('请先填写作答并完成错因分析。');
    if (input.question.length > 12000 || input.studentAnswer.length > 8000) throw new Error('题目或作答过长，请保留这一题的关键内容。');
    const analysis=input.errorAnalysis;
    if (!analysis || !['incorrect','correct'].includes(analysis.verdict)) throw new Error('请先补全题目并完成可确定结论的错因分析，再生成练习。');
    if (['errorLocation','reason','tip'].some(key=>typeof analysis[key] !== 'string' || !analysis[key].trim() || analysis[key].length > 4000)
      || !Array.isArray(analysis.solution) || !analysis.solution.length || analysis.solution.length > 12
      || analysis.solution.some(step=>typeof step !== 'string' || !step.trim() || step.length > 3000)) throw new Error('原分析内容不完整，请重新分析后生成练习。');
    if (!global.NotebookPrompts || typeof global.NotebookPrompts.buildPracticePrompt !== 'function'
      || typeof global.NotebookPrompts.buildPracticeReviewPrompt !== 'function') throw new Error('练习组件加载不完整，请刷新后重试。');
    if (typeof options.onProgress === 'function') options.onProgress({phase:'generate'});
    const content = await requestTextWithTruncationRetry(global.NotebookPrompts.buildPracticePrompt(input), options, '练习生成', 4000);
    const draft=normalizePractice(content,input.question);
    if (draft.status === 'insufficient') return {...draft,promptVersion:global.NotebookPrompts.PRACTICE_VERSION};
    // 单独求解复核，不把仅通过 JSON 字段检查的草稿直接当作最终练习。
    if (typeof options.onProgress === 'function') options.onProgress({phase:'review'});
    const reviewedContent = await requestTextWithTruncationRetry(global.NotebookPrompts.buildPracticeReviewPrompt(input,draft), options, '练习核对', 4000);
    return {...normalizePractice(reviewedContent,input.question),promptVersion:global.NotebookPrompts.PRACTICE_VERSION,reviewPromptVersion:global.NotebookPrompts.PRACTICE_REVIEW_VERSION};
  }
  async function generateStudyComment(summary, options = {}) {
    const isCount = value => Number.isSafeInteger(value) && value >= 0;
    if (!summary || !isCount(summary.total) || !summary.total || !isCount(summary.pending)
      || !isCount(summary.mastered) || !Array.isArray(summary.rows)) throw new Error('请先保存错题，再生成学情评语。');
    const tagged = summary.rows.filter(row => row.labelled);
    const unlabelled = summary.rows.find(row => !row.labelled);
    const data = {
      total: summary.total,
      pending: summary.pending,
      mastered: summary.mastered,
      knowledgePointCount: tagged.length,
      unlabelledPending: unlabelled?.pending ?? 0,
      rows: tagged.slice(0, 20).map(row => ({
        knowledgePoint: String(row.knowledgePoint).slice(0, 160),
        pending: row.pending,
        mastered: row.mastered
      }))
    };
    const prompt = global.NotebookPrompts.buildStudyCommentPrompt(data);
    const content = await requestContent([{role:'user', content:prompt}], options, '学情评语生成', 1600);
    let comment;
    try { comment = JSON.parse(content.trim().replace(/^\x60\x60\x60(?:json)?\s*/i,'').replace(/\s*\x60\x60\x60$/,'')).comment.trim(); }
    catch { throw new Error('学情评语格式异常，请重试。'); }
    const length = Array.from(comment.replace(/\s/g, '')).length;
    if (length < 70 || length > 130) throw new Error('学情评语长度不合适，请重新生成。');
    return {comment, promptVersion:global.NotebookPrompts.STUDY_COMMENT_VERSION};
  }
  async function checkConnection() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    // OPTIONS 由 Worker 自身处理，只检查此浏览器的连接，不生成模型回答。
    let response;
    try {
      response = await fetch(ENDPOINT, {
        method: 'OPTIONS',
        credentials: 'omit',
        signal: controller.signal
      });
    } catch (error) {
      const issue = error.name === 'AbortError' ? '连接超时' : '浏览器无法连接';
      throw new Error(`AI 接入点${issue}。保持页面打开，换一条网络后再试。`);
    } finally { clearTimeout(timer); }
    if (!response.ok) throw new Error(`AI 接入点返回 HTTP ${response.status}，请将状态码反馈给项目组。`);
  }
  global.NotebookAI = Object.freeze({ recognizeImage, recognizeAnswerImage, analyzeError, generatePractice, generateStudyComment, checkConnection });
})(window);
