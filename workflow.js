/* Day 6：三个 AI 功能阶段与本地保存；缓存有效时从失败处继续。 */
(function (global) {
  'use strict';
  function normalizeInput(value) {
    return {question:String(value.question || '').trim(),studentAnswer:String(value.studentAnswer || '').trim(),subject:String(value.subject || '其他'),knowledgePoint:String(value.knowledgePoint || '').trim()};
  }
  function createProcessor(handlers) {
    let running=false;
    let recognizedImage=null;
    let reviewRequired=false;
    function rememberRecognition(image,result) { recognizedImage=image;reviewRequired=Boolean(result.needsReview); }
    function resetRecognition() { recognizedImage=null;reviewRequired=false; }
    async function processMistake(request) {
      if (running) return {ok:false,step:'validation',message:'正在处理中，请等待当前流程结束。',retryable:false};
      running=true;
      let step='validation';
      const partial={input:normalizeInput(request.input || {}),analysis:null,practice:null};
      const emit=(name,state,message,extra={})=>handlers.onStep && handlers.onStep({step:name,state,message,...extra});
      const pause=message=>({ok:false,paused:true,step,message,retryable:false,...partial});
      const progress=(name,event)=>{
        if (event.phase === 'retry') emit(name,'running','连接短暂中断，正在重试一次…');
        if (event.phase === 'output-retry') emit(name,'running',`${event.task}返回不完整，正在自动重试一次…`);
        if (event.phase === 'review') emit(name,'running','练习初稿已生成，正在核对题意与答案…');
      };
      try {
        if (!partial.input.studentAnswer) return pause('请先填写你的答案或解题过程，再一键处理。');
        if (!request.imageDataUrl && !partial.input.question) return pause('请先选择图片或输入题目。');
        step='ocr';
        if (request.imageDataUrl && request.imageDataUrl !== recognizedImage) {
          emit(step,'running','正在识别题目…');
          const result=await handlers.recognizeImage(request.imageDataUrl,request.subjects || [],{onProgress:event=>progress('ocr',event)});
          partial.input=normalizeInput({...partial.input,question:result.question,subject:result.subject,knowledgePoint:result.knowledgePoint});
          rememberRecognition(request.imageDataUrl,result);
          if (handlers.onOCR) handlers.onOCR(result);
          emit(step,'completed',result.needsReview ? '识别完成，有内容需要你核对。' : '识别完成。');
        } else emit(step,'skipped',request.imageDataUrl ? '使用已识别并保留的题目。' : '使用已输入的题目，无需图片识别。');
        if (request.imageDataUrl && reviewRequired) {
          if (!request.confirmReview) { emit(step,'paused','请对照原图核对题目，确认后继续。');return pause('识别结果需要核对；修改不确定内容后，点击“已核对题目，继续”。'); }
          reviewRequired=false;
          emit(step,'completed','已确认核对识别内容。');
        }
        if (!partial.input.question) throw new Error('没有可用题目，请补充题目文字。');
        step='analysis';
        const inputKey=JSON.stringify(partial.input);
        let reusedAnalysis=false;
        if (request.analysis && request.analysis.sourceSignature === inputKey && request.analysis.result) {
          partial.analysis=request.analysis.result;
          reusedAnalysis=true;
          emit(step,'completed','使用与当前题目、作答一致的分析。',{reused:true});
        } else {
          emit(step,'running','正在分析你的作答…');
          partial.analysis=await handlers.analyzeError(partial.input,{onProgress:event=>progress('analysis',event)});
          emit(step,'completed','错因分析完成。');
        }
        if (handlers.onAnalysis) handlers.onAnalysis(partial.analysis,{reused:reusedAnalysis});
        if (partial.analysis.verdict === 'insufficient') {
          emit(step,'paused','题目信息不足，补充条件后再继续。');
          return pause('分析需要补充条件；已保留题目和结果，暂不生成练习或自动保存。');
        }
        step='practice';
        const practiceKey=JSON.stringify({...partial.input,errorAnalysis:partial.analysis});
        if (request.practice && request.practice.sourceSignature === practiceKey && request.practice.status === 'ok') {
          partial.practice=request.practice;
          emit(step,'completed','使用与当前分析一致的三道练习。',{reused:true});
        } else {
          emit(step,'running','正在生成三道变式练习…');
          const result=await handlers.generatePractice({...partial.input,errorAnalysis:partial.analysis},{onProgress:event=>progress('practice',event)});
          if (result.status !== 'ok') { emit(step,'paused','暂不能生成可靠练习。');return pause(result.message || '请补充题目信息后重新生成练习。'); }
          partial.practice={...result,sourceSignature:practiceKey,generatedAt:new Date().toISOString()};
          emit(step,'completed','三道练习已生成并完成独立核对。');
        }
        if (handlers.onPractice) handlers.onPractice(partial.practice);
        step='save';
        emit(step,'running','正在保存到当前浏览器…');
        const record=await handlers.save({...partial.input,errorAnalysis:partial.analysis,practiceSet:partial.practice});
        emit(step,'completed','已保存，可刷新后重新查看。');
        return {ok:true,step:'complete',record,...partial};
      } catch (error) {
        const message=error && typeof error.message === 'string' ? error.message : '处理失败，请稍后重试。';
        emit(step,'error',message);
        return {ok:false,step,message,retryable:true,...partial};
      } finally { running=false; }
    }
    return Object.freeze({processMistake,rememberRecognition,resetRecognition});
  }
  global.NotebookWorkflow=Object.freeze({createProcessor});
})(window);
